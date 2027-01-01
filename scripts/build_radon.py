#!/usr/bin/env python3
"""Radon susceptibility index of each parish with its outline, for one layer of the map. Run by hand.

Usage:
    python scripts/build_radon.py MAINLAND.pdf MADEIRA.pdf CAOP_MAINLAND.gpkg CAOP_MADEIRA.gpkg

Writes site/data/radon.json: [municipality code, parish, class (0 low, 1 moderate, 2 high), rings]. A ring is a list of
numbers: longitude and latitude of the first point in units of 0.0001 degrees, and then the change to each next point.
Holes are rings too, drawn with the even-odd rule.

Sources: APA, Plano Nacional para o Radão (file of 18 February 2022); Regional Government of Madeira (4 November 2024);
CAOP 2023 (mainland) and 2024 (Madeira) of DGT. CAOP 2025 has new parishes that the index does not have.
Dependencies: PyMuPDF, pyproj, shapely >= 2.1. It stops when a parish of the index has no outline, or the reverse.
"""
import json
import re
import sqlite3
import sys
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

import fitz
import pyproj
import shapely

DATA = Path(__file__).resolve().parents[1] / "site" / "data"
CLASSES, HEADS = ("Baixo", "Moderado", "Elevado"), ("Distrito", "Concelho", "Freguesia", "Índice de", "Suscetibilidade", "Índice de Suscetibilidade")
DETAIL = 150  # m


def plain(text):
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFD", text.lower()).encode("ascii", "ignore").decode())


def name(lines):
    """A name broken in several lines; a hyphen at the end of a line belongs to the name."""
    return re.sub(r"(?<=\w)- (?=\w)", "-", re.sub(r"\s+", " ", " ".join(lines))).strip()


def index(path, known, capitals):
    """{(municipality code, parish): class}. `known` has the text before the parish: district and municipality."""
    cell, out = [], {}
    for page in fitz.open(path):
        for line in filter(None, (x.strip() for x in page.get_text().split("\n"))):
            if line in HEADS or line.startswith(("Plano Nacional para o Rad", "Índice de Suscetibilidade ao Rad")):
                continue
            if line not in CLASSES:
                cell.append(line)
                continue
            hits = [k for k in range(1, len(cell)) if plain("".join(cell[:k])) in known and (not capitals or "".join(cell[:k]).isupper())]
            if not hits:
                raise SystemExit(f"page {page.number + 1}: no municipality for {cell}")
            k = hits[-1] if capitals else hits[0]
            key = known[plain("".join(cell[:k]))], name(cell[k:])
            if key in out:
                raise SystemExit(f"twice: {key}")
            out[key] = CLASSES.index(line)
            cell = []
    return out


def outlines(path, table, code, parish):
    """{(municipality code, parish): outline in metres}, simplified without gaps between neighbours."""
    rows = sqlite3.connect(path).execute(f'select "{code}", "{parish}", geom from "{table}"').fetchall()
    size = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}  # of the envelope in the header of a GeoPackage geometry
    shapes = [shapely.make_valid(shapely.from_wkb(g[8 + size[g[3] >> 1 & 7]:])) for _, _, g in rows]
    # CAOP writes "Funchal (Sé)"
    return {(c[:4], re.sub(r"^Funchal \((.+)\)$", r"\1", n)): g for (c, n, _), g in zip(rows, shapely.coverage_simplify(shapes, DETAIL))}


def rings(geom, to_degrees):
    out = []
    for p in shapely.get_parts(shapely.make_valid(geom)):
        if p.geom_type != "Polygon" or (p.area < 4e4 and geom.area > 1e6):  # islets below 4 ha
            continue
        for r in (p.exterior, *p.interiors):
            points = [(round(x * 1e4), round(y * 1e4)) for x, y in zip(*to_degrees(*r.coords.xy))]
            points = [q for i, q in enumerate(points) if not i or q != points[i - 1]]
            if len(points) > 3:
                out.append([v for i, q in enumerate(points[:-1]) for v in ((q[0] - points[i - 1][0], q[1] - points[i - 1][1]) if i else q)])
    return out


def main(mainland, madeira, caop, caop_madeira):
    towns = json.loads((DATA / "towns.json").read_text("utf-8"))
    out = []
    for path, known, capitals, source, crs in (
            (mainland, {plain(t["group"]) + plain(t["name"]): t["code"] for t in towns if t["code"] < "31"}, True, (caop, "Cont_Freg_CAOP2023", "DICOFRE", "Freguesia"), 3763),
            (madeira, {plain(t["name"]): t["code"] for t in towns if "31" <= t["code"] < "40"}, False, (caop_madeira, "ram_freguesias", "dtmnfr", "freguesia"), 5016)):
        levels, shapes = index(path, known, capitals), outlines(*source)
        by_name = {(c, plain(n)): g for (c, n), g in shapes.items()}
        keys = {(c, plain(n)): (c, n) for c, n in levels}
        # Another spelling: accepted only when it is the one parish left on both sides in its municipality
        left, free = keys.keys() - by_name.keys(), by_name.keys() - keys.keys()
        for k in sorted(left):
            others = [q for q in free if q[0] == k[0]]
            if sum(q[0] == k[0] for q in left) == len(others) == 1 and SequenceMatcher(None, k[1], others[0][1]).ratio() > 0.6:
                print("same parish:", keys[k], others[0][1])
                by_name[k] = by_name.pop(others[0])
        if len(by_name) != len(shapes) or len(keys) != len(levels) or by_name.keys() != keys.keys():
            raise SystemExit(f"{path}: only in the index {sorted(keys.keys() - by_name.keys())}; only in the outlines {sorted(by_name.keys() - keys.keys())}; {len(shapes)} outlines, {len(levels)} in the index")
        to_degrees = pyproj.Transformer.from_crs(crs, 4326, always_xy=True).transform
        out += [[*keys[k], levels[keys[k]], rings(g, to_degrees)] for k, g in by_name.items()]
    out.sort(key=lambda r: (r[0], r[1]))
    if not all(r[3] for r in out):
        raise SystemExit("parish without outline")
    (DATA / "radon.json").write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in out) + "\n]\n", "utf-8", newline="\n")
    print(len(out), Counter(CLASSES[r[2]] for r in out), f"{(DATA / 'radon.json').stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main(*sys.argv[1:])
