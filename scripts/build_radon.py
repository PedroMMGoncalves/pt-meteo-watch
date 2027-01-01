#!/usr/bin/env python3
"""Radon susceptibility index of each parish, from the two official PDF files. Run by hand.

Usage:
    python scripts/build_radon.py MAINLAND.pdf MADEIRA.pdf

Writes site/data/radon.json: for each municipality, the names of its parishes with low, moderate and high index.
Sources: APA, Plano Nacional para o Radão (file of 18 February 2022); Regional Government of Madeira (4 November 2024).
Dependencies: PyMuPDF. It stops when a parish has no municipality or the number of parishes is not the official one.
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

import fitz

DATA = Path(__file__).resolve().parents[1] / "site" / "data"
CLASSES, HEADS = ("Baixo", "Moderado", "Elevado"), ("Distrito", "Concelho", "Freguesia", "Índice de", "Suscetibilidade", "Índice de Suscetibilidade")


def plain(text):
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFD", text.lower()).encode("ascii", "ignore").decode())


def name(lines):
    """A name broken in several lines; a hyphen at the end of a line belongs to the name."""
    return re.sub(r"(?<=\w)- (?=\w)", "-", re.sub(r"\s+", " ", " ".join(lines))).strip()


def rows(path, known, capitals):
    """[code, parish, class]. `known` has the text that comes before the parish: district and municipality."""
    cell = []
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
            yield known[plain("".join(cell[:k]))], name(cell[k:]), CLASSES.index(line)
            cell = []


def main(mainland, madeira):
    towns = json.loads((DATA / "towns.json").read_text("utf-8"))
    out = {}
    for path, known, capitals, parishes, municipalities in (
            (mainland, {plain(t["group"]) + plain(t["name"]): t["code"] for t in towns if t["code"] < "31"}, True, 2882, 278),
            (madeira, {plain(t["name"]): t["code"] for t in towns if "31" <= t["code"] < "40"}, False, 54, 11)):
        found = list(rows(path, known, capitals))
        codes = {r[0] for r in found}
        if len(set(found)) != parishes or len(found) != parishes or len(codes) != municipalities:
            raise SystemExit(f"{path}: {len(found)} parishes in {len(codes)} municipalities")
        for code, parish, level in found:
            out.setdefault(code, [[], [], []])[level].append(parish)
    (DATA / "radon.json").write_text(json.dumps(dict(sorted(out.items())), ensure_ascii=False, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    print({c: sum(len(t[i]) for t in out.values()) for i, c in enumerate(CLASSES)})


if __name__ == "__main__":
    main(*sys.argv[1:])
