#!/usr/bin/env python3
"""Monthly report of the archive: warnings, level changes, station extremes, completeness.

Usage:
    python scripts/report.py due     [--data DIR]   # finished months that have no report yet
    python scripts/report.py 2027-01 [--data DIR]   # one month, also to make it again

A month is made once, when its last day of observations is closed (normally on the 2nd of
the next month) and at the latest 4 days after its end. A month that began before the first
check of the archive is refused, so there is no report for December 2026.

Times are UTC, and an hour belongs to the day of its time stamp. The report describes: more
hours under warning do not mean worse weather, and nothing is ranked by district.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

import episodes as ep
from archive import read_csv, write_atomic
from series import Raw

LATEST = dt.timedelta(days=4)  # after this the report does not wait for observations
TOP = 5
WARNINGS = ("area", "type", "hours_yellow", "hours_orange", "hours_red", "hours_unconfirmed",
            "episodes", "raised", "lowered", "period_changes", "withdrawn")
EXTREMES = ("metric", "position", "value", "unit", "time", "idEstacao", "station", "area")
ARCHIVE = ("checks", "hours", "hours_confirmed", "longest_gap_h", "longest_gap_from", "stations",
           "temp_pct", "rain_pct", "wind_pct", "hours_without_data")


def bounds(month: str) -> tuple[dt.datetime, dt.datetime]:
    a = dt.datetime.fromisoformat(f"{month}-01")
    return a, (a + dt.timedelta(days=32)).replace(day=1)


def refusal(data: Path, month: str, checks: list, now: dt.datetime) -> str:
    """Why the month cannot be reported, or an empty text."""
    a, b = bounds(month)
    if not checks or checks[0] > a:
        first = f"{checks[0]:%Y-%m-%d %H:%M} UTC" if checks else "never"
        return f"incomplete month: the first check of the archive was {first}"
    if now < b or checks[-1] < b:
        return "the month has not ended in the archive"
    last = f"{b - dt.timedelta(days=1):%Y-%m-%d}"
    if now < b + LATEST and not (data / "stations" / last[:4] / f"{last}.csv.gz").exists():
        return "waiting for the observations of the last day"
    return ""


def warnings_table(found: list, checks: list, a: dt.datetime, b: dt.datetime) -> list[tuple]:
    """Hours in force by level and changes seen in the month, one row for each area and type."""
    rows: dict[tuple, dict] = {}
    for e in found:
        held = [(max(x, a), min(y, b), level) for x, y, level in ep.in_force(e) if min(y, b) > max(x, a)]
        seen = [v[2].split(";") for v in e.versions if a <= v[0] < b]
        if not held and not seen:
            continue
        r = rows.setdefault(e.key, dict.fromkeys(WARNINGS[2:], 0))
        r["episodes"] += 1
        for x, y, level in held:
            r[f"hours_{ep.NAMES[level]}"] += (y - x) / ep.H
            r["hours_unconfirmed"] += (y - x - ep.confirmed(checks, x, y)) / ep.H
        for name, change in (("raised", "raised"), ("lowered", "lowered"), ("period_changes", "period"), ("withdrawn", "withdrawn")):
            r[name] += sum(change in c for c in seen)
    return [(*key, *(round(r[k], 1) for k in WARNINGS[2:])) for key, r in sorted(rows.items())]


def station_tables(data: Path, areas: Path, a: dt.datetime, b: dt.datetime) -> tuple[list, dict]:
    """Highest and lowest values at the stations, and the share of hours present."""
    raw = Raw(data)
    first, last = ep.hour_of(a), ep.hour_of(b) - 1
    raw.load(f"{a:%Y-%m-%d}", f"{b - ep.H:%Y-%m-%d}")
    where = ep.station_areas(data, areas)
    listed = {r["idEstacao"]: r["name"] for r in read_csv(data / "stations" / "stations.csv")
              if r["last_seen"] >= f"{a:%Y-%m-%d}" and r["first_seen"] < f"{b:%Y-%m-%d}"}
    rows = []
    for metric, unit, sign in (("rain_1h", "mm", 1), ("rain_6h", "mm", 1), ("rain_day", "mm", 1),
                               ("wind_mean", "km/h", 1), ("temp_max", "°C", 1), ("temp_min", "°C", -1)):
        best = []
        for sid in listed:
            if metric == "rain_day":  # days with their 24 hours
                rain = raw.values["rain"].get(sid, {})
                got = {h + 23: round(sum(rain[k] for k in range(h, h + 24)), 1)
                       for h in range(first, last, 24) if all(k in rain for k in range(h, h + 24))}
            else:
                got = ep.values(raw, metric, sid, first, last)
            if got:
                h = max(got, key=lambda k: (got[k] * sign, -k))
                if metric.startswith("temp") or got[h] > 0:
                    best.append((got[h], h, sid))
        best.sort(key=lambda x: (-x[0] * sign, x[1], x[2]))
        for n, (v, h, sid) in enumerate(best[:TOP], 1):
            rows.append((metric, n, v, unit, ep.stamp(dt.datetime(1970, 1, 1) + h * ep.H), sid, listed[sid], where.get(sid, {}).get("area", "")))
    total = last - first + 1
    present = {f: {h for s in raw.values[f].values() for h in s} for f in raw.values}
    pct = {f"{f}_pct": round(100 * sum(len(s) for i, s in raw.values[f].items() if i in listed) / (len(listed) * total), 1) if listed else 0
           for f in raw.values}
    return rows, {"stations": len(listed), **pct, "hours_without_data": total - len(set().union(*present.values()))}


def make(data: Path, areas: Path, month: str, checks: list, found: list, now: dt.datetime) -> None:
    a, b = bounds(month)
    table = warnings_table(found, checks, a, b)
    extremes, stations = station_tables(data, areas, a, b)
    inside = [c for c in checks if a <= c < b]
    # The gap can begin before the month or end after it: only the part inside counts
    edges = [a, *inside, b]
    gap = max(zip(edges, edges[1:]), key=lambda g: g[1] - g[0])
    archive = {"checks": len(inside), "hours": round((b - a) / ep.H), "hours_confirmed": round(ep.confirmed(checks, a, b) / ep.H, 1),
               "longest_gap_h": ep.hours(gap[1] - gap[0]), "longest_gap_from": ep.stamp(gap[0]), **stations}
    out = data / "reports"
    ep.put(out / f"{month}-warnings.csv", WARNINGS, table)
    ep.put(out / f"{month}-extremes.csv", EXTREMES, extremes)
    ep.put(out / f"{month}-archive.csv", ARCHIVE, [tuple(archive[k] for k in ARCHIVE)])
    report = {"month": month, "made": ep.stamp(now), "archive": archive,
              "warnings": [dict(zip(WARNINGS, r)) for r in table], "extremes": [dict(zip(EXTREMES, r)) for r in extremes]}
    write_atomic(out / f"{month}.json", (json.dumps(report, ensure_ascii=False, indent=1) + "\n").encode())


def main(argv=None, now=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("month", help="due, or a month such as 2027-01")
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--areas", type=Path, default=Path(__file__).resolve().parents[1] / "site" / "data" / "areas.json")
    a = ap.parse_args(argv)
    now = (now or dt.datetime.now(dt.timezone.utc)).replace(tzinfo=None)
    if a.month != "due" and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", a.month):
        ap.error("month must be like 2027-01")
    # Cheap way out, taken by almost every run. The month of the first log is never complete
    logs = sorted((a.data / "runs").glob("*.csv"))
    if a.month == "due":
        months, day = [], now.replace(day=1)
        while logs and (month := f"{day - dt.timedelta(days=1):%Y-%m}") > logs[0].stem:
            months.insert(0, month)
            day = bounds(month)[0]
        months = [m for m in months if not (a.data / "reports" / f"{m}.json").exists()]
    else:
        months = [a.month]
    if not months:
        print("nothing due")
        return 0
    checks, snaps = ep.read_archive(a.data)
    ready = []
    for m in months:
        why = refusal(a.data, m, checks, now)
        print(f"{m}: {why or 'ready'}")
        if not why:
            ready.append(m)
    found = ep.follow(checks, snaps) if ready else []
    for m in ready:
        make(a.data, a.areas, m, checks, found, now)
    if ready:
        names = sorted(p.stem for p in (a.data / "reports").glob("[0-9]*.json"))
        write_atomic(a.data / "reports" / "index.json", (json.dumps({"months": names}) + "\n").encode())
    return 0 if ready or a.month == "due" else 1


if __name__ == "__main__":
    sys.exit(main())
