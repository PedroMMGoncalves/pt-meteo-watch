#!/usr/bin/env python3
"""What is known about the rain gauges one by one: lost rain, shifted dates and rare days.

Usage:
    python scripts/build_marks.py HISTORY    # after build_history.py, reads stations.csv, months/ and days/

Writes in HISTORY
    loss.csv    each SNIRH gauge against the long series of IPMA, before and after 2001
    shift.csv   half years in which the dates of a gauge seem to be one day early or late
    rare.csv    rain of one day that is passed, in any year, with a chance of 1 in 10 and 1 in 50,
                and the same for 2 and 3 days in a row (d2_ and d3_)
No value of the archive is changed.

Methods
- Loss. Many gauges of SNIRH measure less rain since 2001, so they cannot be compared with each
  other. The reference are the long series of IPMA up to 80 km, that end by 2019. For each reference: the
  logarithm of the ratio of the yearly rain, in the months that both have, mean of 2002 onwards
  less mean of 1975 to 2000, with 4 and 8 years or more. The changes are averaged with the inverse
  of their variance. `less`: 20 % or more, 2.6 times the standard error, and the same sign with all
  the references. `steady`: less than 10 %. `unsure`: the others. With the same test in years without the problem
  (changes at 1965, 1980 and 1990) 2 to 8 % of the gauges are `less`, and 34 % after 2001.
- Shift. Correlation of the square roots of the daily rain with the median of the neighbours up
  to 30 km, on the same day, the day before and the day after. A half year is marked when another
  day fits better by 0.15 and has 0.6 or more, with 90 days and 15 of rain.
- Rare days. Gumbel distribution by L-moments of the highest day of each hydrological year
  (October to September), with 30 years or more that have 95 % of the days, also from October to
  March. Doubtful days are left out, and in gauges `less` also the years after 2001. `low` and
  `high` are the 90 % interval of 500 random samples. Fitted to alternate years, the 1 in 50 is passed 1.16
  times as often as expected in the others (1.33 and 1.16 for 2 and 3 days, in 1 of 4 gauges). Values rarer than 1 in 50 are not given. The sums of 2 and 3
  days need a value in each of them. They are left blank if any is not higher than that of fewer days.

Methodological limits
- `steady` says nothing after 2018, when the references end.
- A day of the gauges ends at 9 h: the rain of any 24 h can be higher.

Dependencies: Python >= 3.11 and numpy.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import math
import sys
import warnings
from pathlib import Path

import numpy as np

from archive import to_csv

BEFORE, AFTER, BREAK = (1975, 2000), (2002, 2018), 2001
KM_LOSS, KM_SHIFT = 80, 30
LOSS, STEADY, SURE = 0.20, 0.10, 2.6
GAIN, FITS, NEIGHBOURS = 0.15, 0.6, 12
YEARS, SHARE, SAMPLES = 30, 0.95, 500
DAY0 = dt.date(1900, 1, 1).toordinal()
LOSS_HEADER = ("id", "state", "change", "from", "to", "years", "references")
SHIFT_HEADER = ("id", "from", "to", "days", "same_day", "other_day")
RARE_HEADER = ("id", "years", "from", "to", "p10", "p10_low", "p10_high", "p50", "p50_low", "p50_high",
               *(f"d{n}_{k}" for n in (2, 3) for k in ("p10", "p10_low", "p10_high", "p50", "p50_low", "p50_high")))


def table(path: Path) -> list[dict]:
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def distance(a: dict, b: dict) -> float:
    return 111.2 * math.hypot(a["lat"] - b["lat"], (a["lon"] - b["lon"]) * math.cos(math.radians((a["lat"] + b["lat"]) / 2)))


# ----------------------------------------------------------------------- loss

def months(path: Path, first: int, last: int) -> np.ndarray:
    """Rain of the whole months without doubt, [year, month]."""
    out = np.full((last - first + 1, 12), np.nan)
    for r in table(path):
        if len(r["period"]) == 7 and r["rain"] and not r["doubt"] and first <= (y := int(r["period"][:4])) <= last:
            m = int(r["period"][5:])
            if int(r["days_rain"]) >= (dt.date(y + m // 12, m % 12 + 1, 1) - dt.date(y, m, 1)).days - 1:
                out[y - first, m - 1] = float(r["rain"])
    return out


def change(own: np.ndarray, reference: np.ndarray, first: int) -> tuple | None:
    """(change of the logarithm of the ratio, its variance, years after 2001)"""
    both = ~np.isnan(own) & ~np.isnan(reference)
    a, b = np.where(both, own, 0).sum(1), np.where(both, reference, 0).sum(1)
    use = (both.sum(1) >= 6) & (b > 50) & (a > 0)
    q = np.log(np.where(use, a, 1) / np.where(use, b, 1))
    years = np.arange(first, first + len(q))
    old, new = (use & (years >= lo) & (years <= hi) for lo, hi in (BEFORE, AFTER))
    if old.sum() < 8 or new.sum() < 4:
        return None
    return q[new].mean() - q[old].mean(), q[new].var(ddof=1) / new.sum() + q[old].var(ddof=1) / old.sum(), years[new]


def judge(changes: list[tuple]) -> tuple[str, float]:
    """State of a gauge from its changes against each reference."""
    d, v = np.array([c[0] for c in changes]), np.array([max(c[1], 4e-4) for c in changes])
    mean, error = float((d / v).sum() / (1 / v).sum()), math.sqrt(v.min())  # the references share the errors of the gauge
    if mean <= math.log(1 - LOSS) and mean <= -SURE * error and (d < 0).all():
        return "less", mean
    return ("steady" if mean > math.log(1 - STEADY) else "unsure"), mean


def losses(folder: Path, stations: list[dict]) -> list[tuple]:
    first, last = BEFORE[0], AFTER[1]
    long_ = [(s, months(folder / f"months/{s['id']}.csv", first, last)) for s in stations if s["source"] == "IPMA"]
    out = []
    for s in stations:
        near = [m for o, m in long_ if distance(s, o) <= KM_LOSS] if s["source"] == "SNIRH" else []
        if not near:
            continue
        own = months(folder / f"months/{s['id']}.csv", first, last)
        found = [c for m in near if (c := change(own, m, first))]
        if found:
            state, mean = judge(found)
            years = np.unique(np.concatenate([c[2] for c in found]))
            out.append((s["id"], state, round(100 * (math.exp(mean) - 1)), years[0], years[-1], len(years), len(found)))
    return out


# ---------------------------------------------------------------------- shift

def daily(path: Path, size: int) -> tuple[np.ndarray, np.ndarray]:
    """Rain of each day since 1900 and the doubtful days."""
    rain, doubt = np.full(size, np.nan, "f4"), np.zeros(size, bool)
    for r in table(path):
        k = dt.date.fromisoformat(r["date"]).toordinal() - DAY0
        if 0 <= k < size and r["rain"]:
            rain[k] = float(r["rain"])
            doubt[k] = "rain" in r["doubt"].split()
    return rain, doubt


def correlation(a: np.ndarray, b: np.ndarray) -> float:
    k = ~np.isnan(a) & ~np.isnan(b)
    if k.sum() < 90 or (a[k] > 1).sum() < 15 or a[k].std() == 0 or b[k].std() == 0:
        return math.nan
    return float(np.corrcoef(a[k], b[k])[0, 1])


def shifted(own: np.ndarray, around: np.ndarray, halves: np.ndarray) -> list[tuple]:
    """[(half, days, r on the same day, r on the other)] with square roots of the rain. days is +1
    when the dates of the gauge are one day late."""
    out = []
    for h in np.unique(halves[~np.isnan(own)]):
        d = np.flatnonzero(halves == h)
        d = d[(d > 0) & (d < len(own) - 1)]
        same, late, early = (correlation(own[d], around[d + k]) for k in (0, -1, 1))
        best = max(late, early)
        if best >= FITS and best >= same + GAIN:  # false when any is missing
            out.append((int(h), 1 if late >= early else -1, round(same, 2), round(best, 2)))
    return out


def shifts(stations: list[dict], rain: dict[str, np.ndarray], size: int) -> list[tuple]:
    dates = [dt.date.fromordinal(DAY0 + k) for k in range(size)]
    halves = np.array([2 * d.year + (d.month > 6) for d in dates])
    roots = {k: np.sqrt(v) for k, v in rain.items()}
    out = []
    for s in stations:
        near = sorted((distance(s, o), o["id"]) for o in stations if o is not s and distance(s, o) <= KM_SHIFT)[:NEIGHBOURS]
        if len(near) < 3:
            continue
        x = np.array([roots[i] for _, i in near])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # days without any neighbour
            around = np.nanmedian(x, 0)
        around[(~np.isnan(x)).sum(0) < 3] = np.nan
        for h, days, same, best in shifted(roots[s["id"]], around, halves):
            y, second = divmod(h, 2)
            out.append((s["id"], *((f"{y}-07-01", f"{y}-12-31") if second else (f"{y}-01-01", f"{y}-06-30")), days, same, best))
    return out


# ----------------------------------------------------------------------- rare

def highest(rain: np.ndarray, until: int) -> dict[int, float]:
    """Highest day of each hydrological year that is nearly whole, by the year in which it begins."""
    out = {}
    for y in range(1900, until):
        a, b, spring = (dt.date(*d).toordinal() - DAY0 for d in ((y, 10, 1), (y + 1, 10, 1), (y + 1, 4, 1)))
        if b > len(rain):
            break
        have = ~np.isnan(rain[a:b])
        if have.mean() >= SHARE and have[:spring - a].mean() >= SHARE:
            out[y] = float(np.nanmax(rain[a:b]))
    return out


def gumbel(x: np.ndarray, period: float) -> np.ndarray:
    """Value passed in a year with the chance 1/period. x: [..., years]."""
    x = np.sort(x, -1)
    n = x.shape[-1]
    mean = x.mean(-1)
    scale = (2 * (np.arange(n) * x).sum(-1) / n / (n - 1) - mean) / math.log(2)
    return mean - 0.5772156649 * scale - scale * math.log(-math.log(1 - 1 / period))


def sums(rain: np.ndarray, n: int) -> np.ndarray:
    """Rain of the n days that end in each day, missing when one of them is."""
    out = np.full(len(rain), np.nan)
    if len(rain) >= n:
        out[n - 1:] = np.lib.stride_tricks.sliding_window_view(rain, n).sum(-1)
    return out


def longer(rain: np.ndarray, until: int) -> tuple | None:
    """Cells of the days alone and of 2 and 3 days, in the order of the table. None when one day is not possible."""
    one = rare("", highest(rain, until))
    if not one:
        return None
    cells, before = list(one[1:]), one[4:]
    for n in (2, 3):
        more = rare("", highest(sums(rain, n), until))
        if before and more and more[4] > before[0] and more[7] > before[3]:
            before = more[4:]
            cells += before
        else:
            before = None
            cells += [""] * 6
    return tuple(cells)


def rare(id_: str, x: dict[int, float]) -> tuple | None:
    if len(x) < YEARS:
        return None
    v = np.array(list(x.values()))
    samples = np.random.default_rng(0).choice(v, (SAMPLES, len(v)))  # the same result in every run
    cells = []
    for period in (10, 50):
        cells += [round(float(gumbel(v, period))), *(round(float(k)) for k in np.percentile(gumbel(samples, period), (5, 95)))]
    return (id_, len(x), min(x), max(x) + 1, *cells)


# ----------------------------------------------------------------------- main

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("history", type=Path)
    folder = ap.parse_args(argv).history
    stations = [s | {"lat": float(s["lat"]), "lon": float(s["lon"])} for s in table(folder / "stations.csv") if s["lat"]]
    size = dt.date.today().toordinal() - DAY0 + 1
    with_days = [s for s in stations if s["daily"] == "1" and int(s["days_rain"] or 0) > 0]
    rain, doubt = {}, {}
    for s in with_days:
        rain[s["id"]], doubt[s["id"]] = daily(folder / f"days/{s['id']}.csv", size)
    loss = losses(folder, stations)
    less = {r[0] for r in loss if r[1] == "less"}
    shift = shifts(with_days, rain, size)
    days = [(s["id"], *r) for s in with_days if (r := longer(np.where(doubt[s["id"]], np.nan, rain[s["id"]]), BREAK if s["id"] in less else dt.date.today().year))]
    for name, header, rows in (("loss", LOSS_HEADER, loss), ("shift", SHIFT_HEADER, shift), ("rare", RARE_HEADER, days)):
        (folder / f"{name}.csv").write_bytes(to_csv(header, rows))
    print(f"ok marks: {len(less)} of {len(loss)} gauges measure less, {len(shift)} half years with shifted dates, rare days of {len(days)} gauges")
    return 0


if __name__ == "__main__":
    sys.exit(main())
