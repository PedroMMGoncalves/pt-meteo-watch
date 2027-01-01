#!/usr/bin/env python3
"""Say which parts of the archive stopped, or have data that look wrong. Run daily by .github/workflows/check.yml.

Usage:
    python scripts/check.py [--data DIR] [--content]

Prints one line for each problem and nothing when all is well. A failed step does not stop the
other steps of the archive, so without this check nobody would know.

With --content it looks at the data instead of their dates:
    radars    a Portuguese radar that used to be in the European composite is missing in 6 h of it
    stations  fewer stations, or fewer values of one variable, in 6 h than in the days before
    images    a source of images of the page is too old in two readings
    rain      a radar shows less than two thirds of the rain of the gauges, twice in a row,
              each time with 10 or more hourly values of 0.5 mm or more
The last two use what scripts/content.py measured. Until TRIAL the result only goes to the log.
Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import io
import json
import statistics
import sys
from collections import Counter
from email.utils import parsedate_to_datetime
from pathlib import Path

from archive import read_csv

# Hours without a good reading, in the log of the runs
RUNS = {"warnings": 12, "stations": 18, "metar": 24, "occurrences": 24, "radar": 36, "fire": 72, "forecasts": 24, "municipal": 60, "ground": 24, "basins": 24, "notices": 72,
        "notices_azores": 72, "notices_madeira": 72, "notices_santacruz": 72, "notices_funchal": 72, "notices_portosanto": 72}
FROZEN = 48              # hours since IPMA changed its file of warnings
# Tables made from the data: the last closed day is two days ago
TABLES = {"series/days.csv": 4, "comparison/days.csv": 5}
FILES = {"episodes/index.json": ("last_check", 12), "spain/latest.json": ("read_at", 24), "burnt/latest.json": ("read_at", 72),
         "fronts.json": ("published", 36)}

TRIAL = dt.datetime(2027, 1, 7, tzinfo=dt.timezone.utc)
SPAN = 6                 # hours looked at together
USUAL = 24               # hours that a radar must have been there before
FEWER = 0.8              # of the usual number of values
BATCH, SHARE = 10, 2 / 3  # gauges with rain in each comparison, and part that the radar must show
WET = 0.5                # mm, as in scripts/content.py
VARIABLES = ("temperatura", "humidade", "intensidadeVento", "precAcumulada", "pressao", "radiacao")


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


def radars_missing(data: Path) -> list[str]:
    rows = [r for p in sorted((data / "radar").glob("*-hours.csv"))[-2:] for r in read_csv(p)]
    rows = sorted({r["time"]: r for r in rows}.values(), key=lambda r: r["time"])
    count = Counter(n for r in rows for n in r["pt_radars"].split())
    out = []
    for name in sorted(n for n, c in count.items() if c >= USUAL):
        last = max(r["time"] for r in rows if name in r["pt_radars"].split())
        if sum(r["time"] > last for r in rows) >= SPAN:
            out.append(f"radars: {name} is not in the European composite since {last}")
    return out


def stations_missing(data: Path) -> list[str]:
    count: dict[str, Counter] = {}
    closed = sorted((data / "stations").glob("[0-9]*/*.csv.gz"))[-7:]
    for path in [*closed, *sorted((data / "stations" / "open").glob("*.csv"))]:
        text = gzip.decompress(path.read_bytes()).decode("utf-8") if path.suffix == ".gz" else path.read_text("utf-8")
        for r in csv.DictReader(io.StringIO(text)):
            c = count.setdefault(r["time"], Counter())
            c["stations"] += 1
            c.update(k for k in VARIABLES if r[k] != "")
    hours = sorted(count)
    if len(hours) < 3 * SPAN:
        return []
    out = []
    for k in ("stations", *VARIABLES):
        usual, now = (statistics.median(count[t][k] for t in part) for part in (hours[:-SPAN], hours[-SPAN:]))
        if now < FEWER * usual:
            out.append(f"stations: {k} in {now:g} stations until {hours[-1]}, usually {usual:g}")
    return out


def batches(rows: list[tuple[str, int, int]]) -> list[tuple[str, int, int]]:
    """Join hours, from the newest back, until each group has enough gauges with rain."""
    out, found, wet, last = [], 0, 0, ""
    for time, n, of in sorted(rows, reverse=True):
        found, wet, last = found + n, wet + of, last or time
        if wet >= BATCH:
            out.append((last, found, wet))
            found, wet, last = 0, 0, ""
    return out


def composite(data: Path, first: str) -> list[tuple[str, int, int]]:
    """The same comparison as in scripts/content.py for the rain of the European composite."""
    files = sorted((data / "radar").glob("*.csv"))
    hours = {r["time"]: set(r["no_radar"].split()) for p in files if p.stem.endswith("-hours") for r in read_csv(p)}
    rain = {(r["time"], r["idEstacao"]) for p in files if not p.stem.endswith("-hours") for r in read_csv(p)}
    places = {r["idEstacao"] for r in read_csv(data / "stations" / "stations.csv") if float(r["lon"]) > -10 and float(r["lat"]) > 36.5}
    count: dict[str, list[int]] = {}
    for p in sorted((data / "stations" / "open").glob("*.csv")):
        for r in read_csv(p):
            t, sid = r["time"], r["idEstacao"]
            if t >= first and t in hours and sid in places - hours[t] and float(r["precAcumulada"] or 0) >= WET:
                c = count.setdefault(t, [0, 0])
                c[0] += (t, sid) in rain
                c[1] += 1
    return [(t, *c) for t, c in count.items()]


def content(data: Path, now: dt.datetime) -> list[str]:
    out = radars_missing(data) + stations_missing(data)
    rows = [r for p in sorted((data / "checks").glob("*.csv"))[-2:] for r in read_csv(p)]
    images = [r for r in rows if r["check"] == "images"][-2:]
    if not images or now - when(images[-1]["time"]) > dt.timedelta(hours=24):
        out.append(f"checks: last measured {images[-1]['time'] if images else 'never'}")
    elif len(images) == 2:
        before, last = (dict(x.split("=") for x in r["detail"].split()) for r in images)
        for name in last:
            if name in before:
                out.append(f"images: {name}, " + ("no answer" if last[name] == "none" else f"newest one {last[name]} min old"))
    first = f"{now - dt.timedelta(hours=48):%Y-%m-%dT%H:%M}"
    compared = {"European composite": composite(data, first)}
    for area, name in (("por", "mainland"), ("azo", "Azores"), ("pst", "Madeira")):
        compared[f"IPMA, {name}"] = [(r["time"], int(r["value"]), int(r["reference"])) for r in rows
                                     if r["check"] == f"radar_{area}" and r["value"] != "" and r["time"] >= first]
    for name, hours in compared.items():
        two = batches(hours)[:2]
        if len(two) == 2 and all(n < SHARE * wet for _, n, wet in two):
            out.append(f"rain: the radar ({name}) shows " + " and ".join(f"{n} of {wet}" for _, n, wet in two)
                       + f" values of rain of the gauges, until {two[0][0]}")
    return out


def main(argv=None, now=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--content", action="store_true", help="look at the data instead of their dates")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    text = "\n".join(f"- {p}" for p in (content if a.content else problems)(a.data, now))
    if a.content and now < TRIAL:
        print(f"On trial until {TRIAL:%Y-%m-%d}, nothing is sent:\n{text or 'no problem'}", file=sys.stderr)
        text = ""
    print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
