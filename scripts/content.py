#!/usr/bin/env python3
"""Measure whether the data make sense, and not only whether they arrive.

Usage:
    python scripts/content.py [--data DIR]

Writes DIR/checks/YYYY-MM.csv: time, check, value, reference, detail
    images     sources of images that the page asks for directly: how many are too old,
               of how many, and which, with the age in minutes ("none" without an answer)
    radar_por, radar_azo, radar_pst
               for an hour with rain: gauges with 0.5 mm or more where the radar of IPMA shows
               rain, of all the gauges with 0.5 mm or more, and the ones without it

This script only measures. scripts/check.py decides what is a problem, so the limits can
change later and be tried on the hours already stored.

Dependencies: Python >= 3.11, standard library only.
Sources: EUMETSAT and DWD (the list of times of each layer), IPMA (images of rain rate, which
stay on the server for days).

Methodological limits
- The radar sees rain above the ground and the gauge measures it on the ground: weak rain far
  from the radar, or behind mountains, can be missed without any fault.
- A faulty gauge that reports rain counts as rain that the radar did not see.
- Colours with less than 0.1 mm/h do not count as rain.
"""
from __future__ import annotations

import argparse
import datetime as dt
import math
import re
import struct
import sys
import urllib.error
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from archive import ERRORS, USER_AGENT, append_csv, describe, iso, log_run, read_csv

HEADER = ("time", "check", "value", "reference", "detail")
UTC = dt.timezone.utc

# ---------------------------------------------------------------------- images

EUMETSAT = "https://view.eumetsat.int/geoserver/{}/wms?service=WMS&version=1.3.0&request=GetCapabilities"
DWD = "https://maps.dwd.de/geoserver/dwd/Icon-eu_reg00625_fd_sl_TOTPREC01H/wms?service=WMS&version=1.3.0&request=GetCapabilities"
RADAR = "https://www.ipma.pt/resources.www/transf/radar/"
FAST = 120  # minutes. The images come every 5 to 15 min, about half an hour late
# The layers of site/js/satellite.js and seawind.js: a test keeps the two lists in agreement
LAYERS = {**dict.fromkeys(("mtg_fd:rgb_geocolour", "mtg_fd:ir105_hrfi", "mtg_fd:li_afa", "mtg_fd:h40b", "mtg_fd:rgb_fog",
                           "mtg_fd:rgb_dust", "mtg_fd:rgb_snow", "mtg_fd:frp", "msg_fes:wv062", "msg_fes:rgb_airmass", "msg_fes:rgb_ash", "msg_fes:rdt"), FAST),
          "copernicus:daily_sentinel3ab_olci_l1_rgb_fulres": 36 * 60,
          **dict.fromkeys(("eps:m01_ascat_wind", "eps:m03_ascat_wind"), 12 * 60)}
RUN_AGE = 18 * 60  # minutes since the start of the newest run of ICON-EU, which has one every 3 or 6 h

# ----------------------------------------------------------------------- radar

# Limits of the images (south, west, north, east) and name, as in site/js/islands.js
AREAS = {"por": ("por/pcr-", (34.011513, -12.454795, 43.792862, -4.345465)),
         "azo": ("azo/pcr_azo-", (32.83497, -35.01827, 44.06629, -21.19264)),
         "pst": ("mad/pcr_pst-", (30.01467, -19.87034, 35.96053, -12.89697))}
WET = 0.5     # mm in the hour: less can fall between two images
GAUGES = 3    # an hour with fewer wet gauges is not looked at
NEAR = 1.5    # km around the gauge: the wind moves the rain while it falls
HOURS = 4     # for each area and run: 12 images each
LOOK = 48     # hours back


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=20) as r:
        return r.read()


def newest_time(xml: str, name: str = "time") -> dt.datetime:
    """Default value of a dimension in the list of times of a layer."""
    m = re.search(rf'<Dimension name="{name}" default="([^"]+)"', xml, re.I)
    if not m:
        raise ValueError(f"no {name} in the list")
    return dt.datetime.fromisoformat(m[1].replace("Z", "+00:00"))


def radar_age(area: str, now: dt.datetime, get) -> float | None:
    """Minutes since the newest image of IPMA, looking 2 h back."""
    first = now - dt.timedelta(minutes=5 + now.minute % 5)
    for back in range(0, FAST + 1, 5):
        t = first - dt.timedelta(minutes=back)
        try:
            get(f"{RADAR}{AREAS[area][0]}{t:%Y-%m-%dT%H%M}.png")
            return (now - t).total_seconds() / 60
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    return None


def images(now: dt.datetime, get=fetch) -> tuple:
    """One row: sources with an image that is too old, or without an answer."""
    since = lambda t: (now - t).total_seconds() / 60
    jobs = {n: (most, lambda n=n: since(newest_time(get(EUMETSAT.format(n.replace(":", "/"))).decode()))) for n, most in LAYERS.items()}
    jobs |= {f"radar_{a}": (FAST, lambda a=a: radar_age(a, now, get)) for a in AREAS}
    jobs["dwd_rain"] = RUN_AGE, lambda: since(newest_time(get(DWD).decode(), "REFERENCE_TIME"))

    def one(item):
        name, (most, ask) = item
        try:
            age = ask()
        except (*ERRORS, UnicodeDecodeError) as e:
            print(f"{name}: {describe(e)}", file=sys.stderr)
            age = None
        return None if age is not None and age <= most else f"{name}={'none' if age is None else round(age)}"
    with ThreadPoolExecutor(4) as pool:
        late = [x for x in pool.map(one, jobs.items()) if x]
    return iso(now)[:16], "images", len(late), len(jobs), " ".join(late)


def read_png(d: bytes) -> tuple[int, int, bytes, list[bool]]:
    """Width, height, colour numbers and, for each number, whether it is rain. Only the format of IPMA."""
    if d[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    at, parts, data = 8, {}, []
    while at < len(d):
        n, kind = struct.unpack_from(">I4s", d, at)
        body = d[at + 8:at + 8 + n]
        if kind == b"IDAT":
            data.append(body)
        else:
            parts[kind] = body
        at += 12 + n
    w, h, *form = struct.unpack(">IIBBBBB", parts[b"IHDR"])
    raw, step = zlib.decompress(b"".join(data)), w + 1
    if form != [8, 3, 0, 0, 0] or len(raw) != step * h or any(raw[::step]):
        raise ValueError(f"another format of PNG: {form}")
    alpha, colours = parts.get(b"tRNS", b""), parts[b"PLTE"]
    rain = []
    for i in range(256):
        r, g, b = colours[3 * i:3 * i + 3] or (0, 0, 0)
        clear = i < len(alpha) and alpha[i] == 0
        rain.append(not clear and r + g + b > 0 and b - 2 * r < 200)  # as classOf in site/js/islands.js
    return w, h, raw, rain


def pixel(lon: float, lat: float, box: tuple, w: int, h: int) -> tuple[int, int]:
    """Column and line of a place in the image, which is in the Mercator projection."""
    y = lambda v: math.log(math.tan(math.pi / 4 + math.radians(v) / 2))
    s, west, n, east = box
    return int((lon - west) / (east - west) * w), int((y(n) - y(lat)) / (y(n) - y(s)) * h)


def seen(d: bytes, area: str, places: dict[str, tuple[float, float]]) -> set[str]:
    """Places with rain in the image."""
    w, h, raw, rain = read_png(d)
    box, out = AREAS[area][1], set()
    for sid, (lon, lat) in places.items():
        x, y = pixel(lon, lat, box, w, h)
        r = max(1, round(NEAR / (111.3 * math.cos(math.radians(lat)) * (box[3] - box[1]) / w)))
        if any(rain[v] for j in range(max(0, y - r), min(h, y + r + 1))
               for v in raw[j * (w + 1) + 1 + max(0, x - r):j * (w + 1) + 1 + min(w, x + r + 1)]):
            out.add(sid)
    return out


def area_of(lon: float, lat: float) -> str:
    return "por" if lon > -10 and lat > 36.5 else "azo" if lon < -24 else "pst"


def wet_hours(data: Path, now: dt.datetime) -> dict[tuple[str, str], dict[str, tuple[float, float]]]:
    """Gauges with rain in each hour and area, from the days that are still open."""
    where = {r["idEstacao"]: (float(r["lon"]), float(r["lat"])) for r in read_csv(data / "stations" / "stations.csv")}
    first, out = f"{now - dt.timedelta(hours=LOOK):%Y-%m-%dT%H:%M}", {}
    for path in sorted((data / "stations" / "open").glob("*.csv")):
        for r in read_csv(path):
            if r["time"] >= first and r["idEstacao"] in where and float(r["precAcumulada"] or 0) >= WET:
                at = where[r["idEstacao"]]
                out.setdefault((r["time"], area_of(*at)), {})[r["idEstacao"]] = at
    return {k: v for k, v in out.items() if len(v) >= GAUGES}


def radar_rows(data: Path, now: dt.datetime, get=fetch) -> tuple[list[tuple], list[str]]:
    """One row for each hour with rain that was not looked at yet, newest first."""
    done = {(r["time"], r["check"]) for p in (data / "checks").glob("*.csv") for r in read_csv(p)}
    rows, errors, count = [], [], dict.fromkeys(AREAS, 0)

    def image(url):
        try:
            return get(url)
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    for (stamp, area), places in sorted(wet_hours(data, now).items(), reverse=True):
        if (stamp, f"radar_{area}") in done or count[area] >= HOURS:
            continue
        count[area] += 1
        end, got, found = dt.datetime.fromisoformat(stamp), 0, set()
        try:
            urls = [f"{RADAR}{AREAS[area][0]}{end - dt.timedelta(minutes=m):%Y-%m-%dT%H%M}.png" for m in range(0, 60, 5)]
            with ThreadPoolExecutor(4) as pool:
                for d in pool.map(image, urls):
                    if d is not None:
                        got += 1
                        found |= seen(d, area, places)
        except (*ERRORS, struct.error, zlib.error, IndexError) as e:
            errors.append(f"radar_{area} {stamp}: {describe(e)}")
            continue
        if got < 9:
            rows.append((stamp, f"radar_{area}", "", len(places), f"{got} of 12 images"))  # not comparable
            continue
        rows.append((stamp, f"radar_{area}", len(found), len(places), " ".join(sorted(set(places) - found))))
    return rows[::-1], errors


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(UTC)
    try:
        rows, errors = radar_rows(a.data, now, get)
        rows.append(images(now, get))
        for month in sorted({r[0][:7] for r in rows}):
            append_csv(a.data / "checks" / f"{month}.csv", HEADER, [r for r in rows if r[0][:7] == month])
    except ERRORS as e:
        rows, errors = [], [describe(e)]
    for r in rows:
        print(*r[:4], r[4][:200])
    for e in errors:
        print(e, file=sys.stderr)
    log_run(a.data, now, "content", "error" if errors else "ok", n_records=len(rows), message="; ".join(errors)[:300])
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
