#!/usr/bin/env python3
"""Keep IPMA's forecasts, which are replaced several times a day, to compare them with what happened.

Usage:
    python scripts/forecasts.py [--data DIR] [--force]    # every 3 h

Writes
    DIR/forecasts/cities-YYYY-MM.csv   forecast for the cities, today and the next two days
    DIR/forecasts/sea-YYYY-MM.csv      forecast for points of the coast, the same days

Design rules
- A row is added only when the forecast for that place and day changes. The forecast in force at
  some time is the last row with `published` before it. The month is the one of publication.
- `published` is the time of the file at IPMA. `date` is the day of the forecast.
- Values as published. Codes of weather, wind and rain: api.ipma.pt, "Weather type" and "Wind speed" lists.

Methodological limits
- A forecast that was replaced between two readings is not seen. DIR/runs has every reading.
- The day in course is also a forecast: part of it may have been published after the fact.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from email.utils import parsedate_to_datetime
from pathlib import Path

from archive import BASE, ERRORS, SourceError, append_csv, describe, fetch, iso, log_run, read_csv
from keep import due

INTERVAL = dt.timedelta(hours=2, minutes=45)
KEYS = ("published", "date", "id")
# File name at IPMA, columns kept and the fewest places of a complete file
SETS = {
    "cities": ("forecast/meteorology/cities/daily/hp-daily-forecast-day{}.json",
               ("tMin", "tMax", "precipitaProb", "classPrecInt", "classWindSpeed", "predWindDir", "idWeatherType"), 25),
    "sea": ("forecast/oceanography/daily/hp-daily-sea-forecast-day{}.json",
            ("waveHighMin", "waveHighMax", "totalSeaMin", "totalSeaMax", "wavePeriodMin", "wavePeriodMax", "predWaveDir", "sstMin", "sstMax"), 8),
}


def read(name: str, payload: object, modified: str) -> list[tuple]:
    """Rows of one file. An unknown content is an error, never an empty forecast."""
    _, columns, fewest = SETS[name]
    day = dt.date.fromisoformat(payload["forecastDate"][:10]).isoformat()
    published = iso(parsedate_to_datetime(modified))
    rows = [(published, day, str(p["globalIdLocal"]), *("" if p.get(c) is None else str(p[c]) for c in columns)) for p in payload["data"]]
    if len(rows) < fewest or not any(c in payload["data"][0] for c in columns):
        raise SourceError(f"forecast: {name} has {len(rows)} places")
    return rows


def store(data: Path, name: str, rows: list[tuple]) -> int:
    """Add the rows that differ from the last forecast for the same place and day."""
    folder, header = data / "forecasts", (*KEYS, *SETS[name][1])
    last = {(r["date"], r["id"]): tuple(r[c] for c in header[3:])
            for path in sorted(folder.glob(f"{name}-*.csv"))[-2:] for r in read_csv(path)}
    months: dict[str, list[tuple]] = {}
    for r in rows:
        if last.get(r[1:3]) != r[3:]:
            last[r[1:3]] = r[3:]
            months.setdefault(r[0][:7], []).append(r)
    for month, new in months.items():
        append_csv(folder / f"{name}-{month}.csv", header, new)
    return sum(map(len, months.values()))


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if not a.force and not due(a.data, "forecasts", now, INTERVAL):
        print("forecasts: not due")
        return 0
    n = added = 0
    problems, modified = [], ""
    for name, (url, *_) in SETS.items():
        rows = []
        for day in range(3):
            try:
                payload, modified = get(BASE + url.format(day))
                rows += read(name, payload, modified)
            except ERRORS as e:
                problems.append(describe(e))
        n += len(rows)
        added += store(a.data, name, rows)
    log_run(a.data, now, "forecasts", ("partial" if n else "error") if problems else "ok", modified, n, added, int(added > 0), "; ".join(problems)[:300])
    for p in problems:
        print(f"FAILED forecasts: {p}", file=sys.stderr)
    print(f"forecasts: {added} of {n} are new")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
