#!/usr/bin/env python3
"""Rain of the last 7 and 30 days at each station, with the number of hours measured.

Reads data/stations with the code of series.py and writes data/series/rain.csv, one small
file for the map. It is derived: it can be deleted and built again.

Usage:
    python scripts/rain.py [--data DIR]

Method and limits
- Both periods end at the newest hour in the archive, the same for all stations.
- The total is the sum of the measured hours. Missing hours are never filled, so with fewer
  than 168 or 720 hours it is a lower limit: it can rain while a station is silent.
- Values outside the plausible limits of series.py count as missing.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from pathlib import Path

from series import Raw, save, shift

PERIODS = {7: 168, 30: 720}
HEADER = ("idEstacao", "end", "since", "rain_7d", "hours_7d", "rain_30d", "hours_30d")


def time_of(hour: int) -> str:
    return f"{dt.datetime(1970, 1, 1) + dt.timedelta(hours=hour):%Y-%m-%dT%H:%M}"


def totals(raw: Raw) -> list[tuple]:
    """One row per station with rain values. `since` is its first measured hour of the 30 days."""
    days = sorted({*raw.closed(), *raw.open()})
    if not days:
        return []
    raw.load(shift(days[-1], -31), days[-1])
    rain = {sid: hours for sid, hours in raw.values["rain"].items() if hours}
    if not rain:
        return []
    end, rows = max(max(hours) for hours in rain.values()), []
    for sid, hours in sorted(rain.items()):
        inside = {n: [h for h in hours if end - length < h <= end] for n, length in PERIODS.items()}
        if not inside[30]:
            continue
        rows.append((sid, time_of(end), time_of(min(inside[30])),
                     *(x for n in PERIODS for x in (round(sum(hours[h] for h in inside[n]), 1) if inside[n] else "", len(inside[n])))))
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    rows = totals(Raw(a.data))
    if not rows:
        print("FAILED rain: no rain values in the archive", file=sys.stderr)
        return 1
    save(a.data / "series" / "rain.csv", HEADER, rows)
    print(f"ok rain: {len(rows)} stations, to {rows[0][1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
