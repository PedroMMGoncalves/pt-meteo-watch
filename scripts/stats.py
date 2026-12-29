#!/usr/bin/env python3
"""Statistics by day, month and year, of each station and of each area.

Reads data/series, made by scripts/series.py, and writes data/stats. Everything in it can
be deleted and built again.

Usage: python scripts/stats.py [--data DIR] [--areas FILE] [--rebuild]

Areas are the warning areas and three regions: mainland c, Madeira m and Azores a.

| Path in data/stats | Content |
|---|---|
| days/YYYY/YYYY-MM-DD.csv, months/YYYY-MM.csv, years/YYYY.csv | one row per station |
| areas/YYYY-MM.csv | one row per day and area |
| areas/YYYY.csv | one row per month and area, and one for the year |
| stations.csv | newest hour of each station and variable, for the list of silent stations |
| index.json | the periods that exist, and which are still open |

Rules
- A day needs what scripts/series.py asks for; a month or a year the same as there. A period
  that is still open uses the days so far and is marked as open.
- The value of an area is the mean of its stations. It is not the mean of the territory.
- The rain of an area uses only gauges with 22 of each 24 hours. A sum with missing hours is
  a lower limit, and the number of hours goes with it.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import calendar
import datetime as dt
import json
import statistics
import sys
from pathlib import Path

from archive import read_csv, write_atomic
from episodes import region, station_areas
from series import DAILY, MISSING_DAYS_MAX, MISSING_RUN_MAX, Raw, save

STATION = ("idEstacao", "temp", "tmin_mean", "tmax_mean", "days_temp", "tmin", "tmin_day", "tmax", "tmax_day",
           "rain", "rain_hours", "rain_max", "rain_max_day", "wind", "wind_max", "wind_max_day")
AREA = ("period", "area", "stations", "temp", "n_temp", "tmin", "tmin_station", "tmax", "tmax_station",
        "rain", "n_rain", "rain_max", "rain_station", "wind", "n_wind", "wind_max", "wind_station")
NEWEST = ("any", "temp", "rain", "wind", "pressure")
LAST = ("idEstacao", "name", "area", "lon", "lat", "listed", *NEWEST)
RAIN_SHARE = 22 / 24


def number(text: str):
    return None if text in ("", None) else float(text)


def extreme(rows: list[dict], column: str, sign: int) -> tuple:
    """Lowest (sign -1) or highest value and its day; the first day when there are several."""
    v = [(sign * number(r[column]), r["date"]) for r in rows if r[column] != ""]
    if not v:
        return "", ""
    top = max(x for x, _ in v)
    return sign * top, min(d for x, d in v if x == top)


def station_row(sid: str, rows: list[dict], days: int) -> tuple:
    """One station in a period of `days` days, from its daily rows. Means need enough days."""

    def mean(column):
        v = [number(r[column]) for r in rows if r[column] != ""]
        if not v:
            return ""
        if days > 1:  # a month so far, or finished
            there = {int(r["date"][8:]) for r in rows if r[column] != ""}
            missing = run = longest = 0
            for d in range(1, days + 1):
                run = 0 if d in there else run + 1
                missing, longest = missing + (run > 0), max(longest, run)
            if missing > MISSING_DAYS_MAX or longest > MISSING_RUN_MAX:
                return ""
        return round(statistics.fmean(v), 1)

    rain = [number(r["rain"]) for r in rows if r["rain"] != ""]
    n_temp = sum(r["temp"] != "" for r in rows)
    return (sid, mean("temp"), mean("tmin"), mean("tmax"), n_temp, *extreme(rows, "tmin", -1), *extreme(rows, "tmax", 1),
            round(sum(rain), 1) if rain else "", sum(int(r["n_rain"]) for r in rows), *extreme(rows, "rain", 1),
            mean("wind"), *extreme(rows, "wind_max", 1))


def year_row(sid: str, months: list[dict], whole: int) -> tuple:
    """One station in a year, from its monthly rows. Means need every month until now."""
    def mean(column):
        v = [number(r[column]) for r in months if r[column] != ""]
        return round(statistics.fmean(v), 1) if len(v) == whole else ""

    def most(column, sign):
        v = [(sign * number(r[column]), r[f"{column}_day"]) for r in months if r[column] != ""]
        if not v:
            return "", ""
        top = max(x for x, _ in v)
        return sign * top, min(d for x, d in v if x == top)

    rain = [number(r["rain"]) for r in months if r["rain"] != ""]
    return (sid, mean("temp"), mean("tmin_mean"), mean("tmax_mean"), sum(int(r["days_temp"]) for r in months),
            *most("tmin", -1), *most("tmax", 1), round(sum(rain), 1) if rain else "", sum(int(r["rain_hours"]) for r in months),
            *most("rain_max", 1), mean("wind"), *most("wind_max", 1))


def area_rows(period: str, table: list[tuple], areas: dict[str, dict], days: int) -> list[tuple]:
    """Rows of the warning areas and of the three regions for one period."""
    groups: dict[str, list[dict]] = {}
    for row in table:
        r = dict(zip(STATION, row))
        if area := areas.get(r["idEstacao"], {}).get("area"):
            for g in (area, region(area)):
                groups.setdefault(g, []).append(r)
    out = []
    for g, rows in sorted(groups.items()):
        def mean(column, some=rows):
            v = [float(r[column]) for r in some if r[column] != ""]
            return (round(statistics.fmean(v), 1), len(v)) if v else ("", 0)

        def most(column, sign):
            v = [(sign * float(r[column]), r["idEstacao"]) for r in rows if r[column] != ""]
            if not v:
                return "", ""
            x, sid = max(v, key=lambda t: t[0])
            return sign * x, sid
        gauges = [r for r in rows if r["rain"] != "" and r["rain_hours"] >= RAIN_SHARE * 24 * days]
        out.append((period, g, len(rows), *mean("temp"), *most("tmin", -1), *most("tmax", 1),
                    *mean("rain", gauges), *most("rain", 1), *mean("wind"), *most("wind_max", 1)))
    return out


def replace(path: Path, rows: list[tuple], periods: set[str]) -> None:
    old = [tuple(r[k] for k in AREA) for r in read_csv(path)]
    save(path, AREA, sorted([r for r in old if r[0] not in periods] + rows, key=lambda r: r[:2]))


def newest(raw: Raw, areas: dict[str, dict], old: list[dict]) -> list[tuple]:
    """Newest hour with data of every station, from the days still open and the previous file.
    `listed` is 1 while IPMA has the station in its list."""
    last = {r["idEstacao"]: {k: r[k] for k in NEWEST} for r in old}
    columns = {"temp": ("temperatura",), "rain": ("precAcumulada",), "wind": ("intensidadeVento",), "pressure": ("pressao",)}
    columns["any"] = tuple(c for v in list(columns.values()) for c in v) + ("humidade",)
    for day in ([*raw.closed(), *raw.open()] if not old else raw.open()):
        for r in raw.read(day):
            mine = last.setdefault(r["idEstacao"], dict.fromkeys(NEWEST, ""))
            for key, names in columns.items():
                if any(r[n] != "" for n in names):
                    mine[key] = max(mine[key], r["time"])
    for sid in raw.position:
        last.setdefault(sid, dict.fromkeys(NEWEST, ""))
    place: dict[str, dict] = {}
    for r in read_csv(raw.data / "stations" / "stations.csv"):
        if r["idEstacao"] not in place or r["last_seen"] >= place[r["idEstacao"]]["last_seen"]:
            place[r["idEstacao"]] = r
    today = max((r["last_seen"] for r in place.values()), default="")
    return [(sid, r["name"], areas.get(sid, {}).get("area", ""), r["lon"], r["lat"], int(r["last_seen"] == today), *last[sid].values())
            for sid in sorted(last) if (r := place.get(sid))]


def update(data: Path, areas_file: Path, rebuild: bool = False) -> dict:
    raw, out = Raw(data), data / "stats"
    index = {} if rebuild or not (out / "index.json").exists() else json.loads((out / "index.json").read_text("utf-8"))
    areas = station_areas(data, areas_file)
    save(out / "stations.csv", LAST, newest(raw, areas, [] if rebuild else read_csv(out / "stations.csv")))

    # Rows of the open days that already have their mean at most stations: provisional days
    open_rows: dict[str, dict[str, dict]] = {}
    for r in read_csv(data / "series" / "open.csv"):
        open_rows.setdefault(r["date"], {})[r["idEstacao"]] = {k: r[k] for k in DAILY}
    open_rows = {d: t for d, t in open_rows.items() if sum(r["temp"] != "" for r in t.values()) >= len(t) / 2}

    closed = [r["date"] for r in read_csv(data / "series" / "days.csv") if int(r["stations_temp"]) >= int(r["stations"]) / 2]
    done = set(index.get("days", [])) - set(index.get("open", []))
    days = sorted({*closed, *open_rows})
    todo = [d for d in days if d not in done]
    if not todo:
        return index
    tables: dict[str, dict[str, list[dict]]] = {}  # year: station: daily rows, with the open days
    for year in {d[:4] for d in todo}:
        t = tables[year] = {p.stem: read_csv(p) for p in sorted((data / "series" / "daily" / year).glob("*.csv"))}
        for d, rows in open_rows.items():
            if d[:4] == year and d not in closed:
                for sid, r in rows.items():
                    t.setdefault(sid, []).append(r)

    by_month: dict[str, list[tuple]] = {}
    for d in todo:
        table = [station_row(sid, some, 1) for sid, rows in sorted(tables[d[:4]].items()) if (some := [r for r in rows if r["date"] == d])]
        save(out / "days" / d[:4] / f"{d}.csv", STATION, table)
        by_month.setdefault(d[:7], []).extend(area_rows(d, table, areas, 1))
    for month, rows in by_month.items():
        replace(out / "areas" / f"{month}.csv", rows, {r[0] for r in rows})

    still_open = [d for d in days if d not in closed]
    for month in sorted(by_month):
        whole = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
        length = min(whole, int(max(d for d in days if d[:7] == month)[8:]))
        table = [station_row(sid, some, length) for sid, rows in sorted(tables[month[:4]].items()) if (some := [r for r in rows if r["date"][:7] == month])]
        save(out / "months" / f"{month}.csv", STATION, table)
        replace(out / "areas" / f"{month[:4]}.csv", area_rows(month, table, areas, length), {month})
        if length < whole or any(d[:7] == month for d in still_open):
            still_open.append(month)
    months = sorted({*index.get("months", []), *by_month})
    for year in sorted({m[:4] for m in by_month}):
        mine = [m for m in months if m[:4] == year]
        parts: dict[str, list[dict]] = {}
        for m in mine:
            for r in read_csv(out / "months" / f"{m}.csv"):
                parts.setdefault(r["idEstacao"], []).append(r)
        table = [year_row(sid, rows, int(mine[-1][5:])) for sid, rows in sorted(parts.items())]
        save(out / "years" / f"{year}.csv", STATION, table)
        n = (dt.date.fromisoformat(max(d for d in days if d[:4] == year)) - dt.date(int(year), 1, 1)).days + 1
        replace(out / "areas" / f"{year}.csv", area_rows(year, table, areas, n), {year})
        if mine[-1][5:] != "12" or mine[-1] in still_open:
            still_open.append(year)
    index = {"days": sorted({*index.get("days", []), *days}), "months": months,
             "years": sorted({m[:4] for m in months}), "open": sorted(still_open)}
    write_atomic(out / "index.json", (json.dumps(index, separators=(",", ":")) + "\n").encode())
    return index


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--areas", type=Path, default=Path(__file__).resolve().parents[1] / "site" / "data" / "areas.json")
    ap.add_argument("--rebuild", action="store_true")
    a = ap.parse_args(argv)
    index = update(a.data, a.areas, a.rebuild)
    print(f"ok stats: {len(index.get('days', []))} days, open: {', '.join(index.get('open', [])) or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
