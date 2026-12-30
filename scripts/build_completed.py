#!/usr/bin/env python3
"""Monthly series of the branch "history" with the gaps estimated from other stations.

Usage:
    python scripts/build_completed.py HISTORY          # reads months/, writes completed/
    python scripts/build_completed.py HISTORY --check  # only the errors of the formulas

The measured series are not changed. Every estimated value says so, and the formula and its
error for each station are in completed/methods.csv.

Formulas, always for the same month of the year (x: station with the gap, i: the others)
- difference   Tx = mean of [Ti + (mean Tx - mean Ti)]                       temperature
- ratio        Px = mean of [Pi * mean Px / mean Pi]                         rain (normal ratio)
- weighted     the two above with the weight r2 (n - 2) / (1 - r2)           (Young, 1992)
- regression   multiple linear regression; for rain with square roots, adding the variance of
               the residuals when it is squared back
The formula of a station is the one with the smallest error when blocks of three whole years
are hidden. Humidity is estimated in two ways, as it is and from the vapour pressure with the
temperature, also estimated; both errors are in humidity. A station whose best formula does not reach the limits below stays with its gaps.

drought/ has the standardized precipitation index (SPI) of 1, 3, 6 and 12 months: the sum of
the rain in a gamma distribution of the same months of all years, 30 or more (WMO-No. 1090),
with the measured and the estimated months.

Dependencies: Python >= 3.11 and numpy.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import math
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from archive import to_csv

FIRST, LAST = 1850, dt.date.today().year + 1  # the last year is left out
VARIABLES = ("rain", "temp", "tmin", "tmax", "humidity")
KM = {"rain": 60, "temp": 120, "tmin": 120, "tmax": 120, "humidity": 120, "vapour": 120}
YEARS = 10               # years in common, for the same month
R = 0.8                  # correlation, for the same month
MOST = 5                 # stations used for one value
CANDIDATES = 15          # closest stations tried
BREAK = 12               # limit of the test of homogeneity (SNHT), about 99 %
BLOCK = 3                # years hidden together
TESTED = 60              # hidden months needed to trust the error
# Limits to accept a station: share of the variance explained around the usual value of the month
SKILL = {"rain": 0.7, "temp": 0.7, "tmin": 0.7, "tmax": 0.7, "humidity": 0.7}
SPI_YEARS = 30
SCALES = (1, 3, 6, 12)
DROUGHT = ("period", *(f"spi{n}" for n in SCALES), "estimated_12")
METHODS = ("simple", "weighted", "regression")
NAMES = {("rain", "simple"): "ratio", ("temp", "simple"): "difference"}
SERIES = ("period", "rain", "rain_estimated", "temp", "temp_estimated", "tmin", "tmin_estimated", "tmax", "tmax_estimated", "humidity", "humidity_estimated")
REPORT = ("id", "variable", "method", "tested", "rmse", "bias", "skill", "spread", "accepted", "estimated", "stations")


def size(year: int, month: int) -> int:
    return 29 if month == 2 and (year % 4 == 0 and year % 100 != 0 or year % 400 == 0) else (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)[month - 1]


def load(folder: Path) -> tuple[list[dict], dict[str, np.ndarray], np.ndarray]:
    """Stations, whole months {variable: [station, year, month]}, and the rain of the incomplete ones."""
    with (folder / "stations.csv").open(encoding="utf-8", newline="") as f:
        stations = [r for r in csv.DictReader(f) if r["lat"]]
    out = {v: np.full((len(stations), LAST - FIRST, 12), np.nan) for v in VARIABLES}
    least = np.zeros((len(stations), LAST - FIRST, 12))
    for i, s in enumerate(stations):
        with (folder / f"months/{s['id']}.csv").open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                if len(r["period"]) != 7:
                    continue
                y, m = int(r["period"][:4]), int(r["period"][5:])
                for v in VARIABLES[1:]:
                    if r.get(v):
                        out[v][i, y - FIRST, m - 1] = float(r[v])
                if r["rain"] and not r.get("doubt"):  # doubtful months are estimated as if missing
                    if int(r["days_rain"]) >= size(y, m):
                        out["rain"][i, y - FIRST, m - 1] = float(r["rain"])
                    else:
                        least[i, y - FIRST, m - 1] = float(r["rain"])
    return stations, out, least


def snht(x: np.ndarray) -> float:
    """Standard normal homogeneity test of Alexandersson (1986): the largest statistic."""
    x = x[~np.isnan(x)]
    n = len(x)
    if n < YEARS or x.std() == 0:
        return 0.0
    z = (x - x.mean()) / x.std(ddof=1)
    k = np.arange(1, n)
    c = np.cumsum(z)[:-1]
    return float(np.max(k * (c / k) ** 2 + (n - k) * ((-c) / (n - k)) ** 2))


def yearly(a: np.ndarray, b: np.ndarray, rain: bool) -> np.ndarray:
    """Difference (or ratio of the rain) of two stations by year, with 9 months or more in common,
    each month as its departure from the usual difference, so that a gap does not count as a break."""
    both = ~np.isnan(a) & ~np.isnan(b)
    if rain:
        a_, b_ = np.where(both, a, 0).sum(1), np.where(both, b, 0).sum(1)
        with np.errstate(all="ignore"):
            out = np.log(a_ / b_)
        out[~np.isfinite(out)] = np.nan
    else:
        d = np.where(both, a - b, np.nan)
        with np.errstate(all="ignore"):
            n = both.sum(0)
            usual = np.where(n > 0, np.nansum(d, 0) / np.maximum(n, 1), np.nan)
            out = np.nansum(d - usual, 1) / np.maximum(both.sum(1), 1)
    return np.where(both.sum(1) >= 9, out, np.nan)


def predict(y: np.ndarray, x: np.ndarray, train: np.ndarray, want: np.ndarray, rain: bool) -> dict[str, np.ndarray]:
    """Values of one month of the year. y: [year], x: [station, year], train and want: years."""
    out = {m: np.full(len(y), np.nan) for m in METHODS}
    known = train & ~np.isnan(y)
    pairs = known & ~np.isnan(x)
    n = pairs.sum(1)
    ok = n >= YEARS
    if not ok.any():
        return out
    x0, y0 = np.where(pairs, x, 0.0), np.where(pairs, y, 0.0)
    nn = np.maximum(n, 1)
    mx, my = x0.sum(1) / nn, y0.sum(1) / nn
    dx, dy = np.where(pairs, x0 - mx[:, None], 0), np.where(pairs, y0 - my[:, None], 0)
    with np.errstate(all="ignore"):
        r = (dx * dy).sum(1) / np.sqrt((dx ** 2).sum(1) * (dy ** 2).sum(1))
    ok &= np.nan_to_num(r) >= R
    if rain:
        ok &= mx > 0
    r2 = np.minimum(np.nan_to_num(r) ** 2, 0.999)
    weight = np.where(ok, r2 * (n - 2) / (1 - r2), 0)
    order = [i for i in np.argsort(-weight) if ok[i]]
    fits: dict[tuple, tuple | None] = {}
    for t in np.flatnonzero(want):
        use = [i for i in order if not np.isnan(x[i, t])][:MOST]
        if not use:
            continue
        v = x[use, t] * my[use] / mx[use] if rain else x[use, t] + my[use] - mx[use]
        out["simple"][t] = v.mean()
        out["weighted"][t] = np.average(v, weights=weight[use])
        # One predictor for every 8 years, so that the regression does not follow the noise
        key = tuple(use[:max(1, min(4, int(n[use[0]]) // 8))])
        while key and key not in fits:
            rows = known & ~np.isnan(x[list(key)]).any(0)
            if rows.sum() >= max(YEARS, 6 * len(key)):
                f = np.sqrt if rain else np.asarray
                a = np.column_stack([np.ones(rows.sum()), *f(x[list(key)][:, rows])])
                b = f(y[rows])
                c, *_ = np.linalg.lstsq(a, b, rcond=None)
                fits[key] = (c, ((b - a @ c) ** 2).sum() / max(1, len(b) - len(c)))
            else:
                key = key[:-1]
        if key:
            c, s2 = fits[key]
            p = c[0] + (np.sqrt(x[list(key), t]) if rain else x[list(key), t]) @ c[1:]
            out["regression"][t] = max(p, 0) ** 2 + s2 if rain else p
    return out


def scores(true: np.ndarray, got: np.ndarray, usual: np.ndarray) -> tuple:
    """Error, mean difference, share of variance explained and size of the variations of hidden values."""
    e = got - true
    return (float(np.sqrt((e ** 2).mean())), float(e.mean()), float(1 - (e ** 2).sum() / ((true - usual) ** 2).sum()),
            float((got - usual).std() / (true - usual).std()))


def one(args) -> dict:
    """One station and variable: {tested: {method: scores}, best, values, stations}."""
    y, x, rain = args
    keep = [i for i in range(len(x)) if snht(yearly(y, x[i], rain)) <= BREAK and (~np.isnan(y) & ~np.isnan(x[i])).any(1).sum() >= YEARS]
    out = {"near": keep, "tested": {}, "best": None, "values": None}
    if not keep:
        return out
    x = x[keep]
    have = np.flatnonzero((~np.isnan(y)).any(1))
    hidden = {m: np.full(y.shape, np.nan) for m in METHODS}
    usual = np.full(y.shape, np.nan)
    for a in range(have[0], have[-1] + 1, BLOCK):
        test = np.zeros(len(y), bool)
        test[a:a + BLOCK] = True
        for m in range(12):
            want = test & ~np.isnan(y[:, m])
            if want.any():
                rest = y[~test, m]
                if (~np.isnan(rest)).sum() >= YEARS:
                    usual[want, m] = np.nanmean(rest)
                    for k, v in predict(y[:, m], x[:, :, m], ~test, want, rain).items():
                        hidden[k][want, m] = v[want]
    same = ~np.isnan(usual) & np.all([~np.isnan(h) for h in hidden.values()], 0)  # the same months for every formula
    if same.sum() < TESTED:
        return out
    out["tested"] = {k: (int(same.sum()), *scores(y[same], h[same], usual[same])) for k, h in hidden.items()}
    best = min(out["tested"], key=lambda k: out["tested"][k][1])
    values = np.full(y.shape, np.nan)
    for m in range(12):
        want = np.isnan(y[:, m])
        values[:, m] = predict(y[:, m], x[:, :, m], np.ones(len(y), bool), want, rain)[best]
    return out | {"best": best, "values": values, "hidden": hidden[best], "usual": usual}


def saturation(temp):
    """Vapour pressure of saturated air in kPa (FAO-56, equation 11)."""
    return 0.6108 * np.exp(17.27 * temp / (temp + 237.3))


def through_vapour(y: np.ndarray, temp: np.ndarray, vapour: dict, warm: dict | None) -> dict:
    """Humidity from the estimated vapour pressure. The hidden values use the temperature hidden
    in the same years, as in a gap without the thermometer: the error is the larger one."""
    out = {"near": vapour["near"], "tested": {}, "best": None, "values": None}
    if not vapour["best"] or not warm or not warm["best"]:
        return out
    usual = np.full(y.shape, np.nan)
    for a in range(0, len(y), BLOCK):
        rest = np.delete(y, slice(a, a + BLOCK), 0)
        n = (~np.isnan(rest)).sum(0)
        usual[a:a + BLOCK] = np.where(n >= YEARS, np.nansum(rest, 0) / np.maximum(n, 1), np.nan)
    got = np.minimum(100 * vapour["hidden"] / saturation(warm["hidden"]), 100)
    same = ~np.isnan(y) & ~np.isnan(got) & ~np.isnan(usual)
    if same.sum() < TESTED:
        return out
    best = f"vapour {vapour['best']}"
    t = np.where(np.isnan(temp), warm["values"], temp)
    return out | {"best": best, "tested": {best: (int(same.sum()), *scores(y[same], got[same], usual[same]))},
                  "values": np.where(np.isnan(y), np.minimum(100 * vapour["values"] / saturation(t), 100), np.nan)}


def gamma_cdf(a: float, x: float) -> float:
    """Regularized lower incomplete gamma function, by series or continued fraction."""
    if x <= 0:
        return 0.0
    scale = math.exp(-x + a * math.log(x) - math.lgamma(a))
    if x < a + 1:
        term = total = 1 / a
        n = a
        while abs(term) > abs(total) * 1e-12:
            n += 1
            term *= x / n
            total += term
        return total * scale
    b = x + 1 - a
    c, d = 1e300, 1 / b
    h = d
    for i in range(1, 500):
        an = -i * (i - a)
        b += 2
        d = 1 / (an * d + b or 1e-300)
        c = b + an / c or 1e-300
        h *= d * c
        if abs(d * c - 1) < 1e-12:
            break
    return 1 - scale * h


def spi(rain: np.ndarray, months: int) -> np.ndarray:
    """SPI of each month of a series that starts in January; NaN with a month missing."""
    total = np.full(len(rain), np.nan)
    if len(rain) >= months:
        total[months - 1:] = np.lib.stride_tricks.sliding_window_view(rain, months).sum(1)
    out = np.full(len(rain), np.nan)
    for m in range(12):
        at = np.arange(m, len(rain), 12)
        at = at[~np.isnan(total[at])]
        wet = total[at][total[at] > 0]
        if len(at) < SPI_YEARS or len(wet) < 10:
            continue
        zero = 1 - len(wet) / len(at)
        a = math.log(wet.mean()) - np.log(wet).mean()
        if a <= 0:
            continue
        shape = (1 + math.sqrt(1 + 4 * a / 3)) / (4 * a)
        for t in at:
            # A month without rain gets the middle of the probability of zero
            p = zero + (1 - zero) * gamma_cdf(shape, total[t] * shape / wet.mean()) if total[t] > 0 else zero / 2
            out[t] = statistics.NormalDist().inv_cdf(min(max(p, 0.00135), 0.99865))
    return out


def nearest(stations: list[dict], i: int, limit: float) -> list[int]:
    a, b = float(stations[i]["lat"]), float(stations[i]["lon"])
    d = [(111.2 * math.hypot(float(s["lat"]) - a, (float(s["lon"]) - b) * math.cos(math.radians(a))), j) for j, s in enumerate(stations)]
    return [j for km, j in sorted(d) if j != i and km <= limit]


def run(folder: Path, only_check: bool) -> list[dict]:
    stations, data, least = load(folder)
    jobs, args = [], []
    data["vapour"] = data["humidity"] / 100 * saturation(data["temp"])
    for v in (*VARIABLES, "vapour"):
        years = (~np.isnan(data[v])).any(2)
        for i in range(len(stations)):
            if years[i].sum() < YEARS:
                continue
            near = [j for j in nearest(stations, i, KM[v]) if (years[i] & years[j]).sum() >= YEARS][:CANDIDATES]
            if near:
                jobs.append((v, i, near))
                args.append((data[v][i], data[v][near], v == "rain"))
    with ProcessPoolExecutor(6) as pool:
        found = list(pool.map(one, args, chunksize=4))
    by = {(v, i): (near, f) for (v, i, near), f in zip(jobs, found)}
    for i in [i for v, i in by if v == "vapour"]:
        near, f = by.pop(("vapour", i))
        new = through_vapour(data["humidity"][i], data["temp"][i], f, by.get(("temp", i), (None, None))[1])
        old = by.get(("humidity", i), (None, {"best": None}))[1]
        if new["best"] and (not old["best"] or new["tested"][new["best"]][1] < old["tested"][old["best"]][1]):
            by["humidity", i] = near, new
    jobs, found = [(v, i, near) for (v, i), (near, _) in by.items()], [f for _, f in by.values()]
    if only_check:
        return [{"variable": v, "id": stations[i]["id"], **f} for (v, i, _), f in zip(jobs, found)]
    report, filled = [], {}
    for (v, i, near), f in zip(jobs, found):
        if not f["best"]:
            continue
        n, rmse, bias, skill, spread = f["tested"][f["best"]]
        accepted = skill >= SKILL[v]
        have = np.flatnonzero((~np.isnan(data[v][i])).any(1))
        values = f["values"]
        # Only between the first and the last year of the station: nothing before or after it existed
        inside = np.zeros(values.shape, bool)
        inside[have[0]:have[-1] + 1] = True
        first, last = (np.flatnonzero(~np.isnan(data[v][i]).reshape(-1))[k] for k in (0, -1))
        flat = np.arange(values.size).reshape(values.shape)
        use = inside & (flat > first) & (flat < last) & ~np.isnan(values)
        if accepted:
            filled.setdefault(i, {})[v] = np.where(use, np.maximum(values, least[i]) if v == "rain" else values, np.nan)
        name = f["best"].replace("simple", NAMES["rain" if v == "rain" else "temp", "simple"])
        report.append((stations[i]["id"], v, name, n, f"{rmse:.2f}", f"{bias:.2f}", f"{skill:.2f}", f"{spread:.2f}", int(accepted), int(use.sum()) if accepted else 0, " ".join(stations[near[k]]["id"] for k in f["near"])))
    (folder / "completed").mkdir(exist_ok=True)
    for i, new in filled.items():
        rows = []
        for y in range(LAST - FIRST):
            for m in range(12):
                cells, any_ = [], False
                for v in VARIABLES:
                    a, b = data[v][i, y, m], new[v][y, m] if v in new else np.nan
                    any_ |= not (np.isnan(a) and np.isnan(b))
                    cells += [f"{a:.1f}", 0] if not np.isnan(a) else [f"{b:.1f}", 1] if not np.isnan(b) else ["", ""]
                if any_:
                    rows.append((f"{y + FIRST}-{m + 1:02}", *cells))
        (folder / f"completed/{stations[i]['id']}.csv").write_bytes(to_csv(SERIES, rows))
    (folder / "drought").mkdir(exist_ok=True)
    for i, s in enumerate(stations):
        own = data["rain"][i].reshape(-1)
        new = filled.get(i, {}).get("rain", np.full((LAST - FIRST, 12), np.nan)).reshape(-1)
        rain, guess = np.where(np.isnan(own), new, own), np.isnan(own) & ~np.isnan(new)
        index = [spi(rain, n) for n in SCALES]
        rows = [(f"{FIRST + t // 12}-{t % 12 + 1:02}", *("" if np.isnan(x[t]) else f"{x[t] + 0:.2f}" for x in index), int(guess[max(0, t - 11):t + 1].sum()))
                for t in range(len(rain)) if not all(np.isnan(x[t]) for x in index)]
        if rows:
            (folder / f"drought/{s['id']}.csv").write_bytes(to_csv(DROUGHT, rows))
    (folder / "completed/methods.csv").write_bytes(to_csv(REPORT, report))
    print(f"ok completed: {len(filled)} stations, {sum(r[9] for r in report)} months estimated")
    return report


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("history", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    found = run(a.history, a.check)
    if a.check:
        for v in VARIABLES:
            mine = [f for f in found if f["variable"] == v]
            tested = [f for f in mine if f["tested"]]
            print(f"{v}: {len(mine)} stations with neighbours, {len(tested)} tested")
            for m in METHODS if tested else ():
                s = np.array([f["tested"][m] for f in tested if m in f["tested"]])
                q = np.percentile(s[:, 1:], (25, 50, 75), axis=0)
                print(f"  {m:11} rmse {q[1, 0]:.2f} ({q[0, 0]:.2f} to {q[2, 0]:.2f})  bias {q[1, 1]:+.2f}  skill {q[1, 2]:.2f} ({q[0, 2]:.2f} to {q[2, 2]:.2f})  "
                      f"spread {q[1, 3]:.2f}  best at {sum(f['best'] == m for f in tested)}")
            if tested:
                k = np.array([f["tested"][f["best"]][3] for f in tested])
                print("  best formula, stations with skill of at least:", {t: int((k >= t).sum()) for t in (0.5, 0.6, 0.7, 0.8, 0.9)})
    return 0


if __name__ == "__main__":
    sys.exit(main())
