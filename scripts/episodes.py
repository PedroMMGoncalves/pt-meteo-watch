#!/usr/bin/env python3
"""Table of warning episodes, derived from the warning snapshots and the log of checks.

Reads data/warnings, data/runs and data/stations, which it never changes, and writes
data/episodes. Everything there can be deleted and built again (data/episodes/README.md
describes the columns).

Usage:
    python scripts/episodes.py [--data DIR] [--areas FILE] [--rebuild]

What an episode is: the warnings of one type in one area whose periods overlap or are at most
3 h apart, followed from check to check. A warning that moves by more than that is
withdrawn and another episode starts.

Methodological limits
- The archive knows what was published at the time of each check, not when it was issued.
  Every event has the check that first saw it and the check before, which did not.
- A warning present at the first check of the archive has only a minimum lead time.
- A warning that disappears between two checks, with its end also between them, counts as
  ended: whether it was withdrawn cannot be known.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import sys
import unicodedata
from bisect import bisect_right
from pathlib import Path

from archive import read_csv, to_csv, write_atomic
from series import Raw

H = dt.timedelta(hours=1)
JOIN = 3 * H            # periods this close belong to the same episode
HOLDS = 3 * H           # a check says nothing about later than this (as in site/js/model.js)
KEEP = 96 * H           # an episode that ended before this cannot change
RECENT = dt.timedelta(days=10)  # station values of older episodes are not computed again
LEVELS = {"yellow": 1, "orange": 2, "red": 3}
NAMES = {v: k for k, v in LEVELS.items()}

EPISODE = ("id", "area", "type", "level_first", "level_max", "start_first", "end_first", "start_last", "end_last",
           "first_seen", "not_seen_at", "lead_min_h", "lead_max_h",
           "max_seen", "max_not_seen_at", "max_start", "max_lead_min_h", "max_lead_max_h",
           "versions", "raised", "lowered", "period_changes", "text_changes",
           "hours_yellow", "hours_orange", "hours_red", "outcome", "last_seen", "outcome_seen", "merged_into")
VERSION = ("id", "version", "seen", "not_seen_at", "change", "level", "start", "end", "text")
MEASURED = ("id", "metric", "value", "unit", "time", "idEstacao", "station", "level_reached",
            "stations", "stations_with_data", "hours_present", "hours_expected", "through")
HOURS = ("date", "area", "type", "yellow", "orange", "red", "unconfirmed")

# Criteria for the hour, the 6 h total and the mean wind: same numbers as site/js/measured.js
# (IPMA, read on 2026-12-28), checked by a test. [yellow from, orange above, red above]
RAIN_1H = (10, 20, 40)
RAIN_6H = {"c": (30, 40, 60), "m": (30, 40, 60), "a": (25, 40, 60)}
WIND_AZORES = (65, 74, 87)  # km/h, mean wind; elsewhere the criterion uses gusts only
METRICS = {  # name: (variable, hours, unit, sign of the extreme)
    "rain_1h": ("rain", 1, "mm", 1), "rain_6h": ("rain", 6, "mm", 1), "wind_mean": ("wind", 1, "km/h", 1),
    "temp_max": ("temp", 1, "°C", 1), "temp_min": ("temp", 1, "°C", -1)}
FAR = 0.3  # degrees: a station farther than this from every warning area has none (Selvagens)


def region(area: str) -> str:
    return "m" if area in ("MCN", "MCS", "MRM", "MPS") else "a" if area in ("AOC", "ACE", "AOR") else "c"


def limits(metric: str, area: str) -> tuple | None:
    """Criterion that can be compared with an hourly station value, or None."""
    return {"rain_1h": RAIN_1H, "rain_6h": RAIN_6H[region(area)],
            "wind_mean": WIND_AZORES if region(area) == "a" else None}.get(metric)


def reached(value: float, lim: tuple) -> str:
    y, o, r = lim
    return "red" if value > r else "orange" if value > o else "yellow" if value >= y else ""


def utc(text: str) -> dt.datetime:
    """Naive UTC time from any of the forms in the archive."""
    return dt.datetime.fromisoformat(text.rstrip("Z"))


def stamp(t: dt.datetime | None) -> str:
    return t.strftime("%Y-%m-%dT%H:%M:%SZ") if t else ""


def hours(d: dt.timedelta) -> float:
    return round(d / H, 1)


def slug(name: str) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


# -------------------------------------------------------------------- reading

def read_archive(data: Path) -> tuple[list[dt.datetime], list[tuple]]:
    """Times of the successful checks, and [(time, {(area, type): segments})] of the snapshots."""
    snaps = []
    for path in sorted((data / "warnings").glob("[0-9]*/*.jsonl")):
        for line in path.read_text("utf-8").splitlines():
            if not line:
                continue
            s, by_key = json.loads(line), {}
            for w in s["warnings"]:
                by_key.setdefault((w["idAreaAviso"], w["awarenessTypeName"]), []).append(
                    (utc(w["startTime"]), utc(w["endTime"]), LEVELS[w["awarenessLevelID"]], w.get("text") or ""))
            snaps.append((utc(s["fetched_at"]), {k: sorted(set(v)) for k, v in by_key.items()}))
    snaps.sort(key=lambda s: s[0])
    checks = {utc(r["fetched_at"]) for path in (data / "runs").glob("*.csv") for r in read_csv(path)
              if r["dataset"] == "warnings" and r["status"] == "ok"}
    return sorted(checks | {t for t, _ in snaps}), snaps


# ------------------------------------------------------------------- episodes

class Episode:
    """One warning followed over the checks. A version is (seen, not seen at, change, segments);
    a version without segments means that the warning was not published any more."""

    def __init__(self, key, seen, before, segments):
        self.key, self.versions = key, [(seen, before, "new", segments)]
        self.first, self.before = seen, before
        self.outcome, self.last_seen, self.outcome_seen, self.into = "open", None, None, None
        self.id = ""

    @property
    def segments(self):
        return next(v[3] for v in reversed(self.versions) if v[3])

    @property
    def extent(self):
        return min(s[0] for s in self.segments), max(s[1] for s in self.segments)

    def close(self, outcome, seen, last, into=None):
        self.outcome, self.outcome_seen, self.last_seen, self.into = outcome, seen, last, into


def runs_of(segments: list) -> list[list]:
    """Groups of segments that overlap or are at most JOIN apart."""
    out, end = [], None
    for s in sorted(segments):
        if out and s[0] <= end + JOIN:
            out[-1].append(s)
            end = max(end, s[1])
        else:
            out.append([s])
            end = s[1]
    return out


def live(segments: list, t: dt.datetime) -> list:
    """What is left at time t. The start of a warning already in force does not matter."""
    return sorted((max(a, t), b, level, text) for a, b, level, text in segments if b > t)


def difference(old: list, new: list, t: dt.datetime) -> str:
    """What changed between two versions as seen at t: raised, lowered, period, text."""
    a, b = live(old, t), live(new, t)
    if a == b:
        return ""
    if not a or not b:  # goes on after its end, or was shortened to an end already past
        a, b = a or old, b or new
    out, top = [], [max(s[2] for s in x) for x in (a, b)]
    if top[0] != top[1]:
        out.append("raised" if top[1] > top[0] else "lowered")
    ends = [(min(s[0] for s in x), max(s[1] for s in x)) for x in (a, b)]
    if ends[0] != ends[1] or (not out and [s[:3] for s in a] != [s[:3] for s in b]):
        out.append("period")
    return ";".join(out or ["text"])


def follow(checks: list, snaps: list) -> list[Episode]:
    """Follow every warning from check to check."""
    episodes, active, i, current = [], {}, -1, {}
    for n, t in enumerate(checks):
        before = checks[n - 1] if n else None
        fresh = False
        while i + 1 < len(snaps) and snaps[i + 1][0] <= t:
            i, fresh = i + 1, True
            current = snaps[i][1]
        for key in sorted(set(current) | set(active)):
            known = active.get(key, [])
            # The same warnings are published and no known period has ended: nothing to do
            if not fresh and not any(e.outcome == "open" and e.extent[1] <= t for e in known):
                continue
            known = [e for e in known if e.extent[1] > t - KEEP]
            found: dict[Episode, list] = {}  # episode: segments published now
            for run in runs_of(current.get(key, [])):
                a, b = min(s[0] for s in run), max(s[1] for s in run)
                near = [e for e in known if e.outcome != "merged" and e.extent[0] <= b + JOIN and e.extent[1] >= a - JOIN]
                same = [e for e in near if e.outcome == "open"] or near[-1:]
                if not same:
                    e = Episode(key, t, before, run)
                    if b <= t:
                        e.close("ended", t, t)
                    episodes.append(e)
                    known.append(e)
                    found[e] = run
                    continue
                e = same[0]  # a run far from the others of its episode still belongs to it
                found.setdefault(e, []).extend(run)
                for other in same[1:]:  # two periods became one
                    found[e] += found.pop(other, [])
                    other.close("merged", t, before, e)
            for e in known:
                if e in found and e.first != t:
                    old, stop = e.segments, min(t, e.outcome_seen or t) if e.outcome == "withdrawn" else t
                    change = difference(old, found[e], t)
                    if e.outcome == "withdrawn":
                        change = "again" if live(found[e], t) else ""
                    if change:  # the part already past stays in the episode
                        past = [(a, min(b, stop), level, text) for a, b, level, text in old if a < stop]
                        e.versions.append((t, before, change, sorted(set(found[e]) | set(past))))
                        e.close("open", None, None)
                if e.outcome == "open" and e.extent[1] <= t:
                    e.close("ended", t, before)
                elif e.outcome == "open" and e not in found:
                    e.versions.append((t, before, "withdrawn", []))
                    e.close("withdrawn", t, before)
            active[key] = known
            if not known:
                del active[key]
    ids = set()
    for e in sorted(episodes, key=lambda e: (e.first, e.key, e.versions[0][3])):
        base = f"{e.key[0]}-{slug(e.key[1])}-{min(s[0] for s in e.versions[0][3]):%Y%m%dT%H%M}"
        e.id, n = base, 1
        while e.id in ids:
            n += 1
            e.id = f"{base}-{n}"
        ids.add(e.id)
    return episodes


def in_force(e: Episode) -> list[tuple]:
    """Periods in force as the checks knew them: [(from, to, level)], without overlap.

    A version holds from the check that saw it to the next one. The first version holds from
    its start only if it was there at the first check of the archive.
    """
    out = []
    for n, (seen, before, _, segments) in enumerate(e.versions):
        lo = dt.datetime.min if n == 0 and before is None else seen
        hi = e.versions[n + 1][0] if n + 1 < len(e.versions) else e.outcome_seen if e.outcome == "merged" else dt.datetime.max
        cut = [(max(a, lo), min(b, hi), level) for a, b, level, _ in segments if min(b, hi) > max(a, lo)]
        edges = sorted({x for s in cut for x in s[:2]})
        for a, b in zip(edges, edges[1:]):
            level = max((s[2] for s in cut if s[0] <= a and s[1] >= b), default=0)
            if not level:
                continue
            if out and out[-1][1] == a and out[-1][2] == level:
                out[-1] = (out[-1][0], b, level)
            else:
                out.append((a, b, level))
    return out


def confirmed(checks: list, a: dt.datetime, b: dt.datetime) -> dt.timedelta:
    """Time between a and b that is at most HOLDS after a successful check."""
    total, i = dt.timedelta(), max(0, bisect_right(checks, a) - 1)
    for n in range(i, len(checks)):
        if checks[n] >= b:
            break
        end = min(checks[n] + HOLDS, checks[n + 1] if n + 1 < len(checks) else dt.datetime.max, b)
        total += max(dt.timedelta(), end - max(a, checks[n]))
    return total


def highest(spans: list[tuple]) -> list[tuple]:
    """Periods without overlap, each with its highest level: [(from, to, level)]."""
    edges = sorted({t for s in spans for t in s[:2]})
    return [(a, b, level) for a, b in zip(edges, edges[1:]) if (level := max((s[2] for s in spans if s[0] <= a and s[1] >= b), default=0))]


def day_hours(episodes: list, checks: list) -> dict[str, list[tuple]]:
    """{month: rows} with the hours in force of each day (UTC) up to the last check, by area and type.
    A blank type has the highest level of all the warnings of the area, so no hour counts twice."""
    spans: dict[tuple, list] = {}
    for e in episodes:
        for a, b, level in in_force(e):
            if (b := min(b, checks[-1])) > a:
                for key in (e.key, (e.key[0], "")):
                    spans.setdefault(key, []).append((a, b, level))
    days: dict[tuple, list[float]] = {}
    for (area, kind), list_ in spans.items():
        for a, b, level in highest(list_):
            while a < b:
                end = min(b, a.replace(hour=0, minute=0, second=0, microsecond=0) + 24 * H)
                row = days.setdefault((f"{a:%Y-%m-%d}", area, kind), [0.0] * 4)
                row[level - 1] += (end - a) / H
                row[3] += (end - a - confirmed(checks, a, end)) / H
                a = end
    out: dict[str, list[tuple]] = {}
    for key, row in sorted(days.items()):
        out.setdefault(key[0][:7], []).append((*key, *(round(v, 2) for v in row)))
    return out


def lead(start: dt.datetime, seen: dt.datetime, before: dt.datetime | None) -> tuple:
    """Shortest and longest possible time between the publication and the start, in hours."""
    return hours(start - seen), hours(start - before) if before else ""


def row(e: Episode) -> tuple:
    seen, before, _, first = e.versions[0]
    top = max(s[2] for v in e.versions for s in v[3])
    top_seen, top_before, _, segs = next(v for v in e.versions if any(s[2] == top for s in v[3]))
    top_start = min(s[0] for s in segs if s[2] == top)
    changes = [c for v in e.versions for c in v[2].split(";")]
    held = {n: sum((b - a for a, b, level in in_force(e) if level == n), dt.timedelta()) for n in NAMES}
    # While the warning can still change, the hours up to its end are only what is planned
    held = {n: hours(d) for n, d in held.items()} if e.outcome != "open" else dict.fromkeys(NAMES, "")
    start_last, end_last = e.extent
    return (e.id, *e.key, NAMES[max(s[2] for s in first)], NAMES[top], stamp(min(s[0] for s in first)), stamp(max(s[1] for s in first)),
            stamp(start_last), stamp(end_last), stamp(seen), stamp(before), *lead(min(s[0] for s in first), seen, before),
            stamp(top_seen), stamp(top_before), stamp(top_start), *lead(top_start, top_seen, top_before),
            sum(1 for v in e.versions if v[3]), changes.count("raised"), changes.count("lowered"), changes.count("period"), changes.count("text"),
            held[1], held[2], held[3], e.outcome, stamp(e.last_seen), stamp(e.outcome_seen), e.into.id if e.into else "")


def version_rows(e: Episode) -> list[tuple]:
    out = []
    for n, (seen, before, change, segments) in enumerate(e.versions, 1):
        head = (e.id, n, stamp(seen), stamp(before), change)
        shown = [s for s in segments if s[1] > seen] or segments
        out += [(*head, NAMES[level], stamp(a), stamp(b), text) for a, b, level, text in shown] or [(*head, "", "", "", "")]
    return out


# ------------------------------------------------------------------- stations

def in_ring(x: float, y: float, ring: list) -> bool:
    inside, j = False, len(ring) - 1
    for i, (xi, yi, *_) in enumerate(ring):
        xj, yj = ring[j][:2]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def station_areas(data: Path, areas: Path) -> dict[str, dict]:
    """Warning area of each station: the polygon around it, or the nearest within FAR."""
    shapes = [(f["properties"]["code"], f["geometry"]["coordinates"] if f["geometry"]["type"] == "MultiPolygon" else [f["geometry"]["coordinates"]])
              for f in json.loads(areas.read_text("utf-8"))["features"]]
    out = {}
    for r in read_csv(data / "stations" / "stations.csv"):  # a later row is a newer position
        x, y = float(r["lon"]), float(r["lat"])
        code = next((c for c, ps in shapes if any(in_ring(x, y, p[0]) for p in ps)), None)
        if code is None:
            d, near = min((math.hypot((a - x) * 0.78, b - y), c) for c, ps in shapes for p in ps for a, b, *_ in p[0])
            code = near if d <= FAR else None
        if code and (r["idEstacao"] not in out or r["last_seen"] >= out[r["idEstacao"]]["last_seen"]):
            out[r["idEstacao"]] = {"area": code, "name": r["name"], "first_seen": r["first_seen"], "last_seen": r["last_seen"]}
    return out


def hour_of(t: dt.datetime) -> int:
    """Whole hours from 1970 to t."""
    return math.floor((t - dt.datetime(1970, 1, 1)) / H)


def values(raw: Raw, metric: str, sid: str, first: int, last: int) -> dict[int, float]:
    """Value of a metric at each hour from first to last. A total needs all its hours, all
    of them inside the period."""
    field, n, _, _ = METRICS[metric]
    series, factor = raw.values[field].get(sid, {}), 3.6 if field == "wind" else 1
    return {h: round(sum(series[k] for k in range(h - n + 1, h + 1)) * factor, 1)
            for h in range(first + n - 1, last + 1) if all(k in series for k in range(h - n + 1, h + 1))}


def last_hour(raw: Raw) -> int:
    """Newest hour with any value in memory."""
    return max((max(s) for f in raw.values.values() for s in f.values() if s), default=-1)


def measure(e: Episode, raw: Raw, stations: dict) -> list[tuple]:
    """Most extreme value of each metric at the stations of the area while in force.

    A record is for the hour that ends at its time, so the one at the start is left out.
    """
    periods = in_force(e)
    if not periods:
        return []
    known = last_hour(raw)
    spans = []
    for a, b, _ in periods:
        first, last = hour_of(a) + 1, min(hour_of(b), known)
        if spans and first <= spans[-1][1] + 1:
            spans[-1] = (spans[-1][0], max(spans[-1][1], last))
        elif last >= first:
            spans.append((first, last))
    if not spans:
        return []
    begin = f"{periods[0][0]:%Y-%m-%d}"
    inside = {i: s for i, s in stations.items() if s["area"] == e.key[0] and s["last_seen"] >= begin}
    out = []
    for metric, (field, _, unit, sign) in METRICS.items():
        best, with_data, present = None, set(), 0
        for sid in sorted(inside):
            for first, last in spans:
                present += sum(h in raw.values[field].get(sid, {}) for h in range(first, last + 1))
                for h, v in values(raw, metric, sid, first, last).items():
                    with_data.add(sid)
                    if best is None or v * sign > best[0] * sign:
                        best = (v, h, sid)
        lim = limits(metric, e.key[0])
        out.append((e.id, metric, best[0] if best else "", unit,
                    stamp(dt.datetime(1970, 1, 1) + best[1] * H) if best else "", best[2] if best else "",
                    inside[best[2]]["name"] if best else "", reached(best[0], lim) if best and lim else "",
                    len(inside), len(with_data), present, len(inside) * sum(b - a + 1 for a, b in spans),
                    stamp(dt.datetime(1970, 1, 1) + spans[-1][1] * H)))
    return out


# --------------------------------------------------------------------- output

def put(path: Path, header: tuple, rows: list) -> bool:
    """Write a table only if it changed."""
    content = to_csv(header, rows)
    if path.exists() and path.read_bytes().replace(b"\r\n", b"\n") == content:
        return False
    write_atomic(path, content)
    return True


def update(data: Path, areas: Path, rebuild: bool = False) -> list[Episode]:
    """Write the tables, one file for each month of the first start (UTC)."""
    checks, snaps = read_archive(data)
    if not checks:
        print("no successful check yet")
        return []
    episodes, out = follow(checks, snaps), data / "episodes"
    months: dict[str, list[Episode]] = {}
    for e in sorted(episodes, key=lambda e: (e.versions[0][3][0][0], e.key[1], e.key[0], e.id)):
        start = min(s[0] for s in e.versions[0][3])
        months.setdefault(f"{start:%Y-%m}", []).append(e)
    stations = station_areas(data, areas)
    for month, group in months.items():
        put(out / f"{month}.csv", EPISODE, [row(e) for e in group])
        put(out / "versions" / f"{month}.csv", VERSION, [r for e in group for r in version_rows(e)])
        path = out / "measured" / f"{month}.csv"
        old: dict[str, list] = {}
        for r in ([] if rebuild else read_csv(path)):
            old.setdefault(r["id"], []).append(tuple(r[k] for k in MEASURED))
        rows, raw = [], None
        for e in group:
            periods = in_force(e)
            if not periods or periods[0][0] > checks[-1]:
                continue
            if e.id in old and periods[-1][1] < checks[-1] - RECENT:
                rows += old[e.id]
                continue
            raw = raw or Raw(data)
            raw.load(f"{periods[0][0]:%Y-%m-%d}", f"{min(periods[-1][1], checks[-1]):%Y-%m-%d}")
            rows += measure(e, raw, stations)
        put(path, MEASURED, rows)
    for month, rows in day_hours(episodes, checks).items():
        put(out / "hours" / f"{month}.csv", HOURS, rows)
    index = {"first_check": stamp(checks[0]), "last_check": stamp(checks[-1]),
             "months": {m: len(g) for m, g in sorted(months.items())}}
    write_atomic(out / "index.json", (json.dumps(index, indent=1) + "\n").encode())
    print(f"{len(episodes)} episodes in {len(months)} months, {len(checks)} checks")
    return episodes


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--areas", type=Path, default=Path(__file__).resolve().parents[1] / "site" / "data" / "areas.json")
    ap.add_argument("--rebuild", action="store_true", help="compute the station values of all episodes again")
    a = ap.parse_args(argv)
    update(a.data, a.areas, a.rebuild)
    return 0


if __name__ == "__main__":
    sys.exit(main())
