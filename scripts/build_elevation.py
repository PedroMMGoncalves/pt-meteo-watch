#!/usr/bin/env python3
"""Build site/data/elevation.json: altitude of each station and grids of altitude on land.

Runs by hand, when IPMA adds stations: python scripts/build_elevation.py   (needs Pillow)

Sources: stations, Copernicus DEM GLO-90 through Open-Meteo; grids, Terrain Tiles of Mapzen
(for Portugal, mostly EU-DEM and SRTM), averaged over each cell. A cell without land of
the warning areas is empty. Rows go from south to north: [first cell, altitudes...], in m.
"""
from __future__ import annotations

import io
import json
import math
import time
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

from archive import USER_AGENT, read_csv

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/data/elevation.json"
TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium"
GRIDS = {"c": (-9.56, 36.94, -6.16, 42.18, 0.02, 8), "m": (-17.30, 32.36, -16.24, 33.14, 0.01, 10),
         "a": (-31.32, 36.90, -24.96, 39.76, 0.01, 10)}  # west, south, east, north, step, zoom


def get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=30) as r:
        return r.read()


def stations() -> dict[str, int]:
    place = {r["idEstacao"]: (r["lat"], r["lon"]) for r in read_csv(ROOT / "data/stations/stations.csv")}
    ids, out = sorted(place), {}
    for k in range(0, len(ids), 100):
        some = ids[k:k + 100]
        lat, lon = (",".join(place[i][n] for i in some) for n in (0, 1))
        values = json.loads(get(f"https://api.open-meteo.com/v1/elevation?latitude={lat}&longitude={lon}"))["elevation"]
        out.update((i, round(v)) for i, v in zip(some, values, strict=True))
        time.sleep(1)
    return out


def grid(west, south, east, north, step, zoom, shapes) -> dict:
    n = 256 * 2 ** zoom
    px = lambda lon: (lon + 180) / 360 * n
    py = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    W, H = round((east - west) / step), round((north - south) / step)
    land = Image.new("1", (W * 4, H * 4))  # four times finer, so that narrow land is kept
    pen = ImageDraw.Draw(land)
    for ring in shapes:
        xy = [((x - west) / step * 4, (y - south) / step * 4) for x, y, *_ in ring]
        if any(0 <= x <= W * 4 and 0 <= y <= H * 4 for x, y in xy):
            pen.polygon(xy, fill=1)
    tiles, rows, land = {}, [], land.load()

    def tile(tx, ty):
        if (tx, ty) not in tiles:
            tiles[tx, ty] = Image.open(io.BytesIO(get(f"{TILES}/{zoom}/{tx}/{ty}.png"))).convert("RGB").load()
        return tiles[tx, ty]

    for j in range(H):
        row = []
        for i in range(W):
            if not any(land[i * 4 + a, j * 4 + b] for a in range(4) for b in range(4)):
                row.append(None)
                continue
            x0, x1 = px(west + i * step), px(west + (i + 1) * step)
            y0, y1 = py(south + (j + 1) * step), py(south + j * step)
            v = []
            for y in range(int(y0), int(y1) + 1):
                for x in range(int(x0), int(x1) + 1):
                    r, g, b = tile(x // 256, y // 256)[x % 256, y % 256]
                    v.append(max(0.0, r * 256 + g + b / 256 - 32768))
            row.append(round(sum(v) / len(v)))
        first = next((i for i, v in enumerate(row) if v is not None), None)
        while row and row[-1] is None:
            row.pop()
        rows.append([] if first is None else [first, *row[first:]])
    return {"west": round(west + step / 2, 4), "south": round(south + step / 2, 4), "step": step, "width": W, "rows": rows}


def main() -> None:
    shapes = [p[0] for f in json.loads((ROOT / "site/data/areas.json").read_text("utf-8"))["features"]
              for p in (f["geometry"]["coordinates"] if f["geometry"]["type"] == "MultiPolygon" else [f["geometry"]["coordinates"]])]
    out = {"source": "Copernicus DEM GLO-90 (Open-Meteo); Terrain Tiles (Mapzen)", "stations": stations(),
           "grids": {k: grid(*g, shapes) for k, g in GRIDS.items()}}
    OUT.write_text(json.dumps(out, separators=(",", ":")), "utf-8", newline="\n")
    print(OUT.stat().st_size, {k: (sum(len(r) - 1 for r in g["rows"] if r), max(max((v or 0 for v in r[1:]), default=0) for r in g["rows"])) for k, g in out["grids"].items()})


if __name__ == "__main__":
    main()
