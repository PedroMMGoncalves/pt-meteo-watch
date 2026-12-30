#!/usr/bin/env python3
"""Calculate the climate normals of the long series and of the stations of SNIRH.

Usage: python scripts/build_climate.py OUT   (OUT has the files made by build_history.py and build_marks.py)

Writes OUT/normals.csv: id, period, measure, years, doubt, m1 to m12, year
    measure  rain (mm, total of the month), temp, tmin and tmax (°C, mean of the month)
    years    years with a value in the month that has fewest, of 30
    doubt    "loss" when the gauge measures, or may measure, less rain since 2001 (loss.csv),
             or when a gauge of SNIRH could not be compared

Method
- A normal is the mean of each month in 30 years. It needs 24 of them (80 %) in every month,
  which is the rule of the World Meteorological Organization (WMO-No. 1203) for the number of years.
- A month counts for rain only with every day, and for temperature with 5 days missing at most, as in site/js/compare.js.
  Months with doubts and estimated months are left out.
- The value of the year is the sum of the twelve months for rain and their mean for temperature.

Limits
- These are not the official normals of IPMA: site/data/normals.json has those, for 1991-2020.
- Nothing is corrected for changes of place or instrument.
- The mean temperature of SNIRH comes from the hours, and that of IPMA from the minimum and the maximum.
"""
from __future__ import annotations

import calendar
import re
import sys
from pathlib import Path

from archive import read_csv, to_csv

PERIODS = ((1961, 1990), (1971, 2000), (1981, 2010), (1991, 2020))
MEASURES = {"rain": ("days_rain", 0), "temp": ("days_temp", 5), "tmin": ("days_temp", 5), "tmax": ("days_temp", 5)}
ENOUGH = 24
HEADER = ("id", "period", "measure", "years", "doubt", *(f"m{i}" for i in range(1, 13)), "year")


def doubtful(row: dict, k: str) -> bool:
    """As doubtOf in site/js/history.js: names of variables, or only a number of days for rain."""
    if k in ("tmin", "tmax") and row["tmin"] and row["tmax"] and float(row["tmin"]) > float(row["tmax"]):
        return True
    doubt = row.get("doubt") or ""
    return k in doubt.split() if re.search("[a-z]", doubt) else k == "rain" and doubt != ""


def month_values(rows: list[dict], k: str) -> dict[int, dict[int, float]]:
    """{month: {year: value}} with the months that count."""
    count, missing = MEASURES[k]
    out: dict[int, dict[int, float]] = {m: {} for m in range(1, 13)}
    for r in rows:
        if len(r["period"]) != 7 or r[k] == "" or doubtful(r, k):
            continue
        year, month = int(r["period"][:4]), int(r["period"][5:])
        if int(r[count] or 0) >= calendar.monthrange(year, month)[1] - missing:
            out[month][year] = float(r[k])
    return out


def normals(id_: str, rows: list[dict], loss: str = "") -> list[tuple]:
    out = []
    for k in MEASURES:
        values = month_values(rows, k)
        for first, last in PERIODS:
            months = [[v for y, v in values[m].items() if first <= y <= last] for m in range(1, 13)]
            years = min(map(len, months))
            if years < ENOUGH:
                continue
            means = [sum(v) / len(v) for v in months]
            year = sum(means) if k == "rain" else sum(means) / 12
            doubt = "loss" if k == "rain" and last > 2001 and loss not in ("", "steady") else ""
            out.append((id_, f"{first}-{last}", k, years, doubt, *(f"{v:.1f}" for v in means), f"{year:.0f}" if k == "rain" else f"{year:.1f}"))
    return out


def state_of(id_: str, loss: dict[str, str]) -> str:
    """State of a gauge. One of SNIRH that could not be compared may have lost rain too."""
    return loss.get(id_, "unsure" if id_.startswith("snirh-") else "")


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    out = Path(sys.argv[1])
    loss = {r["id"]: r["state"] for r in read_csv(out / "loss.csv")}
    rows = [n for p in sorted((out / "months").glob("*.csv")) for n in normals(p.stem, read_csv(p), state_of(p.stem, loss))]
    if not rows:
        raise SystemExit("no normals")
    (out / "normals.csv").write_bytes(to_csv(HEADER, rows))
    print(len(rows), "normals of", len({r[0] for r in rows}), "stations")
    return 0


if __name__ == "__main__":
    sys.exit(main())
