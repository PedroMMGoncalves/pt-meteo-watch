"""Quality control of the hourly observations, used by scripts/series.py.

The archive in data/stations is never changed. A value that fails a test is either
"excluded" (left out of every calculation, as if missing) or "suspect" (still used, and
listed for a person to look at). The limits are of this project, not of IPMA.

Tests of one day, each against the station itself or its neighbours within 50 km:
- range:   outside what is possible in Portugal                                excluded
- spike:   one hour far from the hours before and after, not seen around it    excluded
- stuck:   the same value for 12 h while the neighbours changed                excluded
- spatial: temperature far from the neighbours, corrected by altitude          excluded or suspect
- calm:    wind of zero for a whole day while the neighbours had wind          suspect
- dry:     no rain in a whole day while the neighbours had 10 mm or more       suspect
- alone:   20 mm or more in an hour and no rain at any neighbour around it     suspect
"""
from __future__ import annotations

import json
import statistics
from pathlib import Path

ELEVATION = Path(__file__).resolve().parents[1] / "site/data/elevation.json"
LAPSE = 0.0065           # °C per m
LEAST = 4                # neighbours needed for any comparison
MOST = 8                 # closest neighbours used
SPIKE = {"temp": 8, "wind": 15}   # °C and m/s, from both the hour before and the hour after
SPIKE_AROUND = {"temp": 4, "wind": 5}  # the neighbours must have changed less than this
STUCK_HOURS = 12
STUCK_AROUND = {"temp": 3, "wind": 1.5}
SPATIAL = {"suspect": 12, "excluded": 18}  # °C: fog in a valley gave 10.9 on 29 December 2026
CALM_AROUND = 3          # m/s, mean of the day
DRY_AROUND = 10          # mm in the day
ALONE = 20               # mm in one hour

HEADER = ("time", "idEstacao", "variable", "value", "test", "action", "reference")


def elevations(path: Path = ELEVATION) -> dict[str, float]:
    return json.loads(path.read_text("utf-8"))["stations"] if path.exists() else {}


def middle(values: list) -> float | None:
    return statistics.median(values) if len(values) >= LEAST else None


def day_flags(values: dict, near, height: dict, h0: int) -> list[tuple]:
    """Failed tests of the 24 hours from h0: (hour, station, field, value, test, action, reference).

    `values[field][station][hour]` has the hours before and after as well, near(station) the
    neighbours from the closest. `reference` is what the test compared the value with.
    """
    out, bad, day = [], set(), range(h0, h0 + 24)

    def add(h, sid, field, value, test, action, reference):
        if (h, sid, field) not in bad:
            out.append((h, sid, field, value, test, action, round(reference, 1)))
            if action == "excluded":
                bad.add((h, sid, field))

    def around(field, sid):
        table = values[field]
        return [(o, table[o]) for o in near(sid) if o in table][:MOST * 2]

    for field in ("temp", "wind"):
        for sid, s in values[field].items():
            if not any(h in s for h in day):
                continue
            others = around(field, sid)
            for h in day:
                if h not in s or h - 1 not in s or h + 1 not in s:
                    continue
                up, down = s[h] - s[h - 1], s[h] - s[h + 1]
                if up * down <= 0 or min(abs(up), abs(down)) < SPIKE[field]:
                    continue
                moved = middle([abs(o[h] - (o[h - 1] + o[h + 1]) / 2) for _, o in others if all(k in o for k in (h - 1, h, h + 1))][:MOST])
                if moved is not None and moved < SPIKE_AROUND[field]:
                    add(h, sid, field, s[h], "spike", "excluded", (s[h - 1] + s[h + 1]) / 2)
            h = h0
            while h < h0 + 24:
                if h not in s:
                    h += 1
                    continue
                a = b = h
                while s.get(a - 1) == s[h]:
                    a -= 1
                while s.get(b + 1) == s[h]:
                    b += 1
                if b - a + 1 >= STUCK_HOURS and not (field == "wind" and s[h] == 0):
                    spread = middle([max(v) - min(v) for _, o in others
                                     if len(v := [o[k] for k in range(a, b + 1) if k in o]) >= (b - a + 1) / 2][:MOST])
                    if spread is not None and spread >= STUCK_AROUND[field]:
                        for k in range(max(a, h0), min(b, h0 + 23) + 1):
                            add(k, sid, field, s[k], "stuck", "excluded", spread)
                h = b + 1
            if field == "wind" and all(s.get(h) == 0 for h in day):
                wind = middle([statistics.fmean(v) for _, o in others if len(v := [o[h] for h in day if h in o]) >= 18][:MOST])
                if wind is not None and wind >= CALM_AROUND:
                    add(h0, sid, field, 0, "calm", "suspect", wind)

    for sid, s in values["temp"].items():
        if sid not in height:
            continue
        others = [(o, t) for o, t in around("temp", sid) if o in height]
        for h in day:
            if h not in s:
                continue
            level = middle([t[h] + (height[o] - height[sid]) * LAPSE for o, t in others if h in t and (h, o, "temp") not in bad][:MOST])
            if level is not None and abs(s[h] - level) >= SPATIAL["suspect"]:
                add(h, sid, "temp", s[h], "spatial", "excluded" if abs(s[h] - level) >= SPATIAL["excluded"] else "suspect", level)

    for sid, s in values["rain"].items():
        got = [s[h] for h in day if h in s]
        if not got:
            continue
        others = around("rain", sid)
        if len(got) == 24 and not any(got):
            rain = middle([sum(v) for _, o in others if len(v := [o[h] for h in day if h in o]) >= 22][:MOST])
            if rain is not None and rain >= DRY_AROUND:
                add(h0, sid, "rain", 0, "dry", "suspect", rain)
        for h in day:
            if s.get(h, 0) >= ALONE:
                rain = [sum(v) for _, o in others if len(v := [o[k] for k in (h - 1, h, h + 1) if k in o]) == 3][:MOST]
                if len(rain) >= LEAST and not any(rain):
                    add(h, sid, "rain", s[h], "alone", "suspect", 0)
    return out
