#!/usr/bin/env python3
"""Build site/data/lines.json: borders and coasts of other countries, and plate boundaries.

Usage: python scripts/build_lines.py   (needs shapely >= 2.1; run after build_areas.py)

Sources
- Natural Earth (public domain): 1:10m near Portugal, 1:50m in the rest of the map.
- Plate boundaries PB2002: Bird (2003), doi:10.1029/2001GC000252, converted by Hugo
  Ahlenius, Nordpil (ODC-BY 1.0), https://github.com/fraxen/tectonicplates

Portugal is left out, because the page draws it from CAOP.
"""
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import shapely
from shapely.geometry import shape
from shapely.ops import linemerge, unary_union

EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_{}.geojson"
PLATES = "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json"
BORDERS, COAST = "admin_0_boundary_lines_land", "coastline"
EXTENT = shapely.box(-75, 12, 40, 70)
NEAR = shapely.box(-32, 29, 5, 46)
MIN_ISLAND = 0.25  # degrees; shorter coasts far from Portugal are not visible
DATA = Path(__file__).resolve().parents[1] / "site" / "data"


def fetch(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return [(f["properties"], shape(f["geometry"])) for f in json.load(r)["features"]]


def coordinates(geom, digits):
    """Lines as lists of [latitude, longitude], the order that Leaflet uses."""
    if geom.geom_type == "MultiLineString":
        geom = linemerge(geom)
    out = []
    for line in shapely.get_parts(geom):
        points = [[round(y, digits), round(x, digits)] for x, y in line.coords]
        points = [p for i, p in enumerate(points) if not i or p != points[i - 1]]
        if len(points) > 1:
            out.append(points)
    return out


def merged(near, far, portugal, min_far=0):
    detail = unary_union([g for _, g in near]).intersection(NEAR).difference(portugal).simplify(0.01)
    rest = unary_union([g for _, g in far]).intersection(EXTENT).difference(NEAR).simplify(0.05)
    long = [p for p in shapely.get_parts(linemerge(rest)) if p.length >= min_far]
    return coordinates(detail, 3) + coordinates(shapely.multilinestrings(long), 2)


def main():
    urls = [EARTH.format(f"{scale}_{layer}") for layer in (BORDERS, COAST) for scale in ("10m", "50m")] + [PLATES]
    with ThreadPoolExecutor() as pool:
        borders10, borders50, coast10, coast50, plates = pool.map(fetch, urls)
    areas = json.loads((DATA / "areas.json").read_text("utf-8"))["features"]
    portugal = unary_union([shapely.make_valid(shape(f["geometry"])) for f in areas]).buffer(0.06)
    faults = {}
    for p, g in plates:
        part = g.intersection(EXTENT)
        if not part.is_empty:
            faults.setdefault(p["Name"], []).append(part)
    out = {"borders": merged(borders10, borders50, portugal),
           "coast": merged(coast10, coast50, portugal, MIN_ISLAND),
           "plates": [{"name": n, "lines": coordinates(unary_union(g), 2)} for n, g in sorted(faults.items())]}
    path = DATA / "lines.json"
    path.write_text(json.dumps(out, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    print({k: len(v) for k, v in out.items()}, [p["name"] for p in out["plates"]], f"{path.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
