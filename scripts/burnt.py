#!/usr/bin/env python3
"""Store the burnt areas of the last 12 months, in Portugal and next to it, in one small file.

Usage:
    python scripts/burnt.py              # writes data/burnt/latest.json, once a day at most

Dependencies: Python >= 3.11, standard library only.
Source: European Forest Fire Information System (EFFIS), Copernicus Emergency Management
Service, https://forest-fire.emergency.copernicus.eu/, CC BY 4.0. Changes: only some fires
and fields are kept, and the outlines are simplified.

File: JSON with one fire in each line, in order of identifier: id, date (UTC, as published),
ha (as published), place (municipality or parish given by EFFIS), country and rings, which are
lists of [latitude, longitude]. The outer rings and the unburnt islands inside are together:
draw them with the even-odd rule.

Methodological limits
- The perimeters come from satellite images. Small fires are often missing.
- Fires below MIN_HA are left out here. On 29 December 2026 they were 61 % of the fires and
  2 % of the area.
- Outlines are simplified by about 50 m, and parts under 1 ha are left out. The area is the
  published one, not that of the simplified outline.
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.client
import json
import math
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

WFS = "https://maps.effis.emergency.copernicus.eu/effis?"
USER_AGENT = "pt-meteo-watch (+https://github.com/PedroMMGoncalves/pt-meteo-watch)"
# South, west, north, east: mainland and border, Madeira, Azores.
BOXES = ((36.7, -9.8, 42.4, -5.9), (32.3, -17.4, 33.2, -16.2), (36.8, -31.5, 39.9, -24.8))
MIN_HA = 10
MIN_PART_HA = 1
TOLERANCE = 0.0005  # degrees
EVERY = dt.timedelta(hours=23)
DAYS = 365
ERRORS = (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError)


def query(since: dt.date) -> str:
    box = "".join('<BBOX><ValueReference>msGeometry</ValueReference><gml:Envelope srsName="urn:ogc:def:crs:EPSG::4326">'
                  f"<gml:lowerCorner>{s} {w}</gml:lowerCorner><gml:upperCorner>{n} {e}</gml:upperCorner></gml:Envelope></BBOX>"
                  for s, w, n, e in BOXES)
    rule = ('<Filter xmlns="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><And>'
            f"<PropertyIsGreaterThanOrEqualTo><ValueReference>FIREDATE</ValueReference><Literal>{since}</Literal></PropertyIsGreaterThanOrEqualTo>"
            f"<Or>{box}</Or></And></Filter>")
    return WFS + urllib.parse.urlencode({
        "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeName": "ms:modis.ba.poly",
        "outputFormat": "geojson", "srsName": "EPSG:4326", "FILTER": rule})


def fetch(since: dt.date) -> dict:
    request = urllib.request.Request(query(since), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=90) as r:
        return json.load(r)


def simplify(points: list, tolerance: float) -> list:
    """Douglas-Peucker. The ring is cut at its first point and at the one farthest from it."""
    def far(a, b):
        (x0, y0), (x1, y1) = points[a], points[b]
        dx, dy = x1 - x0, y1 - y0
        length = math.hypot(dx, dy)
        best, at = 0.0, None
        for i in range(a + 1, b):
            x, y = points[i]
            d = abs(dx * (y - y0) - dy * (x - x0)) / length if length else math.hypot(x - x0, y - y0)
            if d > best:
                best, at = d, i
        return best, at
    keep, todo = {0, len(points) - 1}, [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        distance, at = far(a, b)
        if at is not None and distance > tolerance:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def hectares(ring: list) -> float:
    """Area of a small ring of [longitude, latitude]."""
    twice = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))
    return abs(twice) / 2 * 111.2 ** 2 * math.cos(math.radians(ring[0][1])) * 100


def polygons(geometry: dict | None) -> list:
    """Some fires are collections that also hold stray lines, which have no area."""
    kind = (geometry or {}).get("type")
    if kind == "GeometryCollection":
        return [p for g in geometry["geometries"] for p in polygons(g)]
    return [geometry["coordinates"]] if kind == "Polygon" else geometry["coordinates"] if kind == "MultiPolygon" else []


def outline(geometry: dict) -> list:
    rings = [[p[:2] for p in ring] for part in polygons(geometry) for ring in part]
    if not rings:
        return []
    big = [r for r in rings if hectares(r) >= MIN_PART_HA] or [max(rings, key=hectares)]
    out = []
    for ring in big:
        line = [[round(y, 4), round(x, 4)] for x, y in simplify(ring, TOLERANCE)]
        if len(line) > 3:
            out.append(line[:-1])  # the first point is not repeated at the end
    return out


def read(payload: dict) -> list[dict]:
    """Fires of a WFS answer. Raises if the answer is not complete."""
    features = payload["features"]
    if payload["numberMatched"] != len(features) or not features:
        raise ValueError(f"{len(features)} fires of {payload['numberMatched']}")
    fires = []
    for f in features:
        p = f["properties"]
        ha = round(float(p["AREA_HA"]))
        if ha < MIN_HA:
            continue
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", p["FIREDATE"][:10]):
            raise ValueError(f"date {p['FIREDATE']}")
        rings = outline(f["geometry"])
        if rings:
            fires.append({"id": int(p["id"]), "date": p["FIREDATE"][:10], "ha": ha,
                          "place": p["COMMUNE"] or "", "country": p["COUNTRY"], "rings": rings})
    return sorted(fires, key=lambda f: f["id"])


def write(path: Path, now: dt.datetime, fires: list[dict]) -> None:
    head = {"source": "EFFIS, Copernicus Emergency Management Service, CC BY 4.0; reduced and simplified",
            "read_at": f"{now:%Y-%m-%dT%H:%MZ}", "since": f"{now - dt.timedelta(days=DAYS):%Y-%m-%d}", "min_ha": MIN_HA}
    lines = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in fires)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(head, ensure_ascii=False)[:-1] + ', "fires": [\n' + lines + "\n]}\n", "utf-8", newline="\n")


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    path = ap.parse_args(argv).data / "burnt" / "latest.json"
    now = now or dt.datetime.now(dt.timezone.utc)
    if path.exists():
        read_at = dt.datetime.fromisoformat(json.loads(path.read_text("utf-8"))["read_at"])
        if now - read_at < EVERY:
            print("burnt areas: not due")
            return 0
    try:
        fires = read(get((now - dt.timedelta(days=DAYS)).date()))
    except ERRORS as e:
        print(f"FAILED burnt areas: {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    write(path, now, fires)
    print(f"burnt areas: {len(fires)} fires, {path.stat().st_size / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
