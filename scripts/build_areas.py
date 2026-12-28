#!/usr/bin/env python3
"""Build site/data/areas.json: outlines of IPMA's 25 warning areas from CAOP 2025.

Usage: python scripts/build_areas.py   (needs shapely >= 2.1; run only to update CAOP)

Source: Direção-Geral do Território, CAOP 2025, https://geo2.dgterritorio.gov.pt

Method
- Mainland: one district per area. Azores: islands dissolved by group.
- Madeira: IPMA does not publish the limits of its three areas. Here the interior
  more than INLAND_KM from the coast stands for the mountains; the rest is split
  into the northern municipalities and the others. These are marked approximate.
- Shared borders are simplified together, so no gaps appear between areas.
"""
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

import shapely
from shapely.affinity import scale
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

WFS = "https://geo2.dgterritorio.gov.pt/geoserver/{}/wfs?"
DISTRICTS = dict(zip((f"{i:02d}" for i in range(1, 19)),
                     "AVR BJA BRG BGC CBO CBR EVR FAR GDA LRA LSB PTG PTO STM STB VCT VRL VIS".split()))
NORTH = {"3106", "3109", "3110"}  # Porto Moniz, Santana, São Vicente
INLAND_KM = 4.5
MIN_PART_KM2 = 0.3
KM_PER_DEG = 111.2


def fetch(workspace, layer):
    """Return the features of a CAOP layer in longitude and latitude."""
    query = urllib.parse.urlencode({
        "service": "WFS", "version": "2.0.0", "request": "GetFeature",
        "typeNames": f"{workspace}:{layer}", "outputFormat": "application/json",
        "srsName": "EPSG:4326"})
    with urllib.request.urlopen(WFS.format(workspace) + query, timeout=300) as r:
        return json.load(r)["features"]


def polygons(geom):
    """Keep only the polygons: repairs and overlays can also return lines and points."""
    parts = shapely.get_parts(shapely.get_parts(geom))
    return shapely.MultiPolygon([p for p in parts if p.geom_type == "Polygon"])


def valid(feature):
    return polygons(shapely.make_valid(shape(feature["geometry"])))


def dissolve(features):
    return polygons(unary_union([valid(f) for f in features]))


def drop_small(geom):
    """Remove islets that are invisible at the scale of the map."""
    parts = polygons(geom).geoms
    k = KM_PER_DEG ** 2 * math.cos(math.radians(geom.centroid.y))
    return shapely.MultiPolygon([p for p in parts if p.area * k >= MIN_PART_KM2])


def simplify(areas, tolerance):
    codes = list(areas)
    out = shapely.coverage_simplify([polygons(areas[c]) for c in codes], tolerance)
    return {c: drop_small(g) for c, g in zip(codes, out)}


def madeira(features):
    """Split the main island into north coast, south coast and mountains."""
    by_code = {f["properties"]["dtmn"]: f for f in features}
    main = [f for c, f in by_code.items() if c != "3201"]
    k = math.cos(math.radians(32.75))
    island = scale(dissolve(main), xfact=k, yfact=1, origin=(0, 0))
    largest = max(island.geoms, key=lambda p: p.area) if island.geom_type != "Polygon" else island
    inland = scale(largest.buffer(-INLAND_KM / KM_PER_DEG), xfact=1 / k, yfact=1, origin=(0, 0))
    box = shapely.box(-18, 32, -16, 33.5)  # leaves out the Selvagens
    north = dissolve(f for c, f in by_code.items() if c in NORTH)
    south = dissolve(f for c, f in by_code.items() if c not in NORTH | {"3201"})
    return {"MCN": north.difference(inland), "MCS": south.difference(inland).intersection(box),
            "MRM": inland.intersection(north.union(south)), "MPS": dissolve([by_code["3201"]])}


def main():
    mainland = {DISTRICTS[f["properties"]["dt"]]: valid(f)
                for f in fetch("caop_continente", "cont_distritos")}
    west = fetch("caop_raa", "raa_oci_municipios")
    rest = fetch("caop_raa", "raa_cen_ori_municipios")
    east = [f for f in rest if f["properties"]["dtmn"][:2] in ("41", "42")]
    central = [f for f in rest if f not in east]
    areas = {**simplify(mainland, 0.004),
             **simplify(madeira(fetch("caop_ram", "ram_municipios")), 0.0015),
             **simplify({"AOC": dissolve(west), "ACE": dissolve(central), "AOR": dissolve(east)}, 0.0015)}
    if len(areas) != 25:
        raise SystemExit(f"expected 25 areas, got {len(areas)}")
    features = [{"type": "Feature", "properties": {"code": c},
                 "geometry": mapping(shapely.set_precision(g, 0.0001))} for c, g in areas.items()]
    out = Path(__file__).resolve().parents[1] / "site" / "data" / "areas.json"
    out.write_text(json.dumps({"type": "FeatureCollection", "features": features},
                              separators=(",", ":")) + "\n", "utf-8", newline="\n")
    print(f"{len(areas)} areas, {out.stat().st_size / 1024:.0f} KB")
    for c, g in areas.items():
        print(c, len(g.geoms), shapely.get_num_coordinates(g), [round(v, 2) for v in g.bounds])


if __name__ == "__main__":
    main()
