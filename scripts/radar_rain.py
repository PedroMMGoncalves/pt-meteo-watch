#!/usr/bin/env python3
"""Store the 1 h rain total of the weather radars at the IPMA stations of the mainland.

EUMETNET OPERA publishes a composite of the radars of Europe with the rain of the last
hour (ACRR), every 15 min. The public store keeps between one and two days, so what is
not read is lost. Only the totals that end at a full hour are read: they cover the same
60 min as the hourly rain of the stations.

Usage:
    python scripts/radar_rain.py [--data DIR] [--force]

Writes, for each month:
    DIR/radar/YYYY-MM.csv         stations with 0.1 mm or more in the hour
    DIR/radar/YYYY-MM-hours.csv   every hour read, with the stations without radar

A station that is not in the first file was dry only if its hour is in the second file
and the station is not listed there under no_radar or rejected.

Dependencies: Python >= 3.11, standard library only. The product exists as HDF5 and as a
tiled GeoTIFF with the same values. The GeoTIFF needs no library, and one tile holds the mainland.
Source: https://s3.r1.cloud.eumetsat.int/openradar-24h/ (EUMETNET OPERA, CC BY 4.0).

What the values mean (compared pixel by pixel with the rain rates on 28 and 29 December 2026)
- The total is the mean of the four rain rates of the hour (minutes 15, 30, 45 and 00).
  It is a sample, not a continuous measurement: a short shower can be missed or doubled.
- Not a number: no echo in any of the four images (the file calls it "undetect").
- Zero: an echo whose total rounds to 0.00 mm.
- -9999000: at least one of the four images has no radar over the place.

Methodological limits
- Estimated from radar echoes (Z = 200 R^1.6), not adjusted to rain gauges.
- Places far from a radar are seen only high above the ground, and a radar out of service
  is not visible in the values: see the columns pt_radars, es_radars and quality.
- The Azores and Madeira are outside the area read here.
"""
from __future__ import annotations

import argparse
import datetime as dt
import math
import re
import struct
import sys
import time
import urllib.parse
import urllib.request
import zlib
from pathlib import Path

from archive import ERRORS, USER_AGENT, append_csv, describe, iso, log_run, read_csv

STORE = "https://s3.r1.cloud.eumetsat.int/openradar-24h/"
RAIN_HEADER = ("time", "idEstacao", "mm", "mm_max", "quality")
HOUR_HEADER = ("time", "fetched_at", "published", "n_stations", "n_wet", "pt_radars",
               "es_radars", "no_radar", "rejected")
WET = 0.1       # mm, the resolution of the rain gauges
MAX_RAIN = 150  # mm in 1 h: more is not plausible in Portugal (same limit as the page)
EVERY = dt.timedelta(hours=6)  # shortest time between two readings
BACK = dt.timedelta(hours=48)  # more than the store keeps
BUDGET = 25  # seconds. The hours left are read in the next run
HEAD = 32768  # bytes with the whole header
SIZE, TILE, PIXEL = (1900, 2200), 512, 2000

# Lambert azimuthal equal-area projection of the composite, on the WGS84 ellipsoid
A, E2 = 6378137.0, 0.00669437999014
LAT0, LON0, X0, Y0 = math.radians(55), math.radians(10), 1950000.0, 2100000.0
E = math.sqrt(E2)


def _q(s: float) -> float:
    return (1 - E2) * (s / (1 - E2 * s * s) - math.log((1 - E * s) / (1 + E * s)) / (2 * E))


QP = _q(1)
B0 = math.asin(_q(math.sin(LAT0)) / QP)
RQ = A * math.sqrt(QP / 2)
D = A * math.cos(LAT0) / math.sqrt(1 - E2 * math.sin(LAT0) ** 2) / (RQ * math.cos(B0))


class RadarError(ValueError):
    """The file does not have the expected format."""


def project(lon: float, lat: float) -> tuple[float, float]:
    """Metres from the left and from the top of the composite."""
    b, m = math.asin(_q(math.sin(math.radians(lat))) / QP), math.radians(lon) - LON0
    k = RQ * math.sqrt(2 / (1 + math.sin(B0) * math.sin(b) + math.cos(B0) * math.cos(b) * math.cos(m)))
    return (X0 + k * D * math.cos(b) * math.sin(m),
            Y0 - k / D * (math.cos(B0) * math.sin(b) - math.sin(B0) * math.cos(b) * math.cos(m)))


def read_header(d: bytes, hour: dt.datetime) -> dict:
    """Place of each tile and names of the radars. Refuse any other format, area or period."""
    if d[:4] != b"II*\0":
        raise RadarError("not a little-endian TIFF")
    at, tag = struct.unpack_from("<I", d, 4)[0], {}
    for i in range(struct.unpack_from("<H", d, at)[0]):
        p = at + 2 + 12 * i
        key, kind, n = struct.unpack_from("<HHI", d, p)
        code = {2: "s", 3: "H", 4: "I", 12: "d"}.get(kind)
        if code:
            size = struct.calcsize("<" + code) * n
            q = struct.unpack_from("<I", d, p + 8)[0] if size > 4 else p + 8
            tag[key] = d[q:q + n].decode("utf-8", "replace") if kind == 2 else struct.unpack_from(f"<{n}{code}", d, q)
    form = {256: (SIZE[0],), 257: (SIZE[1],), 258: (32, 32), 259: (8,), 277: (2,), 284: (1,),
            322: (TILE,), 323: (TILE,), 339: (3, 3)}
    other = [k for k, v in form.items() if tag.get(k) != v]
    if other or tag.get(317, (1,)) != (1,) or tag[33550][:2] != (PIXEL, PIXEL) or max(map(abs, tag[33922])) > 1:
        raise RadarError(f"another format (tags {other})")
    if tag[34736][:4] != (55.0, 10.0, X0, -Y0):
        raise RadarError("another projection")
    meta = dict(re.findall(r'<Item name="(\w+)"[^>]*>([^<]*)</Item>', tag[42112]))
    start = hour - dt.timedelta(hours=1)
    if "1-hour accumulation" not in meta["prodname"] or meta["undetect"] != "nan" or (
            meta["startdate"] + meta["starttime"], meta["enddate"] + meta["endtime"]) != (
            f"{start:%Y%m%d%H%M%S}", f"{hour:%Y%m%d%H%M%S}"):
        raise RadarError("another product or period")
    return {"offsets": tag[324], "sizes": tag[325], "nodes": re.findall(r"[a-z]{5}", meta["nodes"])}


def read_values(header: dict, places: dict, part) -> dict[str, tuple]:
    """For each station: value of its pixel, largest of the 3 x 3 pixels around and quality."""
    tiles: dict[int, bytes] = {}

    def pixel(i: int, j: int) -> tuple[float, float]:
        n = j // TILE * -(-SIZE[0] // TILE) + i // TILE
        if n not in tiles:
            size = header["sizes"][n]
            tiles[n] = zlib.decompress(part(header["offsets"][n], size)) if size else b""
            if size and len(tiles[n]) != TILE * TILE * 8:
                raise RadarError("another tile size")
        if not tiles[n]:
            return -math.inf, 0.0
        return struct.unpack_from("<ff", tiles[n], (j % TILE * TILE + i % TILE) * 8)

    out = {}
    for sid, (x, y) in places.items():
        i, j = int(x // PIXEL), int(y // PIXEL)
        value, quality = pixel(i, j)
        near = [pixel(i + a, j + b)[0] for a in (-1, 0, 1) for b in (-1, 0, 1)]
        out[sid] = value, max((v for v in near if v <= MAX_RAIN), default=0.0), quality
    return out


def rows_of(hour: dt.datetime, values: dict) -> tuple[list[tuple], list[str], list[str]]:
    """Wet stations, stations without radar and rejected values ("station:mm")."""
    wet, hidden, rejected = [], [], []
    for sid, (value, largest, quality) in sorted(values.items()):
        if value < 0:
            hidden.append(sid)
        elif value > MAX_RAIN:
            rejected.append(f"{sid}:{value:.2f}")
        elif largest >= WET - 1e-6:  # the file has 32-bit numbers
            mm = 0.0 if math.isnan(value) else value
            wet.append((f"{hour:%Y-%m-%dT%H:%M}", sid, f"{mm:.2f}", f"{max(largest, mm):.2f}", f"{quality:.2f}"))
    return wet, hidden, rejected


def mainland(data: Path) -> dict[str, tuple[float, float]]:
    """Newest position of each station of the mainland, in the composite."""
    newest: dict[str, dict] = {}
    for r in read_csv(data / "stations" / "stations.csv"):
        if r["idEstacao"] not in newest or r["last_seen"] >= newest[r["idEstacao"]]["last_seen"]:
            newest[r["idEstacao"]] = r
    out = {sid: project(float(r["lon"]), float(r["lat"])) for sid, r in newest.items()
           if float(r["lon"]) > -10 and float(r["lat"]) > 36.5}
    if not out:
        raise RadarError("no station list")
    return out


def fetch(url: str, start: int | None = None, size: int = 0) -> bytes:
    """A file, or part of it."""
    head = {"User-Agent": USER_AGENT}
    if start is not None:
        head["Range"] = f"bytes={start}-{start + size - 1}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=head), timeout=15) as r:
        d = r.read()
        return d if start is None or r.status == 206 else d[start:start + size]


def available(now: dt.datetime, get) -> dict[dt.datetime, tuple[str, str]]:
    """Totals in the store that end at a full hour: address and time of publication."""
    out, first = {}, now - BACK
    for day in range((now.date() - first.date()).days + 1):
        prefix = f"{first + dt.timedelta(days=day):%Y/%m/%d}/OPERA/COMP/"
        after = ""
        while True:
            xml = get(f"{STORE}?list-type=2&max-keys=1000&prefix={urllib.parse.quote(prefix)}"
                      f"&start-after={urllib.parse.quote(after)}").decode()
            if "<ListBucketResult" not in xml:
                raise RadarError("the store does not give a list")
            for key, stamp, modified in re.findall(
                    r"<Key>([^<]*OPERA@(\d{8}T\d\d)00@0@ACRR\.tiff)</Key>.*?<LastModified>([^<]*)<", xml, re.S):
                hour = dt.datetime.strptime(stamp, "%Y%m%dT%H").replace(tzinfo=dt.timezone.utc)
                out[hour] = STORE + key, modified[:16] + "Z"
            if "<IsTruncated>true" not in xml:
                break
            after = re.findall(r"<Key>([^<]*)</Key>", xml)[-1]
    return out


def run(data: Path, now: dt.datetime, get=fetch, clock=time.monotonic) -> tuple[int, int, list[str]]:
    """Read every hour of the store that is not in the archive, oldest first.
    Return the hours available, the hours added and the errors."""
    began, folder = clock(), data / "radar"
    done = {r["time"] for f in folder.glob("*-hours.csv") for r in read_csv(f)}
    hours = available(now, get)
    places, added, errors = mainland(data), 0, []
    for hour, (url, published) in sorted(hours.items()):
        stamp = f"{hour:%Y-%m-%dT%H:%M}"
        if stamp in done:
            continue
        if clock() - began > BUDGET:
            errors.append(f"no time for {stamp} and later: left for the next run")
            break
        try:
            header = read_header(get(url, 0, HEAD), hour)
            wet, hidden, rejected = rows_of(hour, read_values(header, places, lambda a, n: get(url, a, n)))
        except (*ERRORS, struct.error, zlib.error, IndexError) as e:
            errors.append(f"{stamp}: {describe(e)}")
            continue
        # The rain goes first. If the run stops between the two files, the hour is read
        # again, and the rows that are already there are not repeated.
        path = folder / f"{hour:%Y-%m}.csv"
        known = {r["idEstacao"] for r in read_csv(path) if r["time"] == stamp}
        append_csv(path, RAIN_HEADER, [r for r in wet if r[1] not in known])
        nodes = header["nodes"]
        append_csv(folder / f"{hour:%Y-%m}-hours.csv", HOUR_HEADER, [(
            stamp, iso(now), published, len(places), len(wet), " ".join(n for n in nodes if n[:2] == "pt"),
            sum(n[:2] == "es" for n in nodes), " ".join(hidden), " ".join(rejected))])
        added += 1
    return len(hours), added, errors


def due(data: Path, now: dt.datetime) -> bool:
    """The newest hour in the archive is old enough for a new reading."""
    last = max((r["time"] for f in (data / "radar").glob("*-hours.csv") for r in read_csv(f)), default=None)
    return last is None or now - dt.datetime.fromisoformat(last + "Z") >= EVERY


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if not a.force and not due(a.data, now):
        print("radar: not due")
        return 0
    try:
        n, added, errors = run(a.data, now, get)
    except ERRORS as e:
        n, added, errors = "", 0, [describe(e)]
    log_run(a.data, now, "radar", "error" if errors and not added else "partial" if errors else "ok",
            "", n, added, int(added > 0), "; ".join(errors)[:300])
    for e in errors:
        print(f"FAILED radar {e}", file=sys.stderr)
    print(f"radar: {added} hours added")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
