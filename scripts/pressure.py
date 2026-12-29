#!/usr/bin/env python3
"""Store the sea level pressure of the newest ICON run in one small file for the page.

Deutscher Wetterdienst (DWD) serves the pressure one time at a time, sometimes slowly. This
script reads every 3 h step that the page can need, on the 1 degree grid that it uses, and
writes them together. The page asks DWD itself when the file is missing or too old.

Usage:
    python scripts/pressure.py FILE      # writes FILE when a newer run is complete

Dependencies: Python >= 3.11, standard library only.
Source: https://maps.dwd.de/ (Deutscher Wetterdienst, CC BY 4.0).

File: gzip of one line of JSON and the values, as 16-bit integers (little endian) in units of
0.1 hPa, by time, then from south to north and from west to east. Two differences make it
smaller: each value less the one 3 h before, and then less the result of its neighbour to the
west (in the first column, to the south).

Methodological limits
- Rounding changes the pressure by up to 0.05 hPa.
- A run has no values before its start. Those times come from the runs before it, always
  the newest run that had started, and the file says which.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import http.client
import json
import re
import struct
import sys
import time
import urllib.request
import zlib
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DWD = "https://maps.dwd.de/geoserver/dwd/"
LAYER = "Icon_reg025_fd_sl_PMSL"
USER_AGENT = "pt-meteo-watch (+https://github.com/PedroMMGoncalves/pt-meteo-watch)"
BOX, SCALE = (12, -78, 72, 38), 0.25  # south, west, north, east; the same as in forecast.js
STEP, EVERY = dt.timedelta(hours=3), dt.timedelta(hours=6)  # between times and between runs
# The map goes 3 h back, and its fronts can come from an analysis 12 h older.
BACK = dt.timedelta(hours=15)
# The map goes 72 h ahead, with fronts from a chart up to 12 h later and the step after it.
# The page uses a file for 18 h after the start of its run: 72 + 12 + 3 + 18.
AHEAD = dt.timedelta(hours=105)
SOONEST = dt.timedelta(hours=8)  # the next run is never complete earlier than this
ERRORS = (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError, struct.error, zlib.error, EOFError)


def iso(t: dt.datetime) -> str:
    return f"{t:%Y-%m-%dT%H:%MZ}"


# ------------------------------------------------------------------------- format

def read_tiff(data: bytes) -> tuple[dict, list[float]]:
    """Grid and values, from south to north, of a plain GeoTIFF of 64-bit numbers in tiles."""
    if data[:4] not in (b"MM\0*", b"II*\0"):
        raise ValueError("no values for this time and run")
    e, tags = ">" if data[:2] == b"MM" else "<", {}
    (at,) = struct.unpack_from(e + "I", data, 4)
    for i in range(struct.unpack_from(e + "H", data, at)[0]):
        tag, kind, n = struct.unpack_from(e + "HHI", data, at + 2 + 12 * i)
        if code := {3: "H", 4: "I", 12: "d"}.get(kind):
            place = at + 10 + 12 * i
            if struct.calcsize(code) * n > 4:
                (place,) = struct.unpack_from(e + "I", data, place)
            tags[tag] = struct.unpack_from(f"{e}{n}{code}", data, place)
    (w,), (h,), (tw,), (th,), geo = (tags[k] for k in (256, 257, 322, 323, 34264))
    if tags[258] != (64,) or tags[259] != (1,):
        raise ValueError("another kind of GeoTIFF")
    across, values = -(-w // tw), []
    for y in reversed(range(h)):
        for x in range(w):
            place = tags[324][y // th * across + x // tw] + (y % th * tw + x % tw) * 8
            values.append(struct.unpack_from(e + "d", data, place)[0])
    if not all(850 < v < 1100 for v in values):
        raise ValueError("values that are not a pressure in hPa")
    # The transform gives the corner of the first cell. With the scale factor, DWD gives one of
    # its 0.25° values for each cell: the one 0.125° to the north-west of the centre.
    grid = {"west": geo[3] + geo[0] / 2 - 0.125, "south": geo[7] + (h - 0.5) * geo[5] + 0.125, "dx": geo[0], "dy": -geo[5], "width": w, "height": h}
    return grid, values


def pack(grid: dict, run: dt.datetime, start: dt.datetime, runs: list[dt.datetime], fields: list[list[float]]) -> bytes:
    """The file: `runs` and `fields` have one element for each 3 h step from `start`."""
    w, size = grid["width"], grid["width"] * grid["height"]
    head = {"format": 1, "source": "Deutscher Wetterdienst, ICON, CC BY 4.0. Rounded to 0.1 hPa",
            "run": iso(run), "start": iso(start), "hours": 3, "runs": [iso(r) for r in runs], **grid}
    out, before = array("h"), [0] * size
    for field in fields:
        if len(field) != size:
            raise ValueError("grids of different sizes")
        now = [round(v * 10) for v in field]
        change = [a - b for a, b in zip(now, before)]
        out.extend(c - (change[i - 1] if i % w else change[i - w] if i else 0) for i, c in enumerate(change))
        before = now
    if sys.byteorder == "big":
        out.byteswap()
    return gzip.compress(json.dumps(head, separators=(",", ":")).encode() + b"\n" + out.tobytes(), 9, mtime=0)


def stored_run(path: Path) -> dt.datetime | None:
    """Run of the file that is there, or None when it is missing or damaged."""
    try:
        line, values = gzip.decompress(path.read_bytes()).split(b"\n", 1)
        head = json.loads(line)
        if head["format"] != 1 or len(values) != 2 * head["width"] * head["height"] * len(head["runs"]):
            return None
        return dt.datetime.fromisoformat(head["run"])
    except ERRORS:
        return None


# --------------------------------------------------------------------------- DWD

def fetch(url: str) -> bytes:
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=40) as r:
                return r.read()
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(3)
    raise AssertionError


def field_url(t: dt.datetime, run: dt.datetime) -> str:
    """Without the time of the run, DWD answers with the oldest run that it keeps."""
    s, w, n, e = BOX
    return (f"{DWD}wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=dwd__{LAYER}&subset=Long({w},{e})&subset=Lat({s},{n})"
            f"&subset=time(%22{t:%Y-%m-%dT%H:%M:%S}.000Z%22)&subset=REFERENCE_TIME(%22{run:%Y-%m-%dT%H:%M:%S}.000Z%22)"
            f"&format=image/tiff&scaleFactor={SCALE}")


def newest_run(get) -> dt.datetime:
    xml = get(f"{DWD}{LAYER}/ows?service=WMS&version=1.3.0&request=GetCapabilities").decode("utf-8")
    found = re.search(r'name="REFERENCE_TIME" default="([^"]+)"', xml)
    if not found:
        raise ValueError("time of the model run not found")
    return dt.datetime.fromisoformat(found[1])


def download(run: dt.datetime, now: dt.datetime, get) -> bytes:
    """All steps of a run. An incomplete run raises ValueError at its last step, read first."""
    grid, last = read_tiff(get(field_url(run + AHEAD, run)))
    day = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)
    start = min(run, now - BACK - (now - BACK - day) % STEP)
    times = [start + i * STEP for i in range((run + AHEAD - start) // STEP + 1)]
    runs = [min(run, t - (t - day) % EVERY) for t in times]
    pool = ThreadPoolExecutor(3)  # DWD gets slow with many requests at once
    try:
        answers = [read_tiff(d) for d in pool.map(get, map(field_url, times[:-1], runs))]
    finally:
        pool.shutdown(cancel_futures=True)
    if any(g != grid for g, _ in answers):
        raise ValueError("grids of different sizes")
    return pack(grid, run, start, runs, [v for _, v in answers] + [last])


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file", type=Path)
    path, now = ap.parse_args(argv).file, now or dt.datetime.now(dt.timezone.utc)
    old = stored_run(path)
    if old and now - old < SOONEST:
        print(f"pressure: run {iso(old)} is still the newest")
        return 0
    try:
        newest = newest_run(get)
        # While a run arrives, the one before it is complete.
        for run in (newest, newest - EVERY):
            if old and run <= old:
                print(f"pressure: run {iso(old)} is already stored")
                return 0
            try:
                data = download(run, now, get)
            except ValueError as e:
                if run != newest:
                    raise
                print(f"pressure: run {iso(run)} is not complete ({e})")
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
            print(f"pressure: run {iso(run)}, {len(data)} bytes")
            return 0
    except ERRORS as e:
        print(f"FAILED pressure: {type(e).__name__}: {e}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
