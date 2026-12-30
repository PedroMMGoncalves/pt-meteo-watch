#!/usr/bin/env python3
"""Rain to come, rain that fell and burnt area of each mainland municipality, side by side.

Usage:
    python scripts/ground.py [--data DIR] [--force]    # every 3 h

Writes DIR/ground/latest.json, without history. For each municipality:
    rain     forecast rain of each 3 h from `from` on, mm, at the seat of the municipality
    d7, d30  rain of the last 7 and 30 days with data, mm, mean of the municipality; n7, n30: days in the sum
    x7, x30  1 when a rate that cannot happen gives away a broken gauge in those days
    burnt    ha of the burnt perimeters of the last 12 months inside the municipality

It gives no level of risk: the facts are shown together and the reader judges.

Sources: ICON of DWD via Open-Meteo (CC BY 4.0), data/municipal (IPMA) and data/burnt (EFFIS).
Dependencies: Python >= 3.11, standard library only.

Methodological limits
- One point for each municipality: mountains can get more rain than the seat.
- The rain that fell is not a measure of how wet the ground is: soil, slope and season count too.
- Small fires are not in the perimeters.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import urllib.parse
from pathlib import Path

from archive import ERRORS, SourceError, describe, fetch, iso, log_run, read_csv, write_atomic
from keep import due

SITE = Path(__file__).resolve().parents[1] / "site" / "data"
URL = "https://api.open-meteo.com/v1/forecast"
CHUNK, STEP, BLOCKS = 100, 3, 33   # 99 h: 24 h from any time of the page, that ends 72 h ahead
INTERVAL = dt.timedelta(hours=2, minutes=45)
RATE_LIMIT = 300                   # as in site/js/event.js
SAMPLES = 12                       # points across a perimeter, for its share in each municipality


def forecast(towns: list[dict], start: dt.datetime, get) -> dict[str, list]:
    """Rain of each 3 h. An hour without a value makes the block empty, never zero."""
    hours, out = BLOCKS * STEP, {}
    # Rain at a given time fell in the hour before it
    first, last = start + dt.timedelta(hours=1), start + dt.timedelta(hours=hours)
    for i in range(0, len(towns), CHUNK):
        part = towns[i:i + CHUNK]
        query = urllib.parse.urlencode({"latitude": ",".join(str(t["at"][0]) for t in part), "longitude": ",".join(str(t["at"][1]) for t in part),
                                        "hourly": "precipitation", "models": "icon_seamless", "timezone": "GMT",
                                        "start_hour": f"{first:%Y-%m-%dT%H:00}", "end_hour": f"{last:%Y-%m-%dT%H:00}"}, safe=",:")
        answer = get(f"{URL}?{query}")[0]
        answer = answer if isinstance(answer, list) else [answer]
        if len(answer) != len(part):
            raise SourceError(f"ground: {len(answer)} answers for {len(part)} places")
        for town, a in zip(part, answer):
            rain = a["hourly"]["precipitation"]
            if len(rain) != hours or a["hourly"]["time"][0] != f"{first:%Y-%m-%dT%H:00}":
                raise SourceError("ground: other hours than those asked for")
            blocks = [rain[k:k + STEP] for k in range(0, hours, STEP)]
            out[town["code"]] = [None if None in b else round(sum(b), 1) for b in blocks]
    if not any(v is not None for r in out.values() for v in r):
        raise SourceError("ground: forecast without values")
    return out


def fallen(data: Path) -> tuple[str, dict[str, dict]]:
    """Last day with data and the sums of each municipality, from the files of IPMA in the archive."""
    rows: dict[str, dict[str, dict]] = {}
    for path in sorted((data / "municipal").glob("*.csv"))[-2:]:
        for r in read_csv(path):
            if r["rain"] != "":
                rows.setdefault(r["code"], {})[r["date"]] = r
    end = max((d for v in rows.values() for d in v), default="")
    out = {}
    for code, days in rows.items():
        out[code] = {}
        for n in (7, 30):
            since = (dt.date.fromisoformat(end) - dt.timedelta(days=n - 1)).isoformat()
            used = [r for d, r in days.items() if since <= d <= end]
            out[code] |= {f"d{n}": round(sum(float(r["rain"]) for r in used), 1), f"n{n}": len(used)}
            if any(float(r["rate_max"] or 0) > RATE_LIMIT for r in used):
                out[code][f"x{n}"] = 1
    return end, out


def inside(x: float, y: float, rings: list) -> bool:
    """Even-odd rule over all the rings, so that holes are outside."""
    odd = False
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                odd = not odd
    return odd


def burnt(data: Path, shapes: dict[str, list]) -> dict[str, int]:
    """Hectares by municipality: the points of a grid inside each perimeter share its area."""
    boxes = {c: (min(p[0] for r in s for p in r), min(p[1] for r in s for p in r), max(p[0] for r in s for p in r), max(p[1] for r in s for p in r)) for c, s in shapes.items()}
    total: dict[str, float] = {}
    for fire in json.loads((data / "burnt" / "latest.json").read_text("utf-8"))["fires"]:
        if fire["country"] != "PT":
            continue
        rings = [[(lon, lat) for lat, lon in ring] for ring in fire["rings"]]
        xs, ys = [p[0] for r in rings for p in r], [p[1] for r in rings for p in r]
        points = [(x, y) for i in range(SAMPLES) for j in range(SAMPLES)
                  if inside(x := min(xs) + (i + 0.5) * (max(xs) - min(xs)) / SAMPLES, y := min(ys) + (j + 0.5) * (max(ys) - min(ys)) / SAMPLES, rings)]
        points = points or [(sum(xs) / len(xs), sum(ys) / len(ys))]
        for x, y in points:
            code = next((c for c, (a, b, c2, d) in boxes.items() if a <= x <= c2 and b <= y <= d and inside(x, y, shapes[c])), None)
            if code:
                total[code] = total.get(code, 0) + fire["ha"] / len(points)
    return {c: round(v) for c, v in total.items() if v >= 1}


def outlines(path: Path) -> dict[str, list]:
    """{code: rings}, [lon, lat]"""
    out: dict[str, list] = {}
    for f in json.loads(path.read_text("utf-8"))["features"]:
        g = f["geometry"]
        for polygon in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
            out.setdefault(f["properties"]["code"], []).extend(polygon)
    return out


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if not a.force and not due(a.data, "ground", now, INTERVAL):
        print("ground: not due")
        return 0
    start = now.replace(hour=now.hour // STEP * STEP, minute=0, second=0, microsecond=0)
    try:
        towns = [t for t in json.loads((SITE / "towns.json").read_text("utf-8")) if t["code"] < "19"]
        rain = forecast(towns, start, get)
        end, sums = fallen(a.data)
        area = burnt(a.data, outlines(SITE / "municipalities.json"))
        fires = json.loads((a.data / "burnt" / "latest.json").read_text("utf-8"))
    except ERRORS as e:
        log_run(a.data, now, "ground", "error", message=describe(e))
        print(f"FAILED ground: {describe(e)}", file=sys.stderr)
        return 1
    out = {"read_at": iso(now), "from": iso(start), "step": STEP, "fallen_to": end, "burnt_since": fires.get("since", ""),
           "towns": {c: {"rain": r, **sums.get(c, {}), **({"burnt": area[c]} if c in area else {})} for c, r in rain.items()}}
    write_atomic(a.data / "ground" / "latest.json", (json.dumps(out, separators=(",", ":")) + "\n").encode())
    log_run(a.data, now, "ground", "ok", "", len(rain), len(rain), 1)
    print(f"ground: {len(rain)} municipalities, rain to {end}, {len(area)} with burnt area")
    return 0


if __name__ == "__main__":
    sys.exit(main())
