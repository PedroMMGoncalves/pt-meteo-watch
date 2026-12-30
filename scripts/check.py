#!/usr/bin/env python3
"""Say which parts of the archive stopped receiving data. Run daily by .github/workflows/check.yml.

Usage:
    python scripts/check.py [--data DIR]

Prints one line for each problem and nothing when all is well. A failed step does not stop the
other steps of the archive, so without this check nobody would know.
Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from email.utils import parsedate_to_datetime
from pathlib import Path

from archive import read_csv

# Hours without a good reading, in the log of the runs
RUNS = {"warnings": 12, "stations": 18, "metar": 24, "occurrences": 24, "radar": 36, "fire": 72, "forecasts": 24, "municipal": 60, "ground": 24, "notices": 72,
        "notices_azores": 72, "notices_madeira": 72, "notices_santacruz": 72, "notices_funchal": 72, "notices_portosanto": 72}
FROZEN = 48              # hours since IPMA changed its file of warnings
# Tables made from the data: the last closed day is two days ago
TABLES = {"series/days.csv": 4, "comparison/days.csv": 5}
FILES = {"episodes/index.json": ("last_check", 12), "spain/latest.json": ("read_at", 24), "burnt/latest.json": ("read_at", 72),
         "fronts.json": ("published", 36)}


def when(text: str) -> dt.datetime:
    t = dt.datetime.fromisoformat(text)
    return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)


def newest(content: dict, key: str) -> str:
    return content[key] if key in content else max(c[key] for c in content["charts"])


def problems(data: Path, now: dt.datetime) -> list[str]:
    out, last, source = [], {}, ""
    age = lambda t: (now - t).total_seconds() / 3600
    for path in sorted((data / "runs").glob("*.csv"))[-2:]:
        for r in read_csv(path):
            if r["status"] != "error":
                last[r["dataset"]] = r["fetched_at"]
                if r["dataset"] == "warnings":
                    source = r["source_last_modified"]
    for name, most in RUNS.items():
        if name not in last:
            out.append(f"{name}: no good reading in the last two months")
        elif age(when(last[name])) > most:
            out.append(f"{name}: last good reading {last[name]}")
    if source and age(parsedate_to_datetime(source)) > FROZEN:
        out.append(f"warnings: IPMA has not changed its file since {source}")
    for name, days in TABLES.items():
        rows = read_csv(data / name)
        day = max((r["date"] for r in rows), default="")
        if not day or (now.date() - dt.date.fromisoformat(day)).days > days:
            out.append(f"{name}: last day {day or 'none'}")
    for name, (key, most) in FILES.items():
        try:
            at = newest(json.loads((data / name).read_text("utf-8")), key)
            if age(when(at)) > most:
                out.append(f"{name}: last reading {at}")
        except (OSError, ValueError, KeyError, TypeError) as e:
            out.append(f"{name}: cannot be read, {type(e).__name__}")
    return out


def main(argv=None, now=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    print("\n".join(f"- {p}" for p in problems(a.data, now or dt.datetime.now(dt.timezone.utc))), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
