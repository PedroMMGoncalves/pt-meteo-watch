#!/usr/bin/env python3
"""Warnings and the ICON forecast against the stations, day by day.

Usage:
    python scripts/compare.py [--data DIR] [--areas FILE]

Runs after scripts/episodes.py and writes data/comparison:
- days.csv: finished days, with the hours checked and measured.
- unwarned-YYYY.csv: stations that reached a criterion for rain, or for mean wind in the
  Azores, without a warning of that type in force.
- model-YYYY.csv: difference between ICON, 1 to 3 days ahead, and the stations.
- summary.json: what the page shows. The results stay empty until there are enough days.

Methodological limits
- "Not seen at the stations" is not a wrong warning: a station is a point, and rain can fall
  between stations. Neighbouring areas in the same weather are not independent cases.
- The model part verifies ICON, not IPMA. It compares a grid cell of 6.5 to 13 km with a point.
- ICON gives temperature and wind at the hour, and IPMA the mean of the hour that ends then.
  The mean of the two instants around that hour is used, so hour 00 is left out.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import urllib.parse
from pathlib import Path

import episodes as ep
from archive import SourceError, append_csv, fetch, read_csv, write_atomic
from series import Raw

URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
MODEL = "icon_seamless"  # ICON-EU where it exists, ICON global in the Azores
VARIABLES = {"temp": "temperature_2m", "wind": "wind_speed_10m", "rain": "precipitation"}
LEADS = (1, 2, 3)        # days
CHUNK = 100              # stations in one request, two requests a day
RETRY = 10               # days during which a failed day is tried again
DAY_HOURS = 18           # hours checked and measured for a day to count
DAYS_MODEL = 30          # temperature and mean wind
DAYS_SEASON = 182        # one wet season, October to March: rain and warnings
ENOUGH = 0.8             # share of station hours below which "not seen" cannot be said

DAYS = ("date", "hours_checked", "hours_with_data", "stations")
UNWARNED = ("date", "area", "metric", "warning", "value", "unit", "time", "idEstacao", "station", "level_reached")
ERRORS = ("date", "region", "variable", "lead_days", "n", "bias", "mae", "rmse", "mean_measured")
COMPARED = {"rain_1h": "precipitacao", "rain_6h": "precipitacao", "wind_mean": "vento"}


def day_start(day: str) -> dt.datetime:
    return dt.datetime.fromisoformat(day)


def unwarned(day: str, raw: Raw, stations: dict, found: list, checks: list) -> list[tuple]:
    """Highest value of each area and metric that met a criterion without a warning in force.

    `warning` is "none", or "unknown" if the archive had no recent check in that period.
    """
    first, best = ep.hour_of(day_start(day)), {}
    force: dict[tuple, list] = {}
    for e in found:
        force.setdefault((e.key[0], ep.slug(e.key[1])), []).extend(ep.in_force(e))
    for sid, s in sorted(stations.items()):
        for metric, kind in COMPARED.items():
            lim, n = ep.limits(metric, s["area"]), ep.METRICS[metric][1]
            if not lim:
                continue
            for h, v in ep.values(raw, metric, sid, first - n + 1, first + 23).items():
                if v < lim[0]:
                    continue
                b = dt.datetime(1970, 1, 1) + h * ep.H
                a = b - n * ep.H
                if any(x < b and y > a for x, y, _ in force.get((s["area"], kind), [])):
                    continue
                state = "none" if ep.confirmed(checks, a, b) == b - a else "unknown"
                key = (s["area"], metric, state)
                if key not in best or v > best[key][0]:
                    best[key] = (v, b, sid)
    return [(day, area, metric, state, v, ep.METRICS[metric][2], ep.stamp(t), sid, stations[sid]["name"], ep.reached(v, ep.limits(metric, area)))
            for (area, metric, state), (v, t, sid) in sorted(best.items())]


def ask(day: str, places: list, get=fetch) -> list[dict]:
    """Forecasts of ICON for one day, made 1, 2 and 3 days before each hour."""
    out = []
    for i in range(0, len(places), CHUNK):
        part = places[i:i + CHUNK]
        query = {"latitude": ",".join(str(p[1]) for p in part), "longitude": ",".join(str(p[0]) for p in part),
                 "hourly": ",".join(f"{v}_previous_day{d}" for v in VARIABLES.values() for d in LEADS),
                 "models": MODEL, "wind_speed_unit": "kmh", "timezone": "GMT", "start_date": day, "end_date": day}
        answer, _ = get(f"{URL}?{urllib.parse.urlencode(query, safe=',')}")
        answer = answer if isinstance(answer, list) else [answer]
        if len(answer) != len(part) or any(a.get("hourly", {}).get("time", [None])[0] != f"{day}T00:00" for a in answer):
            raise SourceError("Open-Meteo: unexpected answer")
        out += [a["hourly"] for a in answer]
    return out


def errors(day: str, raw: Raw, stations: dict, forecast: dict) -> list[tuple]:
    """Error of each variable by region and lead time. Rain: totals of days with 24 hours."""
    first, out = ep.hour_of(day_start(day)), []
    for reg in "cma":
        for var, name in VARIABLES.items():
            factor = 3.6 if var == "wind" else 1
            for lead in LEADS:
                pairs = []
                for sid, hourly in forecast.items():
                    if ep.region(stations[sid]["area"]) != reg:
                        continue
                    own, f = raw.values[var].get(sid, {}), hourly[f"{name}_previous_day{lead}"]
                    if var == "rain":
                        if None not in f and all(first + h in own for h in range(24)):
                            pairs.append((sum(f), sum(own[first + h] for h in range(24))))
                    else:
                        pairs += [((f[h - 1] + f[h]) / 2, own[first + h] * factor) for h in range(1, 24)
                                  if first + h in own and f[h] is not None and f[h - 1] is not None]
                n = len(pairs)
                d = [x - y for x, y in pairs]
                out.append((day, reg, var, lead, n, *((round(sum(d) / n, 3), round(sum(map(abs, d)) / n, 3), round((sum(x * x for x in d) / n) ** 0.5, 3),
                                                      round(sum(y for _, y in pairs) / n, 3)) if n else ("",) * 4)))
    return out


def model_summary(rows: list[dict]) -> dict:
    """Errors over all days, by variable and lead time, when there are enough days."""
    days = {v: {r["date"] for r in rows if r["variable"] == v and int(r["n"])} for v in VARIABLES}
    need = {"temp": DAYS_MODEL, "wind": DAYS_MODEL, "rain": DAYS_SEASON}
    out = {}
    for var in VARIABLES:
        results = []
        for lead in LEADS:
            part = [r for r in rows if r["variable"] == var and int(r["lead_days"]) == lead and int(r["n"])]
            n = sum(int(r["n"]) for r in part)
            if not n:
                continue
            mean = lambda k: sum(int(r["n"]) * float(r[k]) for r in part) / n  # noqa: E731
            result = {"lead_days": lead, "n": n, "mean_measured": round(mean("mean_measured"), 2), "bias": round(mean("bias"), 2)}
            if var != "rain":  # rain is only described
                result |= {"mae": round(mean("mae"), 2), "rmse": round((sum(int(r["n"]) * float(r["rmse"]) ** 2 for r in part) / n) ** 0.5, 2)}
            results.append(result)
        out[var] = {"days": len(days[var]), "days_needed": need[var], "first": min(days[var], default=""), "last": max(days[var], default=""),
                    "results": results if len(days[var]) >= need[var] else None}
    return out


def situations(periods: list[tuple]) -> int:
    """Groups of periods that overlap in time, whatever the area: closer to independent cases."""
    n, end = 0, None
    for a, b in sorted(periods):
        if end is None or a > end:
            n += 1
        end = b if end is None else max(end, b)
    return n


def warnings_summary(data: Path, found: list, days: list[dict]) -> dict:
    """Finished warnings by level and by the criterion reached at a station of their area."""
    good = [d for d in days if float(d["hours_checked"]) >= DAY_HOURS and int(d["hours_with_data"]) >= DAY_HOURS]
    out = {"days": len(good), "days_needed": DAYS_SEASON, "results": None}
    if len(good) < DAYS_SEASON:
        return out
    measured: dict[str, list[dict]] = {}
    for path in sorted((data / "episodes" / "measured").glob("*.csv")):
        for r in read_csv(path):
            measured.setdefault(r["id"], []).append(r)
    missed = [r for path in sorted((data / "comparison").glob("unwarned-*.csv")) for r in read_csv(path) if r["warning"] == "none"]
    results = {}
    for kind in ("precipitacao", "vento"):
        table = {level: dict.fromkeys(("red", "orange", "yellow", "none", "insufficient"), 0) for level in ep.LEVELS}
        periods = []
        for e in found:
            force = ep.in_force(e)
            if ep.slug(e.key[1]) != kind or e.outcome not in ("ended", "withdrawn") or not force or (kind == "vento" and ep.region(e.key[0]) != "a"):
                continue
            rows = [r for r in measured.get(e.id, []) if COMPARED.get(r["metric"]) == kind]
            table[ep.NAMES[max(p[2] for p in force)]][verdict(rows)] += 1
            periods.append((force[0][0], force[-1][1]))
        top: dict[tuple, int] = {}
        for r in missed:
            if COMPARED[r["metric"]] == kind:
                key = (r["date"], r["area"])
                top[key] = max(top.get(key, 0), ep.LEVELS[r["level_reached"]])
        results[kind] = {"episodes": table, "situations": situations(periods),
                         "area_days_without_warning": {level: list(top.values()).count(n) for level, n in ep.LEVELS.items()}}
    return out | {"results": results}


def verdict(rows: list[dict]) -> str:
    """Highest criterion reached, "none", or "insufficient" with too few hours to say so."""
    top = max((ep.LEVELS.get(r["level_reached"], 0) for r in rows), default=0)
    if top:
        return ep.NAMES[top]
    present, expected = (sum(int(r[k]) for r in rows) for k in ("hours_present", "hours_expected"))
    seen = rows and all(int(r["stations_with_data"]) for r in rows if r["metric"] != "rain_6h")
    return "none" if seen and expected and present / expected >= ENOUGH else "insufficient"


def main(argv=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--areas", type=Path, default=Path(__file__).resolve().parents[1] / "site" / "data" / "areas.json")
    a = ap.parse_args(argv)
    out, raw, status = a.data / "comparison", Raw(a.data), 0
    done = {r["date"] for r in read_csv(out / "days.csv")}
    closed = raw.closed()
    checks, snaps = ep.read_archive(a.data)
    if not checks:
        return 0
    found, stations = ep.follow(checks, snaps), ep.station_areas(a.data, a.areas)
    for day in [d for d in closed if d not in done]:
        raw.load((day_start(day) - dt.timedelta(days=1)).strftime("%Y-%m-%d"), day)
        first = ep.hour_of(day_start(day))
        path = out / f"unwarned-{day[:4]}.csv"
        if not any(r["date"] == day for r in read_csv(path)):  # safe to repeat after a crash
            if rows := unwarned(day, raw, stations, found, checks):
                append_csv(path, UNWARNED, rows)
        reporting = [sum(first + h in s for s in raw.values["temp"].values()) for h in range(24)]
        start = day_start(day)
        append_csv(out / "days.csv", DAYS, [(day, round(ep.confirmed(checks, start, start + 24 * ep.H) / ep.H, 1),
                                             sum(n >= len(stations) / 2 for n in reporting), max(reporting))])
    days = read_csv(out / "days.csv")
    # The forecast of one day in each run, oldest first
    since = (checks[-1] - dt.timedelta(days=RETRY)).strftime("%Y-%m-%d")
    kept = [r for path in sorted(out.glob("model-*.csv")) for r in read_csv(path)]
    have = {r["date"] for r in kept}
    todo = [d["date"] for d in days if d["date"] >= since and d["date"] not in have and int(d["hours_with_data"]) >= DAY_HOURS]
    if todo:
        day = todo[0]
        raw.load(day, day)
        ids = [i for i in sorted(stations) if i in raw.position and i in raw.days[day]]
        try:
            answer = ask(day, [raw.position[i] for i in ids], get)
            rows = errors(day, raw, stations, dict(zip(ids, answer)))
            append_csv(out / f"model-{day[:4]}.csv", ERRORS, rows)
            kept += [dict(zip(ERRORS, map(str, r))) for r in rows]
            print(f"model against stations: {day}")
        except (SourceError, KeyError, TypeError, IndexError, ValueError) as e:
            print(f"FAILED model {day}: {type(e).__name__}: {e}", file=sys.stderr)
            status = 1  # tried again in the next run
    summary = {"warnings": warnings_summary(a.data, found, days), "model": model_summary(kept)}
    content = (json.dumps(summary, indent=1) + "\n").encode()
    path = out / "summary.json"
    if not path.exists() or path.read_bytes() != content:
        write_atomic(path, content)
    return status


if __name__ == "__main__":
    sys.exit(main())
