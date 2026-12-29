#!/usr/bin/env python3
"""Build site/data/spain.json: outlines of the Spanish warning zones next to Portugal.

Usage: python scripts/build_spain.py FEED   (needs geopandas and shapely >= 2.1)

FEED is a saved copy of https://feeds.meteoalarm.org/api/v1/warnings/feeds-spain. It gives the
code that MeteoAlarm uses for each zone name; AEMET's file has other codes.

Source: zones of the Plan Meteoalerta, version 6, (c) AEMET, reused under its legal notice
(https://www.aemet.es/en/nota_legal), derived from BDLJE 2017 CC BY, Instituto Geografico
Nacional. Run again if AEMET changes the zones: scripts/spain.py reports unknown codes.

Method: land and coastal zones with any part within NEAR degrees of mainland Portugal.
Shared borders are simplified together. The difference to the original is up to about 1 km.
"""
import io
import json
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import geopandas
import shapely
from shapely.geometry import mapping, shape

URL = ("https://www.aemet.es/documentos/es/eltiempo/prediccion/avisos/plan_meteoalerta/"
       "AEMET-meteoalerta-delimitacion-zonas.zip")
NEAR = 0.25
DATA = Path(__file__).resolve().parents[1] / "site" / "data"


def codes(path):
    """MeteoAlarm code of each zone name."""
    feed = json.loads(Path(path).read_text("utf-8"))["warnings"]
    return {a["areaDesc"]: g["value"] for w in feed for i in w["alert"]["info"] for a in i["area"]
            for g in a["geocode"] if g["valueName"] == "EMMA_ID"}


def main():
    code = codes(sys.argv[1])
    areas = json.loads((DATA / "areas.json").read_text("utf-8"))["features"]
    islands = {"MCN", "MCS", "MRM", "MPS", "AOC", "ACE", "AOR"}
    mainland = shapely.union_all([shapely.make_valid(shape(f["geometry"])) for f in areas
                                  if f["properties"]["code"] not in islands])
    with urllib.request.urlopen(URL, timeout=120) as r:
        archive = zipfile.ZipFile(io.BytesIO(r.read()))
    features = []
    with tempfile.TemporaryDirectory() as folder:
        archive.extractall(folder)
        for path in sorted(Path(folder).rglob("*.shp")):
            zones = geopandas.read_file(path).to_crs(4326)
            zones = zones[zones.distance(mainland) < NEAR].sort_values("COD_Z")
            shapes = shapely.coverage_simplify([shapely.make_valid(g) for g in zones.geometry], 0.01)
            for name, g in zip(zones.NOM_Z, shapes):
                parts = [p for p in shapely.get_parts(g) if p.geom_type == "Polygon" and p.area > 0.0005]
                features.append({"type": "Feature", "properties": {"code": code[name], "name": name},
                                 "geometry": mapping(shapely.set_precision(shapely.multipolygons(parts), 0.001))})
    out = DATA / "spain.json"
    out.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False,
                              separators=(",", ":")) + "\n", "utf-8", newline="\n")
    print(f"{len(features)} zones, {out.stat().st_size / 1024:.0f} KB")
    print(*(f["properties"]["code"] + " " + f["properties"]["name"] for f in features), sep="\n")


if __name__ == "__main__":
    main()
