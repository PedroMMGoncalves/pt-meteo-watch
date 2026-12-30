#!/usr/bin/env python3
"""Residents of each municipality, from Statistics Portugal (INE). Run once a year by population.yml.

Usage:
    python scripts/population.py [--data DIR]

Writes DIR/population.csv: code, name, year, residents.
Source: INE, resident population by place of residence, indicator 0012918, estimates on 31 December.
Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.client
import json
import sys
import time
import urllib.request
from pathlib import Path

from archive import USER_AGENT, to_csv, write_atomic

URL = "https://www.ine.pt/ine/json_indicador/pindica.jsp?op=2&varcd=0012918&Dim1=S7A{}&Dim3=T&Dim4=T&lang=PT"
TOWNS = Path(__file__).resolve().parents[1] / "site" / "data" / "towns.json"
HEADER = ("code", "name", "year", "residents")


def fetch(url: str) -> bytes:
    for wait in (0, 20, 60):
        time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=60) as r:
                try:
                    return r.read()
                except http.client.IncompleteRead as e:  # the server closes without saying so
                    return e.partial
        except OSError as e:
            problem = e
    raise problem


def parse(content: bytes, year: int, towns: dict[str, str]) -> list[tuple]:
    """One row for each of the 308 municipalities, or an error. The code of INE ends with ours."""
    data = json.loads(content)[0]["Dados"][str(year)]
    rows = [(r["geocod"][-4:], towns[r["geocod"][-4:]], year, int(float(r["valor"]))) for r in data
            if len(r["geocod"]) == 7 and towns.get(r["geocod"][-4:]) is not None]
    if {r[0] for r in rows} != set(towns) or len(rows) != len(towns):
        raise ValueError(f"population: {len(rows)} of {len(towns)} municipalities")
    if not 9e6 < sum(r[3] for r in rows) < 13e6:
        raise ValueError("population: total out of range")
    return sorted(rows)


def main(argv=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    towns = {t["code"]: t["name"] for t in json.loads(TOWNS.read_text("utf-8"))}
    last = dt.date.today().year - 1
    for year in (last, last - 1):
        try:
            rows = parse(get(URL.format(year)), year, towns)
        except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
            print(f"FAILED population {year}: {type(e).__name__}: {e}", file=sys.stderr)
            continue
        write_atomic(a.data / "population.csv", to_csv(HEADER, rows))
        print(f"population: {len(rows)} municipalities, {sum(r[3] for r in rows)} residents, {year}")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
