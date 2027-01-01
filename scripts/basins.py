#!/usr/bin/env python3
"""Forecast rain of each river basin, as the mean of points inside it.

Usage:
    python scripts/basins.py [--data DIR] [--force]    # every 3 h

Writes DIR/basins/latest.json, without history. For each basin of site/data/basins/index.json:
    h24, h48, h72    [mm, start]: the most rain in any 24, 48 or 72 h of the next 5 days, and the hours from
                     `from` to the start of that period

It gives no level of risk. The page compares the values with the rain that each basin gets once in 10
and once in 50 years on average, which is in site/data/basins/index.json.

Source: ICON of DWD via Open-Meteo (CC BY 4.0).
Dependencies: Python >= 3.11, standard library only.

Methodological limits
- The points are about 5 km apart in small basins and further apart in large ones: the mean can miss a storm.
- The model can give less rain than falls on mountains.
- A period with an hour without values is left out, never counted as zero.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import urllib.parse
from pathlib import Path

from archive import ERRORS, SourceError, describe, fetch, iso, log_run, write_atomic
from keep import due

INDEX = Path(__file__).resolve().parents[1] / "site" / "data" / "basins" / "index.json"
URL = "https://api.open-meteo.com/v1/forecast"
CHUNK, HOURS, WINDOWS = 100, 120, (24, 48, 72)
INTERVAL = dt.timedelta(hours=2, minutes=45)


def rain(points: list[list[float]], start: dt.datetime, get) -> list[list]:
    """Rain of each hour at each point, mm. Rain at a given time fell in the hour before it."""
    first, last, out = start + dt.timedelta(hours=1), start + dt.timedelta(hours=HOURS), []
    for i in range(0, len(points), CHUNK):
        part = points[i:i + CHUNK]
        query = urllib.parse.urlencode({"latitude": ",".join(str(p[0]) for p in part), "longitude": ",".join(str(p[1]) for p in part),
                                        "hourly": "precipitation", "models": "icon_seamless", "timezone": "GMT",
                                        "start_hour": f"{first:%Y-%m-%dT%H:00}", "end_hour": f"{last:%Y-%m-%dT%H:00}"}, safe=",:")
        answer = get(f"{URL}?{query}")[0]
        answer = answer if isinstance(answer, list) else [answer]
        if len(answer) != len(part):
            raise SourceError(f"basins: {len(answer)} answers for {len(part)} points")
        for a in answer:
            if len(a["hourly"]["precipitation"]) != HOURS or a["hourly"]["time"][0] != f"{first:%Y-%m-%dT%H:00}":
                raise SourceError("basins: other hours than those asked for")
            out.append(a["hourly"]["precipitation"])
    return out


def mean(rows: list[list]) -> list:
    """Mean of each hour; empty when a point has no value."""
    return [None if None in h else sum(h) / len(h) for h in zip(*rows)]


def most(hours: list, n: int) -> list | None:
    """[mm, start] of the n hours in a row with the most rain; the first of equal periods."""
    best = None
    for i in range(len(hours) - n + 1):
        part = hours[i:i + n]
        if None not in part and (best is None or sum(part) > best[0] + 1e-9):
            best = [sum(part), i]
    return best and [round(best[0], 1), best[1]]


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    basins = json.loads(INDEX.read_text("utf-8"))["list"]
    path = a.data / "basins" / "latest.json"
    known = set(json.loads(path.read_text("utf-8"))["basins"]) if path.exists() else set()
    # A new basin is read in the next run
    if not a.force and {b["key"] for b in basins} <= known and not due(a.data, "basins", now, INTERVAL):
        print("basins: not due")
        return 0
    start = now.replace(minute=0, second=0, microsecond=0)
    try:
        rows = rain([p for b in basins for p in b["at"]], start, get)
        out, i = {}, 0
        for b in basins:
            hours = mean(rows[i:i + len(b["at"])])
            i += len(b["at"])
            out[b["key"]] = {f"h{n}": v for n in WINDOWS if (v := most(hours, n))}
        if not any(out.values()):
            raise SourceError("basins: forecast without values")
    except ERRORS as e:
        log_run(a.data, now, "basins", "error", message=describe(e))
        print(f"FAILED basins: {describe(e)}", file=sys.stderr)
        return 1
    write_atomic(path, (json.dumps({"read_at": iso(now), "from": iso(start), "basins": out}, separators=(",", ":")) + "\n").encode())
    log_run(a.data, now, "basins", "ok", "", len(out), len(out), 1)
    print(f"basins: {len(out)} basins, {len(rows)} points")
    return 0


if __name__ == "__main__":
    sys.exit(main())
