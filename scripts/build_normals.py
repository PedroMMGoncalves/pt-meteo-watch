#!/usr/bin/env python3
"""Build site/data/normals.json: IPMA climate normals 1991-2020 of 24 stations.

IPMA has no file with the normals, but its page draws them from a list inside the HTML.
The terms of the site allow free, non-profit use with the source named. The normals are
fixed, so this script runs by hand and only when IPMA publishes new ones.

Usage: python scripts/build_normals.py [saved page.html]

Kept: monthly means of temperature (mean, minimum, maximum, °C) and rain (mm).
IPMA's mean temperature is the middle of the mean minimum and the mean maximum, not a mean
of 24 hours. The page has no normals of wind. Other stations have only PDF files, which are not read.
"""
from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

from archive import read_csv

URL = "https://www.ipma.pt/pt/oclima/normais.clima/1991-2020/"
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/data/normals.json"
MONTHS = ("JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ")
CODES = {"temp": "MTT", "tmin": "MTN", "tmax": "MTX", "rain": "MRR"}


def parse(html: str, known: set[str]) -> dict:
    """Find the list of stations in the page and keep the monthly values."""
    m = re.search(r"allstations = \[ *\n(.*?)\n\s*\]", html, re.S)
    if not m:
        raise SystemExit("the page no longer has the list of stations")
    out = {}
    for s in json.loads("[" + m.group(1).strip().rstrip(",") + "]"):
        row = {k: [float(s[c + month]) for month in MONTHS] for k, c in CODES.items()}
        for i in range(12):  # refuse shifted or wrong columns
            assert abs(row["temp"][i] - (row["tmin"][i] + row["tmax"][i]) / 2) < 0.2 and 0 <= row["rain"][i] < 1000, s["NOME"]
        assert abs(sum(row["rain"]) - float(s["MRRANO"])) < 1, s["NOME"]
        # Two stations have another prefix in the observations, with the same last 3 digits
        ids = [i for i in known if i == s["NUM_AUT"]] or [i for i in known if len(i) == 7 and i[-3:] == s["NUM"]]
        assert len(ids) == 1, s["NOME"]
        out[ids[0]] = {"name": s["NOME"], **row}
    return out


def main() -> None:
    if len(sys.argv) > 1:
        html = Path(sys.argv[1]).read_text("utf-8")
    else:
        with urllib.request.urlopen(URL, timeout=60) as r:
            html = r.read().decode("utf-8")
    stations = parse(html, {r["idEstacao"] for r in read_csv(ROOT / "data/stations/stations.csv")})
    lines = ",\n".join(f'"{k}":{json.dumps(v, ensure_ascii=False, separators=(",", ":"))}' for k, v in sorted(stations.items()))
    OUT.write_text(f'{{"period":"1991-2020","source":"{URL}","stations":{{\n{lines}\n}}}}\n', "utf-8", newline="\n")
    print(len(stations), "stations")


if __name__ == "__main__":
    main()
