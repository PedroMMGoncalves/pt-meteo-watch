#!/usr/bin/env python3
"""Keep IPMA's daily rain and temperature of each mainland municipality, published for 20 days only.

Usage:
    python scripts/municipal.py [--data DIR] [--force]    # twice a day

Writes DIR/municipal/YYYY-MM.csv, one row per day and municipality:
    rain, rain_max        mean and highest value inside the municipality, mm
    rate_max              highest rain rate inside the municipality, as published ("maxprate")
    tmin, tmean, tmax     mean over the municipality of the lowest, mean and highest temperature, degrees C

Design rules
- The two files have the last 20 days. The days they contain are written again with the values
  they have now, because IPMA can revise them. Days that left the files are never changed.

Methodological limits
- These are estimates: IPMA spreads the values of its stations by inverse distance. A storm
  between stations is not seen, and a high municipality has a mean of many altitudes.
- Values are kept as published, also the wrong ones. One broken rain gauge spreads to the municipalities
  around it: on 2026-12-17 Matosinhos has 251 mm with a rate of 816. A `rate_max` above 300 mm/h is not
  possible in practice and says that the rain of that row is doubtful.
- Mainland only: IPMA has no such file for the islands.
- IPMA does not say in the file which hours make a day.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import sys
import urllib.request
from pathlib import Path

from archive import BASE, ERRORS, USER_AGENT, SourceError, describe, log_run, read_csv, to_csv, write_atomic
from keep import due

INTERVAL = dt.timedelta(hours=11, minutes=30)
FILES = {
    "precipitation/prec": {"rain": "mean_tp", "rain_max": "max_tp", "rate_max": "max_maxprate"},
    "temperature/t2m": {"tmin": "mean_mint2m", "tmean": "mean_meant2m", "tmax": "mean_maxt2m"},
}
HEADER = ("date", "code", "rain", "rain_max", "rate_max", "tmin", "tmean", "tmax")
MUNICIPALITIES = 278


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=40) as r:
        return r.read()


def number(text: str) -> str:
    """The value as published, blank when it is missing. Text that is not a number stops the reading."""
    if text.strip().lower() in ("", "nan", "null"):
        return ""
    float(text)
    return text.strip()


def parse(content: bytes, columns: dict[str, str]) -> dict[tuple[str, str], dict[str, str]]:
    """{(day, code): {column: value}} of one file."""
    out: dict[tuple[str, str], dict[str, str]] = {}
    for r in csv.DictReader(io.StringIO(content.decode("utf-8-sig"))):
        key = dt.date.fromisoformat(r["time"][:10]).isoformat(), r["zid"].zfill(4)
        out[key] = {name: number(r[source]) for name, source in columns.items()}
    if len({code for _, code in out}) != MUNICIPALITIES:
        raise SourceError(f"municipal: {len({code for _, code in out})} municipalities")
    return out


def store(data: Path, new: dict[tuple[str, str], dict[str, str]]) -> int:
    """Write the months of these days; return how many days are new or changed."""
    changed = set()
    for month in sorted({day[:7] for day, _ in new}):
        path = data / "municipal" / f"{month}.csv"
        rows = {(r["date"], r["code"]): r for r in read_csv(path)}
        for key, values in new.items():
            if key[0][:7] != month or not any(values.values()):
                continue
            before = rows.get(key, {})
            after = {"date": key[0], "code": key[1], **{c: values.get(c) or before.get(c, "") for c in HEADER[2:]}}
            if after != before:
                rows[key] = after
                changed.add(key[0])
        if any(day[:7] == month for day in changed):
            write_atomic(path, to_csv(HEADER, [tuple(r[c] for c in HEADER) for _, r in sorted(rows.items())]))
    return len(changed)


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if not a.force and not due(a.data, "municipal", now, INTERVAL):
        print("municipal: not due")
        return 0
    new: dict[tuple[str, str], dict[str, str]] = {}
    problems = []
    for name, columns in FILES.items():
        try:
            for key, values in parse(get(f"{BASE}observation/climate/{name}-p1d-continental-obssup-idw-concelhos-20d.csv"), columns).items():
                new.setdefault(key, {}).update(values)
        except ERRORS as e:
            problems.append(describe(e))
    days = store(a.data, new)
    log_run(a.data, now, "municipal", ("partial" if new else "error") if problems else "ok", "", len(new), days, int(days > 0), "; ".join(problems)[:300])
    for p in problems:
        print(f"FAILED municipal: {p}", file=sys.stderr)
    print(f"municipal: {days} days new or changed")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
