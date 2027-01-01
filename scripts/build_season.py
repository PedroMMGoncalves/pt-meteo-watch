#!/usr/bin/env python3
"""Add up the rain of each station since 1 October and compare it with the other years.

Usage: python scripts/build_season.py OUT   (OUT has the files made by build_history.py and build_marks.py)

Writes
- OUT/season.csv: one row for each station with a comparable season
    id, season (year of the 1 October), to, missing, total, p25, median, p75, rank, years, since,
    driest, driest_total, wettest, wettest_total, left_out, doubt
    `rank` is the place from the wettest, and `years` counts the season of now.
- OUT/season/<id>.csv: day (MM-DD), total, p25, median, p75, driest, wettest
    Sums from 1 October to each day. `total` stops at the last value of the station. `driest` and
    `wettest` are the sums of the years with the lowest and the highest total up to that same day.

Method
- A year is compared when it has all days but 11 (3 %), and at least 10 such years are needed.
- The season of now can miss 5 days, and its last value has to be of the last 10 days. Its total is
  then a lower limit. A missing day is not estimated, in any year.
- A gauge that measures, or may measure, less rain since 2001 (loss.csv), or that could not be
  compared, is only compared with the seasons since 2002.
- Blocked gauges. The total of each season up to the same day, and that of the whole year, are divided by the median of their
  station, and compared with the median of the same share in 3 or more neighbours up to 60 km. A
  past year with less than 0.4 or more than 2.5 times the share of the neighbours is not used
  (`left_out` counts them), nor one with less than 0.15 of the median when there are not 3 neighbours.
  Blocked neighbours are found first, and do not count. In the season of now it is marked in `doubt` (low or high), with no rank.
  The medians are of 5 years or more, apart before and since 2002.
- Until 31 October the season shown is the one that ended on 30 September.
- The rain of 29 February is added to the 28th, so that all years have the same 365 days.

Limits
- Doubtful values count as missing.
- The rain of a day is that of the 24 h up to 09:00 of that day.
"""
from __future__ import annotations

import csv
import datetime as dt
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from archive import read_csv, to_csv
from build_marks import distance

HEADER = ("id", "season", "to", "missing", "total", "p25", "median", "p75", "rank", "years", "since", "driest", "driest_total", "wettest", "wettest_total", "left_out", "doubt")
CURVES = ("day", "total", "p25", "median", "p75", "driest", "wettest")
SINCE, YEARS, GAPS, GAPS_NOW, LATE = 2002, 10, 11, 5, 10
KM, NEIGHBOURS, LOW, HIGH, ALONE, ERA = 60, 3, 0.4, 2.5, 0.15, 5
DAYS = [dt.date(2001, 10, 1) + dt.timedelta(k) for k in range(365)]  # a year without 29 February
PLACE = {(d.month, d.day): k for k, d in enumerate(DAYS)} | {(2, 29): 150}


def first_year(today: dt.date) -> int:
    """Year of the 1 October of the season to show."""
    return today.year if today.month >= 11 else today.year - 1


def seasons(rain: dict[dt.date, float], today: dt.date) -> dict:
    """{"past": {year of the 1 October: sums of its 365 days}, "now": sums until the last value or None, "to", "missing"}"""
    year, daily, count = first_year(today), {}, {}
    for d, v in rain.items():
        y = d.year if d.month >= 10 else d.year - 1
        if y not in daily:
            daily[y], count[y] = np.zeros(365), 0
        daily[y][PLACE[d.month, d.day]] += v
        count[y] += 1
    past = {y: np.cumsum(v) for y, v in daily.items() if y < year and count[y] >= (dt.date(y + 1, 10, 1) - dt.date(y, 10, 1)).days - GAPS}
    start, end = dt.date(year, 10, 1), min(today, dt.date(year + 1, 9, 30))
    out = {"past": past, "now": None, "to": None, "missing": None}
    if now := [d for d in rain if start <= d <= end]:
        last = max(now)
        missing = (last - start).days + 1 - len(now)
        if missing <= GAPS_NOW and (end - last).days <= LATE:
            out |= {"now": np.cumsum(daily[year])[:PLACE[last.month, last.day] + 1], "to": last, "missing": missing}
    return out


def shares(s: dict, k: int, year: int) -> dict[int, float]:
    """{year: sum up to the place k, divided by the median of the station in its time}"""
    out = {}
    for recent in (False, True):
        own = {y: float(v[k]) for y, v in s["past"].items() if (y >= SINCE) == recent}
        if len(own) < ERA or not (usual := float(np.median(list(own.values())))):
            continue
        out |= {y: v / usual for y, v in own.items()}
        if recent and s["now"] is not None and len(s["now"]) > k:
            out[year] = float(s["now"][k]) / usual
    return out


def strange(own: dict[int, float], around: list[dict[int, float]]) -> dict[int, str]:
    """{year: low or high} of the years that do not agree with the neighbours."""
    out = {}
    for y, v in own.items():
        near = [a[y] for a in around if y in a]
        if len(near) < NEIGHBOURS and v < ALONE:
            out[y] = "low"
        if len(near) >= NEIGHBOURS and (usual := float(np.median(near))) > 0:
            if v < LOW * usual:
                out[y] = "low"
            elif v > HIGH * usual:
                out[y] = "high"
    return out


def blocked(all_: dict[str, dict], near: dict[str, list[str]], year: int) -> set[str]:
    """Stations that in the season of now have much less rain than their neighbours."""
    last = max((len(s["now"]) for s in all_.values() if s["now"] is not None), default=1) - 1
    out = set()
    for id_, s in all_.items():
        if s["now"] is not None:
            k = min(last, len(s["now"]) - 1)
            if strange(shares(s, k, year), [shares(all_[o], k, year) for o in near.get(id_, ())]).get(year) == "low":
                out.add(id_)
    return out


def season(s: dict, year: int, since: int = 0, around: list[dict] = (), low: bool = False) -> tuple[tuple, list[tuple]] | None:
    """The row of season.csv without the id, and the rows of the curves. `low`: already known as blocked."""
    if s["now"] is None:
        return None
    k = len(s["now"]) - 1
    wrong = {place: strange(shares(s, place, year), [shares(a, place, year) for a in around]) for place in (k, 364)}
    used = {y: v for y, v in s["past"].items() if y >= since}
    curve = {y: v for y, v in used.items() if y not in wrong[k] and y not in wrong[364]}
    if len(curve) < YEARS:
        return None
    at = {y: float(v[k]) for y, v in curve.items()}
    dry, wet = min(at, key=lambda y: (at[y], y)), max(at, key=lambda y: (at[y], y))
    spread = np.percentile(np.array(list(curve.values())), (25, 50, 75), axis=0)
    f = lambda v: f"{v:.1f}"
    own, doubt = s["now"], "low" if low else wrong[k].get(year, "")
    rows = [(f"{d:%m-%d}", f(own[i]) if i <= k else "", *map(f, spread[:, i]), f(curve[dry][i]), f(curve[wet][i])) for i, d in enumerate(DAYS)]
    rank = "" if doubt else 1 + sum(round(v, 1) > round(float(own[k]), 1) for v in at.values())
    return (year, s["to"].isoformat(), s["missing"], f(own[k]), *map(f, spread[:, k]), rank, len(at) + 1, min(at),
            dry, f(at[dry]), wet, f(at[wet]), len(used) - len(curve), doubt), rows


def read_rain(path: Path) -> dict[dt.date, float]:
    with path.open(encoding="utf-8", newline="") as file:
        return {dt.date.fromisoformat(r["date"]): float(r["rain"]) for r in csv.DictReader(file) if r["rain"] and "rain" not in r["doubt"].split()}


def read(args) -> dict:
    path, today = args
    return seasons(read_rain(path), today)


def build(out: Path, today: dt.date) -> None:
    state = {r["id"]: r["state"] for r in read_csv(out / "loss.csv")}
    places = {r["id"]: {"lat": float(r["lat"]), "lon": float(r["lon"])} for r in read_csv(out / "stations.csv") if r["lat"]}
    paths = sorted((out / "days").glob("snirh-*.csv"))
    with ProcessPoolExecutor(4) as pool:
        all_ = dict(zip((p.stem for p in paths), pool.map(read, [(p, today) for p in paths], chunksize=8)))
    year, got = first_year(today), []
    near = {a: [b for b in all_ if b != a and b in places and distance(places[a], places[b]) <= KM] for a, s in all_.items() if s["now"] is not None and a in places}
    bad = blocked(all_, near, year)
    for id_ in near:
        around = [all_[b] | {"now": None} if b in bad else all_[b] for b in near[id_]]
        if r := season(all_[id_], year, 0 if state.get(id_) == "steady" else SINCE, around, id_ in bad):
            got.append((id_, *r))
    (out / "season").mkdir(exist_ok=True)
    for id_, _, rows in got:
        (out / f"season/{id_}.csv").write_bytes(to_csv(CURVES, rows))
    (out / "season.csv").write_bytes(to_csv(HEADER, [(id_, *r) for id_, r, _ in got]))
    print(f"ok season: {len(got)} stations, {sum(r[-1] != '' for _, r, _ in got)} in doubt, {sum(r[-2] for _, r, _ in got)} past years left out")


if __name__ == "__main__":
    build(Path(sys.argv[1]), dt.datetime.now(dt.timezone.utc).date())
