#!/usr/bin/env python3
"""Build site/data/towns.json and site/data/municipalities.json from CAOP 2025.

Usage: python scripts/build_towns.py   (needs shapely >= 2.1; run after build_areas.py)

- towns.json: the 308 municipalities with their district or island, the warning areas
  that they belong to, the point of the forecast, and a point at sea for coastal ones.
- municipalities.json: outlines of the 278 mainland municipalities, for the fire risk map.

Method
- The point of the forecast is the one that IPMA uses for its own municipal forecast.
  When it is missing, or outside the municipality, a point inside the largest part is used.
- A municipality is coastal when it is at most COAST_KM from the sea. "Sea" is what lies more
  than OFFSHORE_KM from land, so estuaries and lagoons do not count. Its point at sea
  is the closest one to the point of the forecast.
"""
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import shapely
from shapely.geometry import Point, shape
from shapely.ops import nearest_points, unary_union

from build_areas import KM_PER_DEG, fetch, polygons, simplify, valid

LOCATIONS = "https://api.ipma.pt/public-data/forecast/locations.json"
OFFSHORE_KM = 4
COAST_KM = 5
LAYERS = (("caop_continente", "cont_municipios"), ("caop_ram", "ram_municipios"),
          ("caop_raa", "raa_cen_ori_municipios"), ("caop_raa", "raa_oci_municipios"))
MIN_SHARE = 0.05  # part of a municipality inside a warning area for the area to count
DATA = Path(__file__).resolve().parents[1] / "site" / "data"
# Spain is not in CAOP: on the mainland, only these boxes can be sea.
MAINLAND_SEA = shapely.union_all([shapely.box(-11, 36, -8.6, 41.87), shapely.box(-11, 36, -7.41, 37.15)])


def ipma_points():
    """Points of IPMA by municipality code; the entry of the seat ends in "00"."""
    with urllib.request.urlopen(LOCATIONS, timeout=60) as r:
        rows = json.load(r)
    out = {}
    for row in sorted(rows, key=lambda r: r["globalIdLocal"] % 100, reverse=True):
        code = f"{row['idDistrito']:02d}{row['idConcelho']:02d}"
        out.setdefault(code, []).append((row["local"], Point(float(row["longitude"]), float(row["latitude"]))))
    return out


def ring(line):
    """Coordinates to about 100 m, without repeated points."""
    points = [[round(x, 3), round(y, 3)] for x, y in line.coords]
    return [p for i, p in enumerate(points) if not i or p != points[i - 1]]


def towns(features, areas, points, sea_box):
    # Detail below about 50 m is not needed here and makes the distances slow.
    shapes = {f["properties"]["dtmn"]: polygons(shapely.make_valid(valid(f).simplify(0.0005))) for f in features}
    k = math.cos(math.radians(next(iter(shapes.values())).centroid.y))

    def scale(geom):
        """Shrink longitudes, so that distances are the same in both directions."""
        return shapely.transform(geom, lambda c: c * [k, 1])

    land = scale(unary_union(list(shapes.values())))
    box = scale(sea_box) if sea_box else shapely.box(*land.buffer(1).bounds)
    sea = box.difference(land.buffer(OFFSHORE_KM / KM_PER_DEG))
    out, missing = [], []
    for f in features:
        p = f["properties"]
        code, name, geom = p["dtmn"], p["municipio"], shapes[p["dtmn"]]
        known = points.get(code, [])
        at = next((q for n, q in known if n == name and geom.buffer(0.01).contains(q)),
                  next((q for _, q in reversed(known) if geom.contains(q)), None))
        if at is None:
            at = max(geom.geoms, key=lambda g: g.area).representative_point()
            missing.append(name)
        inside = sorted(((geom.intersection(a).area / geom.area, c) for c, a in areas.items()), reverse=True)
        row = {"code": code, "name": name, "group": p["distrito_ilha"],
               "areas": [c for share, c in inside if share >= MIN_SHARE][:1 if code < "31" else 3],
               "at": [round(at.y, 3), round(at.x, 3)]}
        if scale(geom).distance(sea) * KM_PER_DEG <= COAST_KM:
            q = nearest_points(sea, scale(at))[0]
            row["sea"] = [round(q.y, 3), round(q.x / k, 3)]
        out.append(row)
    print(f"{len(out)} municipalities, {sum('sea' in r for r in out)} coastal, no IPMA point: {missing}")
    return out


def main():
    areas = {f["properties"]["code"]: shapely.make_valid(shape(f["geometry"]))
             for f in json.loads((DATA / "areas.json").read_text("utf-8"))["features"]}
    points = ipma_points()
    with ThreadPoolExecutor() as pool:
        mainland, *islands = pool.map(fetch, *zip(*LAYERS))
    rows = towns(mainland, areas, points, MAINLAND_SEA)
    for features in islands:
        rows += towns(features, areas, points, None)
    if len(rows) != 308:
        raise SystemExit(f"expected 308 municipalities, got {len(rows)}")
    rows.sort(key=lambda r: r["code"])
    (DATA / "towns.json").write_text("[\n" + ",\n".join(
        json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n", "utf-8", newline="\n")
    outlines = simplify({f["properties"]["dtmn"]: valid(f) for f in mainland}, 0.012)
    features = [{"type": "Feature", "properties": {"code": c}, "geometry": {
        "type": "MultiPolygon", "coordinates": [[ring(r) for r in (p.exterior, *p.interiors)] for p in g.geoms]}}
        for c, g in outlines.items()]
    (DATA / "municipalities.json").write_text(json.dumps(
        {"type": "FeatureCollection", "features": features}, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    for name in ("towns.json", "municipalities.json"):
        print(name, f"{(DATA / name).stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
