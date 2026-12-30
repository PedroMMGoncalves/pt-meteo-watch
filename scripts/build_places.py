#!/usr/bin/env python3
"""Build site/data/places.json: the municipality of every station, for the search.

Usage: python scripts/build_places.py   (needs shapely >= 2.1; reads the branch "history" from GitHub)

Run by hand, when there are new stations. A station that is not in the file is still found by
its name. The limits are those of CAOP 2025, with all their detail. A station outside every
municipality, such as one on a pier, gets the closest one up to FAR_KM.
"""
import csv
import io
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import shapely
from shapely.geometry import Point

from archive import read_csv
from build_areas import KM_PER_DEG, fetch, valid
from build_towns import LAYERS

ROOT = Path(__file__).resolve().parents[1]
HISTORY = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/history/stations.csv"
FAR_KM = 3


def stations() -> dict[str, tuple[float, float]]:
    out = {r["idEstacao"]: (float(r["lon"]), float(r["lat"])) for r in read_csv(ROOT / "data/stations/stations.csv")}
    with urllib.request.urlopen(HISTORY, timeout=60) as r:
        out |= {r["id"]: (float(r["lon"]), float(r["lat"])) for r in csv.DictReader(io.StringIO(r.read().decode("utf-8"))) if r["lat"]}
    code = (ROOT / "site/js/metar.js").read_text("utf-8")
    out |= {i: (float(lon), float(lat)) for i, lat, lon in re.findall(r'(LP[A-Z]{2}): \["[^"]+", ([\d.-]+), ([\d.-]+)', code)}
    return out


def main() -> None:
    with ThreadPoolExecutor() as pool:
        features = [f for layer in pool.map(fetch, *zip(*LAYERS)) for f in layer]
    codes, shapes = [f["properties"]["dtmn"] for f in features], [shapely.make_valid(valid(f)) for f in features]
    tree, places, out = shapely.STRtree(shapes), stations(), {}
    for sid, at in places.items():
        if sid == "ipma-PT100":  # the mean of the mainland
            continue
        point = Point(at)
        inside = tree.query(point, predicate="intersects")
        k = inside[0] if len(inside) else tree.nearest(point)
        if shapes[k].distance(point) * KM_PER_DEG <= FAR_KM:
            out[sid] = codes[k]
        else:
            print("no municipality:", sid, at)
    text = ",\n".join(f'"{k}":"{v}"' for k, v in sorted(out.items()))
    (ROOT / "site/data/places.json").write_text(f"{{\n{text}\n}}\n", "utf-8", newline="\n")
    print(len(out), "of", len(places), "stations")


if __name__ == "__main__":
    main()
