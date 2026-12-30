#!/usr/bin/env python3
"""Archive IPMA weather warnings and hourly station observations.

IPMA publishes only the warnings in force for the next 3 days and the last 24 h
of observations. This script keeps what would otherwise be lost.

Usage:
    python scripts/archive.py warnings [--data DIR]
    python scripts/archive.py stations [--data DIR]
    python scripts/archive.py due      [--data DIR]   # only what is due, for the schedule

Dependencies: Python >= 3.11, standard library only.

Design rules
- Fail loud: any unexpected structure is logged in data/runs and exits with 1.
- Source times are kept as published (naive ISO strings, read as UTC).
- Values are never corrected. IPMA's no-data sentinel (<= -99) becomes blank.

Methodological limits
- Warnings are a forecast product by district or island group. They measure what
  was issued, not what happened.
- Warnings issued and withdrawn between two runs are not seen.
- Wind is the hourly mean. This source has no gusts.
- Observations are not documented as quality-controlled.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import http.client
import io
import json
import sys
import urllib.request
from pathlib import Path

BASE = "https://api.ipma.pt/open-data/"
URLS = {
    "warnings": BASE + "forecast/warnings/warnings_www.json",
    "observations": BASE + "observation/meteorology/stations/observations.json",
    "stations": BASE + "observation/meteorology/stations/stations.json",
}
USER_AGENT = "weather-observations-archive/1.0"
# Shortest time between two runs of a dataset with "due". A little under 1 h and 6 h,
# so that a run that starts slightly early is not skipped.
INTERVAL = {"warnings": dt.timedelta(minutes=50), "stations": dt.timedelta(hours=5, minutes=30)}
LEVELS = {"green", "yellow", "orange", "red"}
WARNING_KEYS = ("idAreaAviso", "awarenessTypeName", "awarenessLevelID",
                "startTime", "endTime", "text")
OBS_KEYS = ("temperatura", "humidade", "intensidadeVento", "idDireccVento",
            "precAcumulada", "pressao", "radiacao")
OBS_HEADER = ("time", "idEstacao", *OBS_KEYS, "fetched_at")
DAILY_HEADER = ("date", "idEstacao", "n_temp", "tmin", "tmax", "n_prec",
                "prec_total", "n_wind", "wind_mean_max")
RUN_HEADER = ("fetched_at", "dataset", "status", "source_last_modified",
              "n_records", "n_kept", "changed", "message")
STATION_HEADER = ("idEstacao", "name", "lon", "lat", "first_seen", "last_seen")


class SourceError(RuntimeError):
    """The source could not be read or does not have the expected structure."""


class PartialError(RuntimeError):
    """The main data were saved and logged, but a secondary step failed."""


# What a failed download or an unexpected structure can raise
ERRORS = (SourceError, KeyError, TypeError, ValueError, AttributeError, OSError)


# --------------------------------------------------------------------- helpers

def iso(t: dt.datetime) -> str:
    """Format an aware datetime as UTC, to the second."""
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch(url: str) -> tuple[object, str]:
    """Return (parsed JSON, Last-Modified header). Raise SourceError on failure."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r), r.headers.get("Last-Modified", "")
    except (OSError, ValueError, http.client.HTTPException) as e:
        raise SourceError(f"{url}: {type(e).__name__}: {e}") from e


def write_atomic(path: Path, content: bytes) -> None:
    """Write through a temporary file, so a crash never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(content)
    tmp.replace(path)


def to_csv(header: tuple, rows: list) -> bytes:
    """Serialise rows as UTF-8 CSV with LF line ends."""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(header)
    w.writerows(rows)
    return buf.getvalue().encode("utf-8")


def read_csv(path: Path) -> list[dict]:
    """Read a CSV into dicts; a missing file is an empty table."""
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def append_csv(path: Path, header: tuple, rows: list) -> None:
    """Append rows, writing the header when the file is new."""
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with path.open("a", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        if new:
            w.writerow(header)
        w.writerows(rows)


def describe(e: Exception) -> str:
    """One-line description of an error for the log."""
    return f"{type(e).__name__}: {e}".replace("\n", " ")[:300]


def log_run(data: Path, now: dt.datetime, dataset: str, status: str, modified="",
            n_records="", n_kept="", changed="", message="") -> None:
    """Record every run: this separates 'nothing happened' from 'we did not look'."""
    append_csv(data / "runs" / f"{now:%Y-%m}.csv", RUN_HEADER,
               [(iso(now), dataset, status, modified, n_records, n_kept, changed, message)])


# -------------------------------------------------------------------- warnings

def active_warnings(payload: object) -> list[dict]:
    """Validate the payload and return the non-green warnings in a stable order."""
    if not isinstance(payload, list) or not payload:
        raise SourceError("warnings: expected a non-empty list")
    out = []
    for i, w in enumerate(payload):
        missing = [k for k in WARNING_KEYS if k not in w]
        if missing:
            raise SourceError(f"warnings[{i}]: missing {missing}")
        if w["awarenessLevelID"] not in LEVELS:
            raise SourceError(f"warnings[{i}]: unknown level {w['awarenessLevelID']!r}")
        if w["awarenessLevelID"] != "green":
            for k in ("startTime", "endTime"):  # a bad time would stop every table made from the archive
                if not isinstance(w[k], str) or not (t := dt.datetime.fromisoformat(w[k])) or t.tzinfo:
                    raise SourceError(f"warnings[{i}]: {k} {w[k]!r}")
            out.append({k: w[k] for k in WARNING_KEYS})
    return sorted(out, key=lambda w: tuple(str(w[k]) for k in WARNING_KEYS))


def run_warnings(data: Path, now: dt.datetime, get=fetch) -> None:
    """Store a snapshot of the active warnings, only when it differs from the last."""
    payload, modified = get(URLS["warnings"])
    active = active_warnings(payload)
    latest = data / "warnings" / "latest.json"
    previous = json.loads(latest.read_text("utf-8"))["warnings"] if latest.exists() else None
    # Warnings in force never leave with their whole area: that is an incomplete list
    listed = {w["idAreaAviso"] for w in payload}
    if lost := sorted({w["idAreaAviso"] for w in previous or () if w["endTime"] > f"{now:%Y-%m-%dT%H:%M:%S}"} - listed):
        raise SourceError(f"warnings: incomplete list, without {' '.join(lost)}")
    changed = active != previous
    if changed:
        snap = {"fetched_at": iso(now), "source_last_modified": modified, "warnings": active}
        line = json.dumps(snap, ensure_ascii=False, separators=(",", ":"))
        log = data / "warnings" / f"{now:%Y}" / f"{now:%Y-%m}.jsonl"
        log.parent.mkdir(parents=True, exist_ok=True)
        with log.open("a", encoding="utf-8", newline="\n") as f:
            f.write(line + "\n")
        write_atomic(latest, (json.dumps(snap, ensure_ascii=False, indent=1) + "\n").encode())
    log_run(data, now, "warnings", "ok", modified, len(payload), len(active), int(changed))


# -------------------------------------------------------------------- stations

def clean(value: object) -> str:
    """Return the value as text; blank for null or IPMA's no-data sentinel."""
    if value is None:
        return ""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SourceError(f"observations: non-numeric value {value!r}")
    return "" if value <= -99 else str(value)


def flatten(payload: object) -> list[tuple]:
    """Turn {time: {station: values|null}} into rows, skipping silent stations."""
    if not isinstance(payload, dict) or not payload:
        raise SourceError("observations: expected a non-empty object")
    rows = []
    for time, stations in sorted(payload.items()):
        dt.datetime.fromisoformat(time)  # raises ValueError on a format change
        for sid, v in sorted(stations.items()):
            if v is None:
                continue
            missing = [k for k in OBS_KEYS if k not in v]
            if missing:
                raise SourceError(f"observations {time}/{sid}: missing {missing}")
            rows.append((time, sid, *(clean(v[k]) for k in OBS_KEYS)))
    if not rows:
        raise SourceError("observations: no station reported")
    return rows


def update_station_list(data: Path, today: str, payload: object) -> None:
    """Keep every station version: a new row when its name or position changes."""
    path = data / "stations" / "stations.csv"
    table = [[r[k] for k in STATION_HEADER] for r in read_csv(path)]
    current = {tuple(r[:4]): r for r in table}
    if not isinstance(payload, list) or not payload:
        raise SourceError("stations: expected a non-empty list")
    for f in payload:
        lon, lat = f["geometry"]["coordinates"][:2]
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not abs(v) <= 180 for v in (lon, lat)):
            print(f"station without position: {f['properties'].get('idEstacao')}", file=sys.stderr)
            continue
        p = f["properties"]
        key = (str(p["idEstacao"]), str(p["localEstacao"]), str(lon), str(lat))
        if key in current:
            current[key][5] = today
        else:
            current[key] = [*key, today, today]
            table.append(current[key])
    write_atomic(path, to_csv(STATION_HEADER, sorted(table)))


def merge_open_day(path: Path, rows: list[tuple], fetched_at: str) -> int:
    """Append new records and revisions to a day; return how many were added.

    A value that changes at the source adds a row with a later fetched_at. The
    earlier row stays, so revisions can be audited.
    """
    last = {(r["time"], r["idEstacao"]): tuple(r[k] for k in OBS_KEYS) for r in read_csv(path)}
    new = [(*r, fetched_at) for r in rows if last.get((r[0], r[1])) != r[2:]]
    if new:
        append_csv(path, OBS_HEADER, new)
    return len(new)


def summarise(day: str, records: list[dict]) -> list[tuple]:
    """Daily summary per station from the last revision of each hour.

    n_* give the hours available: a total over few hours is not a daily total.
    The day is 00:00 to 23:00 UTC by time stamp.
    """
    latest = {(r["idEstacao"], r["time"]): r for r in records}  # file order: last wins
    by_station: dict[str, list[dict]] = {}
    for (sid, _), r in latest.items():
        by_station.setdefault(sid, []).append(r)
    out = []
    for sid, rs in sorted(by_station.items()):
        t, p, w = ([float(r[k]) for r in rs if r[k] != ""]
                   for k in ("temperatura", "precAcumulada", "intensidadeVento"))
        out.append((day, sid, len(t), min(t, default=""), max(t, default=""),
                    len(p), round(sum(p), 1) if p else "", len(w), max(w, default="")))
    return out


def close_days(data: Path, now: dt.datetime) -> list[str]:
    """Compress and summarise the days that can no longer receive data.

    The source window is 24 h, so day D is final from 00:00 UTC of D+2.
    """
    closed = []
    for path in sorted((data / "stations" / "open").glob("*.csv")):
        day = path.stem
        final = dt.datetime.fromisoformat(day).replace(tzinfo=dt.timezone.utc) + dt.timedelta(days=2)
        if now < final:
            continue
        daily = data / "daily" / f"{day[:4]}.csv"
        if not any(r["date"] == day for r in read_csv(daily)):  # safe to re-run
            append_csv(daily, DAILY_HEADER, summarise(day, read_csv(path)))
        # mtime=0 and no name: the same input always gives the same bytes
        write_atomic(data / "stations" / day[:4] / f"{day}.csv.gz",
                     gzip.compress(path.read_bytes(), 9, mtime=0))
        path.unlink()
        closed.append(day)
    return closed


def run_stations(data: Path, now: dt.datetime, get=fetch) -> None:
    """Merge the last 24 h into the open days, then close the finished ones.

    The station list comes last: if it fails, the observations are already saved.
    """
    payload, modified = get(URLS["observations"])
    rows = flatten(payload)
    days: dict[str, list[tuple]] = {}
    for r in rows:
        days.setdefault(r[0][:10], []).append(r)
    added = 0
    for day, rs in days.items():
        if (data / "stations" / day[:4] / f"{day}.csv.gz").exists():
            continue  # already final
        added += merge_open_day(data / "stations" / "open" / f"{day}.csv", rs, iso(now))
    closed = close_days(data, now)
    notes = [f"closed {' '.join(closed)}"] if closed else []
    failure = None
    try:
        update_station_list(data, f"{now:%Y-%m-%d}", get(URLS["stations"])[0])
    except ERRORS as e:
        failure = f"station list not updated: {describe(e)}"
        notes.append(failure)
    log_run(data, now, "stations", "partial" if failure else "ok", modified, len(rows), added,
            int(added > 0), "; ".join(notes))
    if failure:
        raise PartialError(failure)


# ------------------------------------------------------------------------ main

def due(data: Path, now: dt.datetime) -> list[str]:
    """Datasets whose last run without error is older than their interval."""
    last: dict[str, str] = {}
    for path in sorted((data / "runs").glob("*.csv"))[-2:]:  # this month and the previous
        last.update({r["dataset"]: r["fetched_at"] for r in read_csv(path) if r["status"] != "error"})
    return [d for d, interval in INTERVAL.items()
            if d not in last or now - dt.datetime.fromisoformat(last[d]) >= interval]


def run_one(dataset: str, data: Path, now: dt.datetime, get) -> int:
    """Run one dataset. Failures are logged and return 1."""
    try:
        (run_warnings if dataset == "warnings" else run_stations)(data, now, get)
    except PartialError as e:  # already logged
        print(f"PARTIAL {dataset}: {e}", file=sys.stderr)
        return 1
    except ERRORS as e:
        message = describe(e)
        log_run(data, now, dataset, "error", message=message)
        print(f"FAILED {dataset}: {message}", file=sys.stderr)
        return 1
    print(f"ok {dataset}")
    return 0


def main(argv=None, now=None, get=fetch) -> int:
    """Run one dataset, or those that are due. Return 1 if any failed."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("dataset", choices=("warnings", "stations", "due"))
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    datasets = due(a.data, now) if a.dataset == "due" else [a.dataset]
    if not datasets:
        print("nothing due")
    return max([run_one(d, a.data, now, get) for d in datasets], default=0)


if __name__ == "__main__":
    sys.exit(main())
