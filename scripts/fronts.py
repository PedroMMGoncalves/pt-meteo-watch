#!/usr/bin/env python3
"""Extract the forecast weather fronts from the Atlantic charts of NOAA.

The Ocean Prediction Center (OPC) of NOAA publishes surface forecasts for 24, 48, 72 and
96 h, with fronts drawn by forecasters, only as images. This script separates the fronts
by colour and shape and writes their outlines in geographic coordinates.

Usage:
    python scripts/fronts.py [--data DIR]      # writes DIR/fronts.json when a chart is new

Dependencies: Python >= 3.11, standard library only.
Source: https://ocean.weather.gov/Atl_tab.php, public domain (US government work).

Methodological limits
- One pixel is about 0.09 degrees (10 km). Fronts hidden by text on the chart have gaps.
- Storm tracks have the same red as warm fronts. They are removed because their line is
  thicker, so a short piece of a warm front can be lost where the two cross.
- Troughs (dashed orange lines) are left out.
"""
from __future__ import annotations

import argparse
import datetime as dt
import email.utils
import json
import math
import sys
import urllib.request
from pathlib import Path

URL = "https://ocean.weather.gov/shtml/A_{}hrsfc.gif"
HOURS = (24, 48, 72, 96)
USER_AGENT = "pt-meteo-watch (+https://github.com/PedroMMGoncalves/pt-meteo-watch)"
KEEP = dt.timedelta(hours=18)  # charts for older times are dropped
SIZE = (1200, 764)
# Mercator projection, fitted to the printed lines: columns of 90, 80, 70, 50 and 0 degrees
# west and rows of 60, 50 and 30 degrees north, all within one pixel.
X0, PER_DEGREE = 1070.0, 10.81
Y0, PER_RADIAN = 908.6, 620.1
COLUMNS, ROWS = (97, 205, 313, 529, 1070), (92, 282, 568)
WEST = 200  # column where the map of the page starts, about 80 degrees west
COLD, WARM, OCCLUDED = 1, 2, 3


class ChartError(RuntimeError):
    """The chart does not have the expected format."""


# ------------------------------------------------------------------------- image

def read_gif(data: bytes) -> tuple[int, int, list[tuple[int, int, int]], bytearray]:
    """Decode the first image of a GIF: width, height, palette and one index per pixel."""
    if data[:4] != b"GIF8":
        raise ChartError("not a GIF")
    flags, pos = data[10], 13
    palette: list = []

    def table(at: int, bits: int) -> tuple[list, int]:
        n = 2 << bits
        return [tuple(data[at + 3 * i: at + 3 * i + 3]) for i in range(n)], at + 3 * n

    if flags & 0x80:
        palette, pos = table(pos, flags & 7)
    while data[pos] != 0x2C:  # skip the extensions before the image
        if data[pos] != 0x21:
            raise ChartError("GIF without an image")
        pos += 2
        while data[pos]:
            pos += data[pos] + 1
        pos += 1
    w, h = (int.from_bytes(data[pos + k: pos + k + 2], "little") for k in (5, 7))
    flags, pos = data[pos + 9], pos + 10
    if flags & 0x80:
        palette, pos = table(pos, flags & 7)
    if flags & 0x40:
        raise ChartError("interlaced GIF")
    start, pos, blocks = data[pos], pos + 1, []
    while data[pos]:
        blocks.append(data[pos + 1: pos + 1 + data[pos]])
        pos += data[pos] + 1
    clear, out = 1 << start, bytearray()
    base = [bytes((i,)) for i in range(clear)] + [b"", b""]
    codes, size, old, acc, bits = base[:], start + 1, None, 0, 0
    for byte in b"".join(blocks):
        acc |= byte << bits
        bits += 8
        while bits >= size:
            code = acc & ((1 << size) - 1)
            acc >>= size
            bits -= size
            if code == clear:
                codes, size, old = base[:], start + 1, None
                continue
            if code == clear + 1:
                break
            entry = codes[code] if code < len(codes) else old + old[:1]
            out += entry
            if old is not None and len(codes) < 4096:
                codes.append(old + entry[:1])
                if len(codes) == 1 << size and size < 12:
                    size += 1
            old = entry
    if len(out) < w * h:
        raise ChartError("incomplete GIF")
    return w, h, palette, out


# ------------------------------------------------------------------------ fronts

def strength(rgb: tuple[int, int, int]) -> tuple[int, float]:
    """Kind of front of a colour and how strong it is, from 0 (white) to 1."""
    r, g, b = rgb
    if b > 235 and g < 200 and b - r > 45 and abs(r - g) < 14:
        return COLD, (255 - r) / 255
    if r > 235 and g < 200 and r - g > 45 and abs(g - b) < 14:
        return WARM, (255 - g) / 255
    if b > 235 and b - g > 45 and r - g > 25:
        return OCCLUDED, (255 - g) / 255
    return 0, 0.0


def erode(cells: set, r: int) -> set:
    """Cells whose square of side 2r+1 is full."""
    span = range(-r, r + 1)
    rows = {(x, y) for x, y in cells if all((x + d, y) in cells for d in span)}
    return {(x, y) for x, y in rows if all((x, y + d) in rows for d in span)}


def dilate(cells: set, r: int) -> set:
    span = range(-r, r + 1)
    rows = {(x + d, y) for x, y in cells for d in span}
    return {(x, y + d) for x, y in rows for d in span}


def parts(cells: set) -> list[set]:
    """Groups of touching cells."""
    left, out = set(cells), []
    while left:
        stack = [left.pop()]
        group = set(stack)
        while stack:
            x, y = stack.pop()
            for n in ((x + a, y + b) for a in (-1, 0, 1) for b in (-1, 0, 1)):
                if n in left:
                    left.remove(n)
                    group.add(n)
                    stack.append(n)
        out.append(group)
    return out


def length(group: set) -> float:
    xs, ys = [c[0] for c in group], [c[1] for c in group]
    return math.hypot(max(xs) - min(xs), max(ys) - min(ys))


def fronts(cells: dict[int, set]) -> dict[int, set]:
    """Keep the fronts among all marks of the same colours.

    Fronts carry triangles or semicircles, the only marks where a square of 7 pixels fits,
    apart from the head of an arrow, where it fits once or twice. Letters are thick but
    small, and the lines of storm tracks are thicker than those of fronts.
    """
    out = {}
    for kind, all_cells in cells.items():
        symbols = dilate(erode(all_cells, 3), 5)
        if kind == WARM:
            for run in parts(erode(all_cells, 1) - symbols):
                if length(run) > 12:
                    all_cells = all_cells - dilate(run, 2)
        kept: set = set()
        for group in parts(all_cells):
            solid = len(erode(group, 3))
            thin = not erode(group, 1)
            if solid >= (5 if kind == WARM else 1) or (thin and length(group) > 25):
                kept |= group
        # Short pieces of line, cut off by text, are kept beside a front.
        near = dilate(kept, 6)
        for group in parts(all_cells - kept):
            if not erode(group, 1) and length(group) > 6 and group & near:
                kept |= group
        out[kind] = kept
    return out


def outlines(value, cells: set) -> list[list[tuple[float, float]]]:
    """Closed lines where the strength of the colour is one half, in pixels."""
    def at(x: int, y: int) -> float:
        return value(x, y) if (x, y) in area else 0.0

    area = dilate(cells, 1)
    link: dict = {}
    for x, y in dilate(area, 1):
        a, b, c, d = at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)
        cuts = []  # crossings of the four sides, in order; `up` when the inside begins
        for side, (p, q) in enumerate(((a, b), (b, c), (c, d), (d, a))):
            if (p >= 0.5) != (q >= 0.5):
                f = (0.5 - p) / (q - p)
                point = ((x + f, y), (x + 1, y + f), (x + 1 - f, y + 1), (x, y + 1 - f))[side]
                key = ((x, y, 0), (x + 1, y, 1), (x, y + 1, 0), (x, y, 1))[side]
                cuts.append((q >= 0.5, key, point))
        for k, (up, key, point) in enumerate(cuts):
            if up:  # the inside lies between this crossing and the next one
                link[key] = (point, cuts[(k + 1) % len(cuts)][1])
    rings = []
    while link:
        key = next(iter(link))
        ring = []
        while key in link:
            point, key = link.pop(key)
            ring.append(point)
        if len(ring) > 5:
            rings.append(ring)
    return rings


def simplify(line: list, tolerance: float) -> list:
    """Remove points closer than the tolerance to the line without them."""
    if len(line) < 3:
        return line
    (ax, ay), (bx, by) = line[0], line[-1]
    size = math.hypot(bx - ax, by - ay)

    def distance(p) -> float:
        if not size:
            return math.hypot(p[0] - ax, p[1] - ay)
        return abs((bx - ax) * (ay - p[1]) - (ax - p[0]) * (by - ay)) / size

    far = max(range(1, len(line) - 1), key=lambda i: distance(line[i]))
    if distance(line[far]) <= tolerance:
        return [line[0], line[-1]]
    return simplify(line[: far + 1], tolerance)[:-1] + simplify(line[far:], tolerance)


def to_geo(x: float, y: float) -> list[float]:
    """Latitude and longitude of a chart position."""
    lat = 2 * math.atan(math.exp((Y0 - y) / PER_RADIAN)) - math.pi / 2
    return [round(math.degrees(lat), 2), round((x - X0) / PER_DEGREE, 2)]


# ------------------------------------------------------------------------- chart

def check_layout(pixel) -> None:
    """The printed meridians and parallels must be where the projection expects them."""
    def grid(c) -> bool:
        return all(abs(v - e) < 25 for v, e in zip(c, (99, 115, 120)))

    columns = sum(sum(grid(pixel(x, y)) for y in range(70, 690)) > 250 for x in COLUMNS)
    rows = sum(sum(grid(pixel(x, y)) for x in range(45, 1180)) > 450 for y in ROWS)
    if columns < 4 or rows < 2:
        raise ChartError("another map projection")


def printed_hour(pixel) -> int:
    """Hour of validity in the title, 00 or 12 UTC, from the shape of its first digit."""
    one, zero = sum(pixel(105, 44)) < 330, sum(pixel(102, 44)) < 330
    if one == zero:
        raise ChartError("validity time not recognised")
    return 12 if one else 0


def valid_time(published: dt.datetime, hours: int, hour: int) -> dt.datetime:
    """A chart is made from the last 00 or 12 UTC analysis before its publication."""
    base = published.replace(hour=hour, minute=0, second=0, microsecond=0)
    if base > published:
        base -= dt.timedelta(days=1)
    return base + dt.timedelta(hours=hours)


def read_chart(data: bytes, published: dt.datetime, hours: int) -> dict:
    """Validity and outlines of the fronts of one chart."""
    w, h, palette, index = read_gif(data)
    if (w, h) != SIZE:
        raise ChartError(f"another size: {w} x {h}")

    def pixel(x: int, y: int):
        return palette[index[y * w + x]]

    check_layout(pixel)
    valid = valid_time(published, hours, printed_hour(pixel))
    kinds = [strength(c) for c in palette]
    cells: dict[int, set] = {COLD: set(), WARM: set(), OCCLUDED: set()}
    for i in range(w * h):
        kind, value = kinds[index[i]]
        if value >= 0.5 and i % w >= WEST and not (i % w < 345 and i // w < 72):
            cells[kind].add((i % w, i // w))
    out = {}
    for kind, kept in fronts(cells).items():
        def value(x: int, y: int, kind=kind) -> float:
            if not (0 <= x < w and 0 <= y < h):
                return 0.0
            k, v = kinds[index[y * w + x]]
            return v if k == kind else 0.0

        rings = [[to_geo(*p) for p in simplify(r, 0.25)] for r in outlines(value, kept)]
        out[str(kind)] = [r for r in rings if len(r) > 3]
    return {"valid": f"{valid:%Y-%m-%dT%H:%MZ}", "published": f"{published:%Y-%m-%dT%H:%MZ}",
            "hours": hours, "fronts": out}


# -------------------------------------------------------------------------- main

def fetch(url: str) -> tuple[bytes, dt.datetime]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read(), email.utils.parsedate_to_datetime(r.headers["Last-Modified"])


def update(old: list[dict], now: dt.datetime, get=fetch) -> tuple[list[dict], list[str]]:
    """Charts to keep, one for each time and the newest wins, and the errors found."""
    charts, errors = {c["valid"]: c for c in old}, []
    for hours in HOURS:
        try:
            data, published = get(URL.format(hours))
            if any(c["hours"] == hours and c["published"] == f"{published:%Y-%m-%dT%H:%MZ}" for c in old):
                continue
            chart = read_chart(data, published, hours)
            known = charts.get(chart["valid"])
            if not known or known["published"] <= chart["published"]:
                charts[chart["valid"]] = chart
        except (OSError, ChartError, ValueError, IndexError, KeyError, TypeError) as e:
            errors.append(f"{hours} h: {type(e).__name__}: {e}")
    limit = f"{now - KEEP:%Y-%m-%dT%H:%MZ}"
    return [charts[k] for k in sorted(charts) if k >= limit], errors


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    path = ap.parse_args(argv).data / "fronts.json"
    old = json.loads(path.read_text("utf-8"))["charts"] if path.exists() else []
    charts, errors = update(old, now or dt.datetime.now(dt.timezone.utc), get)
    if charts != old:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"source": "NOAA/NWS Ocean Prediction Center, public domain", "charts": charts}
        path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    for e in errors:
        print(f"FAILED fronts {e}", file=sys.stderr)
    print(f"fronts: {len(charts)} charts")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
