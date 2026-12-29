#!/usr/bin/env python3
"""Daily, monthly and annual series of each station, with marked gap filling.

Reads the raw observations in data/stations, which it never changes, and writes derived
files to data/series. All of them can be deleted and built again.

Usage:
    python scripts/series.py update  [--data DIR]            # days closed since the last run
    python scripts/series.py rebuild [--data DIR]            # everything, after a change of the rules
    python scripts/series.py check   [--data DIR] [--overlap H]  # hide known values, fill them, report the error

Rules (README, "Time series", explains the choice)
- Short gap: up to 3 missing hours of temperature or mean wind, with a value on both
  sides, are interpolated in a straight line ("interpolated").
- Longer gap: 4 to 12 missing hours of temperature are taken from neighbouring stations
  ("neighbours"), only with enough hours in common and a small error at known hours.
- Values that fail the tests of scripts/quality.py count as missing.
- Everything else stays empty. Rain is never filled.
- A daily mean needs 24 hours after filling, at least 18 of them measured.
- A monthly mean needs at most 10 missing days and fewer than 5 in a row (WMO-No. 1203).
  An annual mean needs its 12 months.
- Rain is the sum of the measured hours, with their number: it is a total only if no
  hour is missing, and a lower limit otherwise.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import datetime as dt
import gzip
import math
import statistics
import sys
from pathlib import Path

import quality
from archive import read_csv, to_csv, write_atomic

FIELDS = {"temp": "temperatura", "wind": "intensidadeVento", "rain": "precAcumulada"}
# Outside these limits a value is a sensor error (same limits as site/js/extremes.js)
PLAUSIBLE = {"temp": (-20, 50), "wind": (0, 200 / 3.6), "rain": (0, 150)}

INTERPOLATE_MAX = 3      # hours
NEIGHBOUR_MAX = 12       # hours: a gap across midnight can still leave 18 h in both days
NEIGHBOUR_KM = 50
NEIGHBOURS = (3, 5)      # fewest and most stations used
OVERLAP = 240            # hours in common with each neighbour, 10 full days
WINDOW = 30              # days before the gap in which hours in common are counted
RMSE_MAX = 1.5           # °C at known hours: must be better than interpolating over 6 h
MEASURED_MIN = 18        # measured hours in a daily mean
MISSING_DAYS_MAX = 10    # in a monthly mean
MISSING_RUN_MAX = 4

DAILY = ("date", "temp", "tmin", "tmax", "n_temp", "filled_temp",
         "rain", "n_rain", "wind", "wind_max", "n_wind", "filled_wind")
OPEN = ("idEstacao", *DAILY)
FILLED = ("time", "idEstacao", "variable", "value", "method", "hours_in_common", "rmse")
PERIOD = ("period", "temp", "tmin", "tmax", "days_temp", "filled_temp", "rain", "n_rain", "wind", "days_wind", "filled_wind")
DAYS = ("date", "hours_without_data", "stations", "stations_temp", "stations_rain_complete", "stations_wind",
        "filled_interpolated", "filled_neighbours")

EPOCH = dt.date(1970, 1, 1)


def first_hour(day: str) -> int:
    """Hours from 1970 to 00:00 UTC of a day."""
    return (dt.date.fromisoformat(day) - EPOCH).days * 24


def shift(day: str, n: int) -> str:
    return (dt.date.fromisoformat(day) + dt.timedelta(days=n)).isoformat()


# ------------------------------------------------------------------- raw data

class Raw:
    """Hourly values of the days in memory: values[field][station][hour]."""

    def __init__(self, data: Path):
        self.data, self.days = data, {}
        self.values = {f: {} for f in FIELDS}
        self.position = {r["idEstacao"]: (float(r["lon"]), float(r["lat"]))
                         for r in read_csv(data / "stations" / "stations.csv")}
        self.near_cache: dict[str, list[str]] = {}
        self.height = quality.elevations()
        self.source = {f: {} for f in FIELDS}  # as observed; `values` has only what passed the tests
        self.impossible: dict[str, list[tuple]] = {}
        self.flags: dict[str, list[tuple]] = {}
        self.tested: dict[str, tuple] = {}

    def closed(self) -> list[str]:
        return sorted(p.name[:10] for p in (self.data / "stations").glob("[0-9]*/*.csv.gz"))

    def open(self) -> list[str]:
        return sorted(p.stem for p in (self.data / "stations" / "open").glob("*.csv"))

    def read(self, day: str) -> list[dict]:
        path = self.data / "stations" / day[:4] / f"{day}.csv.gz"
        if path.exists():
            with gzip.open(path, "rt", encoding="utf-8", newline="") as f:
                return list(csv.DictReader(f))
        return read_csv(self.data / "stations" / "open" / f"{day}.csv")

    def load(self, first: str, last: str) -> None:
        """Keep exactly the days from first to last in memory."""
        for day in [d for d in self.days if not first <= d <= last]:
            h0 = first_hour(day)
            for field in FIELDS:
                for sid in self.days[day]:
                    for h in range(h0, h0 + 24):
                        self.values[field].get(sid, {}).pop(h, None)
                        self.source[field].get(sid, {}).pop(h, None)
            for table in (self.days, self.impossible, self.flags, self.tested):
                table.pop(day, None)
        day = first
        while day <= last:
            if day not in self.days:
                rows, h0, wrong = self.read(day), first_hour(day), {}
                for r in rows:  # file order: the last revision of an hour wins
                    h = h0 + int(r["time"][11:13])
                    for field, column in FIELDS.items():
                        sid = r["idEstacao"]
                        series = self.source[field].setdefault(sid, {})
                        lo, hi = PLAUSIBLE[field]
                        if r[column] != "" and lo <= float(r[column]) <= hi:
                            series[h] = float(r[column])
                            wrong.pop((h, sid, field), None)
                        else:
                            series.pop(h, None)
                            if r[column] != "":
                                v = float(r[column])
                                wrong[h, sid, field] = (h, sid, field, v, "range", "excluded", lo if v < lo else hi)
                            else:
                                wrong.pop((h, sid, field), None)
                self.impossible[day] = list(wrong.values())
                self.days[day] = {r["idEstacao"] for r in rows}
            day = shift(day, 1)
        self.test()

    def test(self) -> None:
        """Test the days in memory that are new, or that have a new day before or after."""
        for day in sorted(self.days):
            beside = (shift(day, -1) in self.days, shift(day, 1) in self.days)
            if self.tested.get(day) == beside:
                continue
            h0 = first_hour(day)
            flags = self.flags[day] = self.impossible[day] + quality.day_flags(self.source, self.near, self.height, h0)
            out = {(h, sid, field) for h, sid, field, _, _, action, _ in flags if action == "excluded"}
            for field in FIELDS:
                for sid in self.days[day]:
                    seen, kept = self.source[field].get(sid, {}), self.values[field].setdefault(sid, {})
                    for h in range(h0, h0 + 24):
                        if h in seen and (h, sid, field) not in out:
                            kept[h] = seen[h]
                        else:
                            kept.pop(h, None)
            self.tested[day] = beside

    def near(self, sid: str) -> list[str]:
        """Other stations within NEIGHBOUR_KM, closest first."""
        if sid not in self.near_cache:
            out = []
            if sid in self.position:
                x, y = self.position[sid]
                for other, (a, b) in self.position.items():
                    km = 111.2 * math.hypot(b - y, (a - x) * math.cos(math.radians((b + y) / 2)))
                    if other != sid and km <= NEIGHBOUR_KM:
                        out.append((km, other))
            self.near_cache[sid] = [s for _, s in sorted(out)]
        return self.near_cache[sid]


# --------------------------------------------------------------------- filling

def gap(series: dict, h: int, limit: int) -> tuple[int, int] | None:
    """First and last missing hour around h, or None if longer than limit or without ends."""
    a = b = h
    while a - 1 not in series:
        a -= 1
        if b - a >= limit:
            return None
    while b + 1 not in series:
        b += 1
        if b - a >= limit:
            return None
    return a, b


def neighbours(raw: Raw, sid: str, hours: list[int], overlap: int = OVERLAP):
    """Temperature at the given hours from the stations around, or None.

    Each neighbour is corrected by its mean difference to the station at the same time of
    the day (1 h more or less) over the hours in common, and the median is used. Returns
    ({hour: value}, hours in common, error of the same procedure at known hours).
    """
    values = raw.values["temp"]
    own, skip = values.get(sid, {}), set(hours)
    since, until = min(hours) - WINDOW * 24, max(hours) + 24
    known = [h for h in own if since <= h <= until and h not in skip]
    used = []  # (values, correction by hour of the day, hours in common)
    for other in raw.near(sid):
        theirs = values.get(other, {})
        common = [h for h in known if h in theirs]
        if len(common) < overlap:
            continue
        by_hour = {}
        for h in common:
            for k in (h - 1, h, h + 1):
                by_hour.setdefault(k % 24, []).append(own[h] - theirs[h])
        used.append((theirs, {k: statistics.fmean(v) for k, v in by_hour.items() if len(v) >= overlap / 12}, len(common)))
        if len(used) == NEIGHBOURS[1]:
            break

    def estimate(h):
        v = [s[h] + fix[h % 24] for s, fix, _ in used if h in s and h % 24 in fix]
        return statistics.median(v) if len(v) >= NEIGHBOURS[0] else None

    errors = [e - own[h] for h in known if (e := estimate(h)) is not None]
    if len(errors) < overlap:
        return None
    out = {h: e for h in hours if (e := estimate(h)) is not None}
    return out, min(n for *_, n in used), math.sqrt(statistics.fmean(x * x for x in errors))


def fill(raw: Raw, field: str, sid: str, h0: int) -> dict[int, tuple]:
    """Filled hours of the day that starts at h0: {hour: (value, method, hours in common, rmse)}."""
    series, out = raw.values[field].get(sid, {}), {}
    if field == "rain" or not any(h in series for h in range(h0, h0 + 24)):
        return out
    for h in range(h0, h0 + 24):
        if h in series or h in out:
            continue
        ends = gap(series, h, NEIGHBOUR_MAX if field == "temp" else INTERPOLATE_MAX)
        if not ends:
            continue
        a, b = ends
        if b - a < INTERPOLATE_MAX:
            v0, v1 = series[a - 1], series[b + 1]
            for k in range(a, b + 1):
                out[k] = (v0 + (v1 - v0) * (k - a + 1) / (b - a + 2), "interpolated", "", "")
        else:
            found = neighbours(raw, sid, list(range(a, b + 1)))
            if found and found[2] <= RMSE_MAX:
                for k, v in found[0].items():
                    out[k] = (v, "neighbours", found[1], round(found[2], 2))
    return {h: v for h, v in out.items() if h0 <= h < h0 + 24}


# --------------------------------------------------------------------- summary

def daily(raw: Raw, day: str) -> tuple[dict[str, tuple], list[tuple]]:
    """Daily row of every station that reported, and the hours filled."""
    h0, rows, filled = first_hour(day), {}, []
    for sid in sorted(raw.days.get(day, ())):
        got = {f: {h: v for h in range(h0, h0 + 24) if (v := raw.values[f].get(sid, {}).get(h)) is not None}
               for f in FIELDS}
        added = {f: fill(raw, f, sid, h0) for f in ("temp", "wind")}
        mean = {}
        for f in added:
            for h, (v, *how) in sorted(added[f].items()):
                filled.append((f"{day}T{h - h0:02}:00", sid, f, round(v, 1), *how))
            whole = len(got[f]) >= MEASURED_MIN and len(got[f]) + len(added[f]) == 24
            mean[f] = round(statistics.fmean([*got[f].values(), *(v[0] for v in added[f].values())]), 1) if whole else ""
        t, w, r = got["temp"].values(), got["wind"].values(), got["rain"].values()
        ok_t, ok_w = mean["temp"] != "", mean["wind"] != ""
        rows[sid] = (day, mean["temp"], min(t) if ok_t else "", max(t) if ok_t else "", len(t), len(added["temp"]),
                     round(sum(r), 1) if r else "", len(r), mean["wind"], max(w) if ok_w else "", len(w), len(added["wind"]))
    return rows, filled


def flag_rows(raw: Raw, day: str) -> list[tuple]:
    h0 = first_hour(day)
    return [(f"{day}T{h - h0:02}:00", *rest) for h, *rest in raw.flags.get(day, [])]


def mean_of(rows: list[dict], column: str):
    v = [float(r[column]) for r in rows if r[column] != ""]
    return round(statistics.fmean(v), 1) if v else ""


def month_row(period: str, rows: list[dict]) -> tuple:
    """Monthly values of a station from its daily rows."""
    days = calendar.monthrange(int(period[:4]), int(period[5:]))[1]
    by_day = {int(r["date"][8:]): r for r in rows}

    def enough(column):
        missing = run = longest = 0
        for d in range(1, days + 1):
            run = 0 if by_day.get(d, {}).get(column, "") != "" else run + 1
            missing, longest = missing + (run > 0), max(longest, run)
        return missing <= MISSING_DAYS_MAX and longest <= MISSING_RUN_MAX

    count = lambda c: sum(r[c] != "" for r in rows)
    hours = lambda c: sum(int(r[f"filled_{c}"]) for r in rows if r[c] != "")
    t, w = enough("temp"), enough("wind")
    rain = [float(r["rain"]) for r in rows if r["rain"] != ""]
    return (period, *(mean_of(rows, c) if t else "" for c in ("temp", "tmin", "tmax")), count("temp"), hours("temp"),
            round(sum(rain), 1) if rain else "", sum(int(r["n_rain"]) for r in rows),
            mean_of(rows, "wind") if w else "", count("wind"), hours("wind"))


def year_row(year: str, months: list[dict]) -> tuple:
    """Annual values of a station from its monthly rows."""
    whole = lambda c: len(months) == 12 and all(r[c] != "" for r in months)
    rain = [float(r["rain"]) for r in months if r["rain"] != ""]
    total = lambda c: sum(int(r[c]) for r in months)
    return (year, *(mean_of(months, c) if whole(c) else "" for c in ("temp", "tmin", "tmax")), total("days_temp"), total("filled_temp"),
            round(sum(rain), 1) if rain else "", total("n_rain"),
            mean_of(months, "wind") if whole("wind") else "", total("days_wind"), total("filled_wind"))


# --------------------------------------------------------------------- writing

def save(path: Path, header: tuple, rows: list) -> None:
    """Write a table only when it changes."""
    content = to_csv(header, rows)
    if not path.exists() or path.read_bytes() != content:
        write_atomic(path, content)


def merge(path: Path, header: tuple, rows: list[tuple], replaced) -> None:
    """Replace the rows for which replaced(row) is true, and keep the table sorted."""
    old = [tuple(r[k] for k in header) for r in read_csv(path)]
    save(path, header, sorted([r for r in old if not replaced(r)] + rows, key=lambda r: tuple(map(str, r))))


def update(data: Path, everything: bool = False) -> list[str]:
    """Process the closed days that are missing, then the open ones. Return the closed days done."""
    raw, out = Raw(data), data / "series"
    closed = raw.closed()
    done = set() if everything else {r["date"] for r in read_csv(out / "days.csv")}
    todo = [d for d in closed if d not in done]
    by_station: dict[tuple, list[tuple]] = {}
    filled: dict[str, list[tuple]] = {}
    flagged: dict[str, list[tuple]] = {}
    log = []
    for day in todo:
        raw.load(shift(day, -WINDOW - 1), shift(day, 1))
        rows, hours = daily(raw, day)
        for sid, row in rows.items():
            by_station.setdefault((day[:4], sid), []).append(row)
        filled.setdefault(day[:7], []).extend(hours)
        flagged.setdefault(day[:7], []).extend(flag_rows(raw, day))
        h0, method = first_hour(day), [x[4] for x in hours]
        silent = sum(not any(h in s for f in FIELDS for s in raw.values[f].values()) for h in range(h0, h0 + 24))
        log.append((day, silent, len(rows), sum(r[1] != "" for r in rows.values()), sum(r[7] == 24 for r in rows.values()),
                    sum(r[8] != "" for r in rows.values()), method.count("interpolated"), method.count("neighbours")))
    new = set(todo)
    for (year, sid), rows in by_station.items():
        merge(out / "daily" / year / f"{sid}.csv", DAILY, rows, lambda r: r[0] in new)
    for month, rows in filled.items():
        merge(out / "filled" / f"{month}.csv", FILLED, rows, lambda r: r[0][:10] in new)
    for month, rows in flagged.items():
        merge(out / "quality" / f"{month}.csv", quality.HEADER, rows, lambda r: r[0][:10] in new)
    if todo:
        # The month before is looked at again: its last day may be missing from the archive.
        touched = {d[:7] for d in todo} | {shift(d[:7] + "-01", -1)[:7] for d in todo}
        periods(out, {m for m in touched if closed[-1] >= f"{m}-{calendar.monthrange(int(m[:4]), int(m[5:]))[1]}"})

    rows, flags = [], []
    for day in raw.open():
        raw.load(shift(day, -WINDOW - 1), shift(day, 1))
        rows += [(sid, *r) for sid, r in daily(raw, day)[0].items()]
        flags += flag_rows(raw, day)
    save(out / "open.csv", OPEN, sorted(rows))
    save(out / "quality" / "open.csv", quality.HEADER, sorted(flags, key=lambda r: r[:3]))
    if todo:  # last: if anything above fails, the next run does these days again
        merge(out / "days.csv", DAYS, log, lambda r: r[0] in new)
    return todo


def periods(out: Path, months: set[str]) -> None:
    """Write the rows of the finished months, and of the years that end with them."""
    for year in sorted({m[:4] for m in months}):
        for path in sorted((out / "daily" / year).glob("*.csv")):
            table, target = read_csv(path), out / "periods" / path.name
            rows = [month_row(m, r) for m in sorted(months) if m[:4] == year and (r := [x for x in table if x["date"][:7] == m])]
            if rows:
                merge(target, PERIOD, rows, lambda r: r[0] in months)
            if f"{year}-12" in months and target.exists():
                parts = [r for r in read_csv(target) if len(r["period"]) == 7 and r["period"][:4] == year]
                if parts:
                    merge(target, PERIOD, [year_row(year, parts)], lambda r: r[0] == year)


# ----------------------------------------------------------------------- check

def score(errors: list[float], unit: str) -> str:
    if not errors:
        return "no case with enough data"
    size = sorted(abs(e) for e in errors)
    return (f"n={len(size):6}  bias {statistics.fmean(errors):+.2f}  mean abs. {statistics.fmean(size):.2f}  "
            f"RMSE {math.sqrt(statistics.fmean(e * e for e in errors)):.2f}  95 % under {size[int(0.95 * (len(size) - 1))]:.2f} {unit}")


def check(data: Path, overlap: int = OVERLAP) -> dict[str, list[float]]:
    """Hide blocks of known hours in the last 31 days, fill them and compare."""
    raw, out = Raw(data), {}
    days = sorted({*raw.closed(), *raw.open()})[-WINDOW - 1:]
    if not days:
        return out
    raw.load(days[0], days[-1])
    lo, hi = first_hour(days[0]), first_hour(days[-1]) + 24
    for field in ("temp", "wind"):
        for n in (1, 2, 3, 4, 6):
            e = out[f"{field} interpolated {n} h"] = []
            for s in raw.values[field].values():
                for a in range(lo + 1, hi - n):
                    if all(h in s for h in range(a - 1, a + n + 1)):
                        v0, v1 = s[a - 1], s[a + n]
                        e += [v0 + (v1 - v0) * k / (n + 1) - s[a + k - 1] for k in range(1, n + 1)]
        # Daily mean of complete days, with a block hidden: left out, or interpolated
        for n in (3, 6):
            for how in ("left out", "interpolated") if n == 3 else ("left out",):
                e = out[f"{field} daily mean, {n} h {how}"] = []
                for s in raw.values[field].values():
                    for h0 in range(lo, hi, 24):
                        day = [s.get(h) for h in range(h0, h0 + 24)]
                        if None in day:
                            continue
                        for a in range(1, 24 - n):
                            v0, v1 = day[a - 1], day[a + n]
                            new = [v0 + (v1 - v0) * k / (n + 1) for k in range(1, n + 1)] if how == "interpolated" else []
                            e.append(statistics.fmean(day[:a] + new + day[a + n:]) - statistics.fmean(day))
    for n in (6, 12):
        e = out[f"temp neighbours {n} h"] = []
        for sid, s in raw.values["temp"].items():
            for a in range(hi - n, lo, -n * 5 if len(days) > 10 else -n):  # a sample is enough with a long archive
                hours = list(range(a, a + n))
                if all(h in s for h in hours):
                    found = neighbours(raw, sid, hours, overlap)
                    if found and (found[2] <= RMSE_MAX or overlap < OVERLAP):
                        e += [v - s[h] for h, v in found[0].items()]
    print(f"Known values hidden and filled, {days[0]} to {days[-1]} ({len(days)} days)")
    for name, e in out.items():
        print(f"  {name:36} {score(e, '°C' if name.startswith('temp') else 'm/s')}")
    if len(days) < 30:
        print("  Fewer than 30 days: this shows the size of the error in this weather, not in general.")
    if overlap < OVERLAP:
        print(f"  Neighbours tried with {overlap} h in common and no limit of error. The rule needs {OVERLAP} h.")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("action", choices=("update", "rebuild", "check"))
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--overlap", type=int, default=OVERLAP, help="hours in common for the check of neighbours")
    a = ap.parse_args(argv)
    if a.action == "check":
        check(a.data, a.overlap)
    else:
        done = update(a.data, a.action == "rebuild")
        print(f"ok series: {len(done)} closed days" + (f", {done[0]} to {done[-1]}" if done else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
