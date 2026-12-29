#!/usr/bin/env python3
"""Extract weather fronts from the Atlantic charts of DWD and NOAA.

Deutscher Wetterdienst (DWD) publishes a surface analysis every 6 h, and the Ocean
Prediction Center (OPC) of NOAA publishes surface forecasts for 24, 48, 72 and 96 h. In
both, forecasters draw the fronts, and the charts are only images. This script separates
the fronts by colour and shape and writes their lines and symbols in geographic
coordinates.

Usage:
    python scripts/fronts.py [--data DIR]      # writes DIR/fronts.json when a chart is new

Dependencies: Python >= 3.11, standard library only.
Sources: https://www.dwd.de/ (CC BY 4.0) and https://ocean.weather.gov/Atl_tab.php
(public domain, US government work).

Methodological limits
- One pixel is about 0.09 degrees (10 km) for NOAA and, after grouping 3 x 3 pixels, 0.05
  degrees for DWD. Fronts hidden by text on the chart have gaps.
- In the charts of NOAA, storm tracks have the same red as warm fronts. They are removed because their line is
  thicker, so a short piece of a warm front can be lost where the two cross.
- Troughs (dashed orange lines) are left out.
"""
from __future__ import annotations

import argparse
import datetime as dt
import email.utils
import heapq
import json
import math
import sys
import urllib.request
import zlib
from itertools import accumulate
from pathlib import Path

URL = "https://ocean.weather.gov/shtml/A_{}hrsfc.gif"
HOURS = (24, 48, 72, 96)
ANALYSIS_URL = "https://www.dwd.de/DWD/wetter/wv_spez/hobbymet/wetterkarten/bwk_bodendruck_na_ana.png"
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
STEPS = [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b]
# The chart of DWD is polar stereographic, fitted to its meridians and parallels.
A_SIZE, A_X0, A_Y0, A_K, A_LON0 = (4389, 3114), 2791.4, -617.2, 6613.6, 10
SEA = ((-23, 43.5), (-28, 36.5), (-15.5, 48.3), (-33, 44), (-12.7, 37.6), (-23, 53.5), (5, 38.7))
LAND = ((-4.5, 40.7), (2.3, 47.3), (12.5, 50.6), (26, 51.7), (4.3, 32.3), (15.7, 63.4), (-5.5, 32.5))
GROUP = 3  # pixels of the chart of DWD on each side of a cell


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


def read_png(data: bytes) -> tuple[int, int, int, list[bytes]]:
    """Decode a PNG in 8-bit colour: width, height, bytes per pixel and rows."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ChartError("not a PNG")
    pos, packed = 8, []
    w = h = n = 0
    while pos < len(data):
        size, name = int.from_bytes(data[pos:pos + 4], "big"), data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + size]
        if name == b"IHDR":
            w, h = int.from_bytes(body[:4], "big"), int.from_bytes(body[4:8], "big")
            n = {2: 3, 6: 4}.get(body[9], 0)
            if body[8] != 8 or not n or body[12]:
                raise ChartError("another kind of PNG")
        elif name == b"IDAT":
            packed.append(body)
        pos += size + 12
    raw, step = zlib.decompress(b"".join(packed)), w * n + 1
    if len(raw) != step * h:
        raise ChartError("incomplete PNG")
    above, rows = bytes(w * n), []
    for y in range(h):
        kind, row = raw[y * step], bytearray(raw[y * step + 1:(y + 1) * step])
        if kind == 1:
            for c in range(n):
                row[c::n] = bytes(accumulate(row[c::n], lambda a, b: (a + b) & 255))
        elif kind == 2:
            row = bytearray((a + b) & 255 for a, b in zip(row, above))
        elif kind in (3, 4):
            for c in range(n):
                left = corner = 0
                out = bytearray()
                for v, up in zip(row[c::n], above[c::n]):
                    if kind == 3:
                        near = (left + up) >> 1
                    else:
                        p, q, s = abs(up - corner), abs(left - corner), abs(left + up - 2 * corner)
                        near = left if p <= q and p <= s else up if q <= s else corner
                    left, corner = (v + near) & 255, up
                    out.append(left)
                row[c::n] = out
        elif kind:
            raise ChartError("damaged PNG")
        above = bytes(row)
        rows.append(above)
    return w, h, n, rows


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


def far(cells: set, start: tuple, avoid: set) -> tuple[tuple, dict]:
    """The cell farthest from the start, walking inside the cells, and the way back. Cells to
    avoid, such as the tips of the symbols, can be on the way but not at the end."""
    back, dist, heap, last = {start: None}, {start: 0.0}, [(0.0, start)], start
    while heap:
        d, here = heapq.heappop(heap)
        if d > dist[here]:
            continue
        if here not in avoid:
            last = here
        x, y = here
        for a, b in STEPS:
            n, e = (x + a, y + b), d + math.hypot(a, b)
            if n in cells and e < dist.get(n, math.inf):
                dist[n], back[n] = e, here
                heapq.heappush(heap, (e, n))
    return last, back


def smooth(line: list, half: int) -> list:
    """Moving mean; the window shrinks near the ends, which stay where they are."""
    out = []
    for i in range(len(line)):
        k = min(half, i, len(line) - 1 - i)
        part = line[i - k: i + k + 1]
        out.append((sum(p[0] for p in part) / len(part), sum(p[1] for p in part) / len(part)))
    return out


def join(lines: list[list], gap: float) -> list[list]:
    """Connect pieces of the same front that text or a symbol of another line cut."""
    def heading(a, b) -> float:
        return math.atan2(b[1] - a[1], b[0] - a[0])

    def bend(a: float, b: float) -> float:
        return abs((a - b + math.pi) % (2 * math.pi) - math.pi)

    lines = [list(x) for x in lines]
    while True:
        best = None
        for i, first in enumerate(lines):
            for j, second in enumerate(lines):
                if i == j:
                    continue
                for a in (first, first[::-1]):
                    for b in (second, second[::-1]):
                        d = math.dist(a[-1], b[0])
                        if d >= gap or (best and d >= best[0]):
                            continue
                        out, on = heading(a[-min(12, len(a))], a[-1]), heading(b[0], b[min(11, len(b) - 1)])
                        if bend(out, on) < 0.8 and (d < 3 or bend(out, heading(a[-1], b[0])) < 0.6):
                            best = (d, i, j, a + b)
        if not best:
            return lines
        _, i, j, line = best
        lines = [x for k, x in enumerate(lines) if k not in (i, j)] + [line]


def trace(cells: set, core: int, least: float, gap: float) -> list[tuple[list, list]]:
    """Lines and symbols of the fronts of one kind, in cells.

    Each line is the longest shortest way through a group of cells, which follows the front
    and passes along the base of its symbols. A symbol is where a square of side 2 core + 1
    fits; it is kept as its place on the line and the side to which it points (1 or -1).
    """
    symbols = [dilate(g, core) & cells for g in parts(erode(cells, core))]
    tips = set().union(*symbols)
    lines = []
    left = set(cells)
    while left:
        for g in parts(left):
            left = left - g
            if length(g) < least:
                continue
            start, _ = far(g, min(g), tips)
            end, back = far(g, start, tips)
            line = []
            while end is not None:
                line.append(end)
                end = back[end]
            if len(line) < least:
                continue
            lines.append(line)
            # What is left may be a branch; symbols on the line are not.
            rest = g - dilate(set(line), 2)
            for sym in symbols:
                rest -= dilate(sym, 1)
            left |= {c for part in parts(rest) if length(part) >= 2 * least for c in part}
    out = []
    lines = [smooth(smooth(x, 7), 7) for x in join(lines, gap)]
    marks: list[dict] = [{} for _ in lines]
    for sym in symbols:
        cx, cy = sum(c[0] for c in sym) / len(sym), sum(c[1] for c in sym) / len(sym)
        d, k, i = min(((x - cx) ** 2 + (y - cy) ** 2, k, i) for k, line in enumerate(lines) for i, (x, y) in enumerate(line)) if lines else (1e9, 0, 0)
        if d > (4 * core) ** 2:
            continue
        line = lines[k]
        (ax, ay), (bx, by) = line[max(0, i - 5)], line[min(len(line) - 1, i + 5)]
        size = math.hypot(bx - ax, by - ay) or 1
        # Height of the symbol on each side of the line. It points to the higher one.
        tip = max((((bx - ax) * (y - line[i][1]) - (by - ay) * (x - line[i][0])) / size for x, y in sym), key=abs)
        if abs(tip) >= core + 1.5 and all(abs(i - n) > 3 * core for n in marks[k]):
            marks[k][i] = 1 if tip > 0 else -1
    for line, found in zip(lines, marks):
        if not found and len(line) < 4 * least:
            continue  # a short piece without symbols is seldom a front
        out.append((line, [(line[i], line[max(0, i - 5)], line[min(len(line) - 1, i + 5)], found[i]) for i in sorted(found)]))
    return out


def describe(cells: set, geo, core: int, least: float, gap: float) -> list[dict]:
    """Fronts of one kind: line and symbols in geographic coordinates. A symbol is [latitude,
    longitude, direction], with the direction in which it points in degrees from north."""
    out = []
    for line, marks in trace(cells, core, least, gap):
        symbols = []
        for at, before, after, side in marks:
            (la, lo), (lb, lp) = geo(*before), geo(*after)
            along = math.degrees(math.atan2((lp - lo) * math.cos(math.radians((la + lb) / 2)), lb - la))
            symbols.append([*geo(*at), round((along + 90 * side) % 360)])
        out.append({"line": [geo(*p) for p in line[:-1:6] + line[-1:]], "symbols": symbols})
    return out


def to_geo(x: float, y: float) -> list[float]:
    """Latitude and longitude of a chart position."""
    lat = 2 * math.atan(math.exp((Y0 - y) / PER_RADIAN)) - math.pi / 2
    return [round(math.degrees(lat), 3), round((x - X0) / PER_DEGREE, 3)]


def analysis_xy(lon: float, lat: float) -> tuple[float, float]:
    """Position on the chart of DWD."""
    r, a = A_K * math.tan(math.pi / 4 - math.radians(lat) / 2), math.radians(lon - A_LON0)
    return A_X0 + r * math.sin(a), A_Y0 + r * math.cos(a)


def analysis_geo(x: float, y: float) -> list[float]:
    """Latitude and longitude of a position on the chart of DWD."""
    dx, dy = x - A_X0, y - A_Y0
    lat = 90 - 2 * math.degrees(math.atan(math.hypot(dx, dy) / A_K))
    return [round(lat, 3), round(A_LON0 + math.degrees(math.atan2(dx, dy)), 3)]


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
    """Validity and fronts of one chart."""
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
    out = {str(kind): describe(kept, to_geo, 2, 8, 16) for kind, kept in fronts(cells).items()}
    return {"valid": f"{valid:%Y-%m-%dT%H:%MZ}", "published": f"{published:%Y-%m-%dT%H:%MZ}",
            "hours": hours, "lines": out}


def analysis_kind(r: int, g: int, b: int) -> int:
    """Kind of front of a colour of the chart of DWD, where only fronts have strong colours."""
    if max(r, g, b) - min(r, g, b) < 75:
        return 0
    if r > 180 and b > 180:
        return OCCLUDED
    return COLD if b > r + 60 else WARM if r > b + 60 and r > g + 60 else 0


def check_analysis(pixel) -> None:
    """Land (grey) and sea (blue) must be where the projection expects them."""
    def blue(place) -> bool:
        x, y = map(round, analysis_xy(*place))
        near = [pixel(x + i, y + j) for i in range(-12, 13, 4) for j in range(-12, 13, 4)]
        clear = [c for c in near if c[0] > 100]  # without text and lines, which are dark
        return sum(c[2] - c[0] > 15 for c in clear) * 2 > len(clear)

    if not all(map(blue, SEA)) or any(map(blue, LAND)):
        raise ChartError("another map projection")


def analysis_time(published: dt.datetime) -> dt.datetime:
    """Analyses are for 00, 06, 12 and 18 UTC. A chart takes more than 1 h to draw, so one
    published just after such an hour is for the hour before."""
    base = published - dt.timedelta(hours=1)
    return base.replace(hour=base.hour // 6 * 6, minute=0, second=0, microsecond=0)


def read_analysis(data: bytes, published: dt.datetime) -> dict:
    """Validity and fronts of the analysis of DWD."""
    w, h, n, rows = read_png(data)
    if (w, h) != A_SIZE:
        raise ChartError(f"another size: {w} x {h}")
    check_analysis(lambda x, y: tuple(rows[y][x * n:x * n + 3]))
    known: dict = {}
    share: dict[int, dict] = {COLD: {}, WARM: {}, OCCLUDED: {}}
    count = 0
    for y, row in enumerate(rows):
        for x, c in enumerate(zip(row[0::n], row[1::n], row[2::n])):
            kind = known.get(c)
            if kind is None:
                kind = known[c] = analysis_kind(*c)
            if kind:
                cell = (x // GROUP, y // GROUP)
                share[kind][cell] = share[kind].get(cell, 0) + 1
                count += 1
    if count > w * h * 0.04:
        raise ChartError("other colours")
    def geo(x: float, y: float) -> list[float]:
        return analysis_geo(x * GROUP + (GROUP - 1) / 2, y * GROUP + (GROUP - 1) / 2)

    out = {}
    for kind, count_of in share.items():
        cells = {c for c, n in count_of.items() if n * 4 > GROUP ** 2}
        out[str(kind)] = describe(cells, geo, 2, 8, 12)
    valid = analysis_time(published)
    return {"valid": f"{valid:%Y-%m-%dT%H:%MZ}", "published": f"{published:%Y-%m-%dT%H:%MZ}",
            "hours": 0, "lines": out}


# -------------------------------------------------------------------------- main

def fetch(url: str, known: set[str]) -> tuple[bytes | None, dt.datetime]:
    """A chart and its time of publication. A known chart is not downloaded again."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as r:
        published = email.utils.parsedate_to_datetime(r.headers["Last-Modified"]).astimezone(dt.timezone.utc)
        return None if f"{published:%Y-%m-%dT%H:%MZ}" in known else r.read(), published


def update(old: list[dict], now: dt.datetime, get=fetch) -> tuple[list[dict], list[str]]:
    """Charts to keep and the errors found. For each time, an analysis replaces a forecast
    and a newer forecast replaces an older one."""
    charts, errors = {c["valid"]: c for c in old}, []
    for hours in (0, *HOURS):
        try:
            seen = {c["published"] for c in old if c["hours"] == hours}
            data, published = get(URL.format(hours) if hours else ANALYSIS_URL, seen)
            if data is None:
                continue
            chart = read_chart(data, published, hours) if hours else read_analysis(data, published)
            known = charts.get(chart["valid"])
            if not known or not hours or (known["hours"] and known["published"] <= chart["published"]):
                charts[chart["valid"]] = chart
        except (OSError, ChartError, ValueError, IndexError, KeyError, TypeError, zlib.error) as e:
            errors.append(f"{hours} h: {type(e).__name__}: {e}")
    limit = f"{now - KEEP:%Y-%m-%dT%H:%MZ}"
    return [charts[k] for k in sorted(charts) if k >= limit], errors


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    path = ap.parse_args(argv).data / "fronts.json"
    old = json.loads(path.read_text("utf-8"))["charts"] if path.exists() else []
    old = [c for c in old if "lines" in c]
    charts, errors = update(old, now or dt.datetime.now(dt.timezone.utc), get)
    if charts != old:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"source": "Analyses (0 h): Deutscher Wetterdienst, CC BY 4.0. Forecasts: NOAA/NWS Ocean Prediction Center, public domain", "charts": charts}
        path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    for e in errors:
        print(f"FAILED fronts {e}", file=sys.stderr)
    print(f"fronts: {len(charts)} charts")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
