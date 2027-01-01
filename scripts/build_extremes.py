#!/usr/bin/env python3
"""Find the recent days that rank among the most extreme of their month, and the heat and cold waves.

Usage: python scripts/build_extremes.py OUT   (OUT has the files made by build_history.py and build_marks.py)

Writes
- OUT/ranks.csv: id, date, variable, value, rank, years, from
    One row for each value of the last 30 days that is one of the 10 highest (rain, tmax) or
    lowest (tmin) of its month in the series. `years` counts the years of that month with
    enough days, and `from` is the first of them.
- OUT/rare-recent.csv: id, days, from, to, value, level, limit
    Rain of 1, 2 or 3 days in a row, in the last 30 days, that reached the value with a chance of 1 in
    `level` (10 or 50) in any year (rare.csv). One row for each station: the rarest, then the shortest.
- OUT/waves.csv: id, kind, from, to, days, peak, peak_day     kind: heat or cold
- OUT/waves-base.csv: id, kind, years     series in which waves could be looked for

Method
- A value is compared with the days of the same calendar month, in its own station only. The rank is
  the number of more extreme days, plus one. At least 10 years of that month are needed, each
  with 25 days or more.
- A gauge that measures, or may measure, less rain since 2001 (loss.csv), or that could not be
  compared, is only compared with its days since 2002.
- A heat wave is the definition of IPMA: 6 or more days in a row with a maximum more than 5 °C above the
  mean of the daily maxima of the month in 1991-2020. Here 15 of the 30 years are enough, because
  the sensors of SNIRH are recent. A cold wave is the same rule with the daily minima, below the mean.
- Doubtful values are left out. A day without a value ends a wave.

Limits
- These are not the official records nor the official waves of IPMA.
- The rain of a day is that of the 24 h up to 09:00 of that day.
"""
from __future__ import annotations

import csv
import datetime as dt
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from archive import read_csv, to_csv

RANKS = ("id", "date", "variable", "value", "rank", "years", "from")
RARE = ("id", "days", "from", "to", "value", "level", "limit")
WAVES = ("id", "kind", "from", "to", "days", "peak", "peak_day")
BASE = ("id", "kind", "years")
SIGN = {"rain": 1, "tmax": 1, "tmin": -1}
LAST, TOP, DAYS, YEARS, LEAST_RAIN = 30, 10, 25, 10, 1.0
SINCE = 2002  # as FIRST year of loss.csv
REFERENCE, ENOUGH, LONG, ABOVE = (1991, 2020), 15, 6, 5.0


def read_days(path: Path) -> dict[str, dict[dt.date, float]]:
    """{variable: {day: value}} without the doubtful values."""
    out: dict[str, dict[dt.date, float]] = {k: {} for k in SIGN}
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            doubt = r["doubt"].split()
            if r["tmin"] and r["tmax"] and float(r["tmin"]) > float(r["tmax"]):
                doubt += ["tmin", "tmax"]
            for k in SIGN:
                if r[k] and k not in doubt:
                    out[k][dt.date.fromisoformat(r["date"])] = float(r[k])
    return out


def ranks(days: dict[dt.date, float], sign: int, today: dt.date, since: int = 0) -> list[tuple]:
    """[(day, value, rank, years, first year)] of the last days that are among the most extreme."""
    days = {d: v for d, v in days.items() if d.year >= since}
    out = []
    for day in sorted(d for d in days if today - dt.timedelta(LAST) < d <= today):
        count: dict[int, int] = {}
        for d in days:
            if d.month == day.month:
                count[d.year] = count.get(d.year, 0) + 1
        whole = {y for y, n in count.items() if n >= DAYS}
        if len(whole) < YEARS:
            continue
        # The month of the day itself can be at its beginning
        same = [v for d, v in days.items() if d.month == day.month and (d.year in whole or d.year == day.year) and d <= today]
        rank = 1 + sum(v * sign > days[day] * sign for v in same)
        if rank <= TOP:
            out.append((day, days[day], rank, len(whole | {day.year}), min(whole)))
    return out


def rare(days: dict[dt.date, float], limits: dict[str, str], today: dt.date) -> tuple | None:
    """(days, from, to, value, level, limit) of the rarest rain of the last days, or None."""
    found = []
    for n in (1, 2, 3):
        for level in (50, 10):
            limit = limits.get(("" if n == 1 else f"d{n}_") + f"p{level}")
            for back in range(LAST if limit else 0):
                span = [today - dt.timedelta(back + k) for k in range(n)]
                if all(d in days for d in span) and (total := round(sum(days[d] for d in span), 1)) >= float(limit):
                    found.append((-level, n, -total, -span[0].toordinal(), limit))
    if not found:
        return None
    level, n, total, end, limit = min(found)
    last = dt.date.fromordinal(-end)
    return n, (last - dt.timedelta(n - 1)).isoformat(), last.isoformat(), f"{-total:g}", -level, limit


def waves(days: dict[dt.date, float], sign: int) -> tuple[int, list[tuple]]:
    """Years of the reference in the month that has fewest, and [(from, to, days, peak, day of the peak)]."""
    by: dict[tuple, list[float]] = {}
    for d, v in days.items():
        if REFERENCE[0] <= d.year <= REFERENCE[1]:
            by.setdefault((d.month, d.year), []).append(v)
    usual = {m: [v for (k, _), l in by.items() if k == m and len(l) >= DAYS for v in l] for m in range(1, 13)}
    years = min(sum(k == m and len(l) >= DAYS for (k, _), l in by.items()) for m in range(1, 13))
    if years < ENOUGH:
        return years, []
    limit = {m: sum(l) / len(l) + sign * ABOVE for m, l in usual.items()}
    out, run = [], []

    def close():
        if len(run) >= LONG:
            peak = max(run, key=lambda d: (days[d] * sign, -d.toordinal()))
            out.append((run[0], run[-1], len(run), days[peak], peak))
        run.clear()

    for d in sorted(days):
        if run and d - run[-1] != dt.timedelta(1):
            close()
        if days[d] * sign > limit[d.month] * sign:
            run.append(d)
        else:
            close()
    close()
    return years, out


def station(args) -> tuple[list, list, list, list]:
    path, state, limits, today = args
    id_, days = path.stem, read_days(path)
    found = []
    for k, sign in SIGN.items():
        since = SINCE if k == "rain" and id_.startswith("snirh") and state != "steady" else 0
        found += [(id_, d.isoformat(), k, f"{v:g}", *rest) for d, v, *rest in ranks(days[k], sign, today, since) if k != "rain" or v >= LEAST_RAIN]
    runs, base = [], []
    for kind, k in (("heat", "tmax"), ("cold", "tmin")):
        years, list_ = waves(days[k], SIGN[k])
        if years >= ENOUGH:
            base.append((id_, kind, years))
            runs += [(id_, kind, a.isoformat(), b.isoformat(), n, f"{v:g}", d.isoformat()) for a, b, n, v, d in list_]
    seldom = rare(days["rain"], limits, today)
    return found, runs, base, [(id_, *seldom)] if seldom else []


def build(out: Path, today: dt.date) -> None:
    """Write the three tables."""
    state = {r["id"]: r["state"] for r in read_csv(out / "loss.csv")}
    limits = {r["id"]: r for r in read_csv(out / "rare.csv")}
    paths = sorted((out / "days").glob("*.csv"))
    with ProcessPoolExecutor(4) as pool:
        got = list(pool.map(station, [(p, state.get(p.stem, ""), limits.get(p.stem, {}), today) for p in paths], chunksize=8))
    for name, header, n in (("ranks", RANKS, 0), ("waves", WAVES, 1), ("waves-base", BASE, 2), ("rare-recent", RARE, 3)):
        (out / f"{name}.csv").write_bytes(to_csv(header, [r for g in got for r in g[n]]))
    print(f"ok extremes: {sum(len(g[0]) for g in got)} recent values, {sum(len(g[1]) for g in got)} waves in {len({b[0] for g in got for b in g[2]})} series")


if __name__ == "__main__":
    build(Path(sys.argv[1]), dt.datetime.now(dt.timezone.utc).date())
