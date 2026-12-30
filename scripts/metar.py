#!/usr/bin/env python3
"""Archive the weather reports of Portuguese aerodromes (METAR and SPECI), for their gusts.

The stations of IPMA publish only the hourly mean wind. Aerodromes report gusts.

Usage:
    python scripts/metar.py [--data DIR]                         # reports since the last run
    python scripts/metar.py [--data DIR] --past LPPT 2025-03-19T22:00 2025-03-20T06:00
    python scripts/metar.py [--data DIR] --past all 2018-10-13T00:00 2018-10-15T01:00

Source: Aviation Weather Center (NOAA), which keeps 30 days. With --past, one request to the
Iowa Environmental Mesonet, for one aerodrome or for all. It refuses frequent requests: do not loop.

Design rules
- The raw report is kept, and the wind read from it is beside it, in knots as reported.
- One file per UTC day, data/metar/YYYY/YYYY-MM-DD.csv. Rows are only added, and a report that
  is already there is not repeated. A correction is a different report: the last row wins.

- data/metar/days.csv has one row per aerodrome and UTC day, made again from the reports of the
  days that changed: highest mean wind, highest gust and its time, and the number of reports.
- data/metar/past.json lists the days from before the archive that were added with --past, so that
  the page knows which files exist.

Methodological limits
- A gust is reported only when it exceeds the mean wind by a margin (10 kt in the ICAO rules).
  A blank gust means "not reported", never zero.
- The report describes the 10 min before it. Gusts between reports can be missing.
- An aerodrome does not represent its district.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import http.client
import io
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from archive import append_csv, log_run, read_csv, to_csv, write_atomic

# All Portuguese aerodromes that answered on 2026-12-29. Names and positions: site/js/metar.js
STATIONS = ("LPAR", "LPAZ", "LPBJ", "LPCR", "LPCS", "LPFL", "LPFR", "LPGR", "LPHR", "LPLA", "LPMA",
            "LPMR", "LPMT", "LPOV", "LPPD", "LPPI", "LPPR", "LPPS", "LPPT", "LPSJ", "LPST")
HEADER = ("time", "station", "type", "wind_dir", "wind_kt", "gust_kt", "raw", "source")
DAYS = ("date", "station", "wind_kt", "gust_kt", "gust_time", "reports")
AWC = "https://aviationweather.gov/api/data/metar"
IEM = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
USER_AGENT = "weather-observations-archive/1.0"
TIMEOUT = 15             # seconds for each request
PATIENCE = 35            # seconds after which no new request starts: the workflow step has 1 min
FIRST, LONGEST = 24, 96  # hours asked for in the first run, and at most after a pause
FIRST_DAY = "2026-12-28"  # the archive has every day from here on
ROWS_MAX = 400           # an answer of the source stops here without saying so
ROWS_ASKED = 300

WIND = re.compile(r"(?:^|\s)(\d{3}|VRB|///)P?(\d{2,3}|//)(?:GP?(\d{2,3}))?KT(?=\s|$)")
REPORT = re.compile(r"^(?:(METAR|SPECI)\s+)?(?:COR\s+)?([A-Z]{4})\s+(\d{2})(\d{2})(\d{2})Z\s")


def wind(raw: str) -> tuple:
    """(direction, mean, gust) in degrees and knots, blank where the report has none.

    What follows a trend or the remarks is a forecast or a detail, not the observation.
    """
    m = WIND.search(re.split(r"\s(?:RMK|TEMPO|BECMG)\b", raw)[0])
    if not m:
        return "", "", ""
    number = lambda v: int(v) if v and v.isdigit() else ""
    return ("VRB" if m[1] == "VRB" else number(m[1])), number(m[2]), number(m[3])


def row(raw: str, near: dt.datetime, source: str) -> tuple:
    """Row of one report. The day of the month comes from the report, the rest from `near`."""
    raw = " ".join(raw.split()).rstrip("=")
    m = REPORT.match(raw)
    if not m:
        raise ValueError(f"unknown report: {raw[:60]!r}")
    kind, station, day, hour, minute = m.groups()
    for shift in (0, -1, 1):
        date = near.date() + dt.timedelta(days=shift)
        if date.day == int(day):
            at = dt.datetime.combine(date, dt.time(int(hour), int(minute)))
            return (f"{at:%Y-%m-%dT%H:%M}", station, kind or "", *wind(raw), raw, source)
    raise ValueError(f"time of the report far from {near:%Y-%m-%d}: {raw[:60]!r}")


def same(raw: str) -> str:
    """The report without its prefix, which the second source leaves out."""
    return re.sub(r"^(?:(?:METAR|SPECI|COR)\s+)+", "", raw)


def store(data: Path, rows: list[tuple]) -> int:
    """Add the reports that are not in the archive yet; return how many."""
    by_day: dict[str, list[tuple]] = {}
    for r in rows:
        by_day.setdefault(r[0][:10], []).append(r)
    added = 0
    for day, list_ in sorted(by_day.items()):
        path = data / "metar" / day[:4] / f"{day}.csv"
        known = {(r["time"], same(r["raw"])) for r in read_csv(path)}
        new = []
        for r in sorted(list_, key=lambda r: r[:2]):
            if (key := (r[0], same(r[6]))) not in known:
                known.add(key)
                new.append(r)
        if new:
            append_csv(path, HEADER, new)
        added += len(new)
    return added


def summarise(data: Path) -> None:
    """Bring data/metar/days.csv up to date with the reports of each day."""
    path = data / "metar" / "days.csv"
    rows = {(r["date"], r["station"]): tuple(r[k] for k in DAYS) for r in read_csv(path)}
    counted = {}
    latest = sorted({day for day, _ in rows})[-3:]
    for (day, _), r in rows.items():
        counted[day] = counted.get(day, 0) + int(r[5])
    for file in sorted((data / "metar").glob("[0-9]*/*.csv")):
        day, reports = file.stem, {}
        for r in read_csv(file):
            reports[r["station"], r["time"]] = r  # the last row for a time is a correction
        if len(reports) == counted.get(day) and day not in latest:  # a late correction does not change the number
            continue
        by_station: dict[str, list[dict]] = {}
        for (station, _), r in sorted(reports.items()):
            by_station.setdefault(station, []).append(r)
        for station, list_ in by_station.items():
            winds = [int(r["wind_kt"]) for r in list_ if r["wind_kt"] != ""]
            top = max((r for r in list_ if r["gust_kt"] != ""), key=lambda r: int(r["gust_kt"]), default=None)
            rows[day, station] = (day, station, max(winds, default=""), top["gust_kt"] if top else "", top["time"][11:] if top else "", len(list_))
    if rows:
        content = to_csv(DAYS, [r for _, r in sorted(rows.items())])
        if not path.exists() or path.read_bytes() != content:
            write_atomic(path, content)


def hours_due(data: Path, now: dt.datetime) -> int:
    """Hours to ask for: since the last run without problems, and 2 more for late reports."""
    done = [r["fetched_at"] for path in sorted((data / "runs").glob("*.csv"))[-2:]
            for r in read_csv(path) if r["dataset"] == "metar" and r["status"] == "ok"]
    if not done:
        return FIRST
    gone = (now - dt.datetime.fromisoformat(done[-1])).total_seconds() / 3600
    return min(LONGEST, max(3, math.ceil(gone) + 2))


def fetch(url: str, timeout: int = TIMEOUT) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=timeout) as r:
        return r.read()


def update(data: Path, now: dt.datetime, get=fetch) -> list[str]:
    """Read and store the reports since the last run. Return the problems found."""
    hours = hours_due(data, now)
    size = max(1, ROWS_ASKED // (hours * 2 + 4))  # a report every half hour, and some special ones
    rows, problems, count, began = [], [], 0, time.monotonic()
    for i in range(0, len(STATIONS), size):
        ids = STATIONS[i:i + size]
        if time.monotonic() - began > PATIENCE:
            problems.append(f"{ids[0]} to {STATIONS[-1]}: not asked, the source is slow")
            break
        try:
            answer = json.loads(get(f"{AWC}?{urllib.parse.urlencode({'ids': ','.join(ids), 'format': 'json', 'hours': hours}, safe=',')}"))
            if not isinstance(answer, list):
                raise ValueError("expected a list")
        except (OSError, ValueError, http.client.HTTPException) as e:
            problems.append(f"{ids[0]} to {ids[-1]}: {type(e).__name__}: {e}")
            continue
        count += len(answer)
        if len(answer) >= ROWS_MAX:
            problems.append(f"{ids[0]} to {ids[-1]}: answer cut at {len(answer)} reports")
        for r in answer:
            try:
                rows.append(row(r["rawOb"], dt.datetime.fromtimestamp(r["obsTime"], dt.timezone.utc), "awc"))
            except (KeyError, TypeError, ValueError) as e:
                problems.append(f"{type(e).__name__}: {e}")
    if not count and not problems:
        problems.append("no reports")
    added = store(data, rows)
    log_run(data, now, "metar", "partial" if problems and rows else "error" if problems else "ok",
            n_records=count, n_kept=added, changed=int(added > 0), message="; ".join(problems).replace("\n", " ")[:300])
    print(f"metar: {hours} h asked, {count} reports, {added} new")
    return problems


def past(data: Path, station: str, start: str, end: str, get=lambda url: fetch(url, 100)) -> int:
    """Add old reports of one aerodrome, or of all, with one request."""
    query = urllib.parse.urlencode({"station": STATIONS if station == "all" else station, "data": "metar", "sts": start + "Z", "ets": end + "Z", "tz": "UTC",
                                    "format": "onlycomma", "report_type": [3, 4]}, doseq=True)
    table = csv.DictReader(io.StringIO(get(f"{IEM}?{query}").decode()))
    if table.fieldnames != ["station", "valid", "metar"]:
        raise ValueError(f"unknown answer: {str(table.fieldnames)[:200]}")
    added = store(data, [row(r["metar"], dt.datetime.fromisoformat(r["valid"]), "iem") for r in table if r["metar"] not in ("", "M")])
    days = sorted(f.stem for f in (data / "metar").glob("[0-9]*/*.csv") if f.stem < FIRST_DAY)
    write_atomic(data / "metar" / "past.json", (json.dumps(days, indent=1) + "\n").encode())
    return added


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--past", nargs=3, metavar=("STATION", "FROM", "TO"), help="old reports of one aerodrome or of all, UTC times")
    a = ap.parse_args(argv)
    if a.past:
        print(f"metar: {past(a.data, *a.past, *(() if get is fetch else (get,)))} old reports added")
        summarise(a.data)
        return 0
    problems = update(a.data, now or dt.datetime.now(dt.timezone.utc), get)
    summarise(a.data)
    for p in problems:
        print(f"FAILED metar: {p}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
