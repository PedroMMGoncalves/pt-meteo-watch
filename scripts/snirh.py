#!/usr/bin/env python3
"""New values of the SNIRH stations, once a day, from a computer in Portugal.

SNIRH answers 403 to GitHub Actions. This script only downloads and sends the values, in
data/snirh. The tests, means, estimated months and drought index are then made by
.github/workflows/history.yml.

Usage:
    python snirh.py update CLONE    # download, commit and push: use a clone only for this
    python scripts/snirh.py state RAW OUT    # last value of each series, for the next download

scripts/install_snirh.ps1 makes the clone and the daily task of Windows. The task runs a copy of
the scripts outside the clone, so that a change on GitHub never runs on the computer by itself.
The clone has only data, and CLONE cannot be the folder of the running script. The start of each
download is the last value on GitHub, so days without the computer are recovered.
The volume of the reservoirs is asked for by reservoirs.py.
New stations and sensors are found from the lists of SNIRH, which are kept in data/snirh/lists.

SNIRH is a public service, so the requests are few: one at a time, with a pause, up to 45 stations in
each one and never more than MOST in a day. Series with a value in 30 days are asked for every day,
those without values for up to 400 days once a week, and the others once in 30 days.
The table does not say which column is of which station. It is used only when it has a column for each
station asked for and agrees with the values already stored. If not, it is asked for again in two halves.

Dependencies: Python >= 3.11 and git, no packages.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request
from pathlib import Path

import reservoirs
from archive import to_csv
from build_history import LINE, SERIES, ask, data_url, fetch_lists, listed_stations, series_text, stations, values

CODE = Path(__file__).resolve().parents[1]
ROOT = CODE              # the clone; `update` changes it to CLONE
STATE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/history/snirh.json"
AGAIN = 45               # days read again once a week, because values arrive late
SHORT = 7                # days read again on the other days
LIVE = 30                # days without values after which a series is asked for once a week
ACTIVE = 400             # days without values after which a series is asked for only once in ROUND days
ROUND = 30
MOST_FAILED = 0.2        # share of the series of every day
MOST = 60                # requests in a day
PAUSE = 3                # seconds between requests
BATCH = 45               # stations in a request
CELLS = 45 * 24 * 60     # values in a request: the server fails with long tables
AGREE = 0.8              # share of the values already stored that a table must repeat
REFUSED = 3              # answers 403 after which nothing more is asked that day
HEAD = ("uid", "series", "date", "values")


class Stop(Exception):
    """No more requests today."""


class Client:
    """Every request to SNIRH goes through here, one at a time."""

    def __init__(self):
        self.count = self.refused = 0

    def ask(self, url: str, data: bytes | None = None, opener=None, tries: int = 2) -> bytes:
        for k in range(tries):
            if self.refused >= REFUSED:
                raise Stop("SNIRH refuses this computer (403)")
            if self.count >= MOST:
                raise Stop(f"{MOST} requests made, the most in a day")
            if self.count:
                time.sleep(PAUSE * (1 + 3 * k))
            self.count += 1
            try:
                return ask(url, data, opener, tries=1)
            except OSError as e:
                if getattr(e, "code", None) == 403:
                    self.refused += 1
                    raise
                if k == tries - 1:
                    raise
        raise AssertionError


Batch = tuple[str, list[str], dt.date]   # series, stations, first day


def batches(name: str, items: list[tuple[str, dt.date]], today: dt.date) -> list[Batch]:
    """Stations with a similar first day together."""
    out: list[Batch] = []
    for uid, start in sorted(items, key=lambda x: (x[1], int(x[0]))):
        if out:
            _, uids, first = out[-1]
            cells = ((today - first).days + 1) * (24 if name.endswith("_h") else 1) * (len(uids) + 1)
            if len(uids) < BATCH and cells <= CELLS:
                uids.append(uid)
                continue
        out.append((name, [uid], start))
    return out


def due(state: dict, today: dt.date) -> tuple[list[Batch], list[Batch]]:
    """What to ask for today: series with recent values, and those that have stopped. Each variable has its
    day of the week to ask for the stopped series and to read more days again."""
    live, idle = [], []
    for i, name in enumerate(SERIES):
        turn, recent, old = today.toordinal() % 7 == i % 7, [], []
        for uid, series in state.items():
            if name in series:
                last = min(dt.date.fromisoformat(series[name]), today)
                if (today - last).days <= LIVE:
                    recent.append((uid, last - dt.timedelta(AGAIN if turn else SHORT)))
                elif (today - last).days <= ACTIVE and turn:
                    old.append((uid, last - dt.timedelta(SHORT)))
        live += batches(name, recent, today)
        idle += batches(name, old, today)
    return live, idle


def quiet(state: dict, listed: list[dict], known: set[str], today: dt.date) -> list[Batch]:
    """Series without values for ACTIVE days, or never seen: a part of them each day, so that a station that
    comes back or gets a new sensor is found within ROUND days. Stations that are new in the list
    are asked for at once. Only the last days are asked for: see found()."""
    start, fresh, rest = today - dt.timedelta(AGAIN), [], []
    for name in SERIES:
        items = {True: [], False: []}
        for s in listed:
            last = state.get(s["uid"], {}).get(name)
            if (last and (today - dt.date.fromisoformat(last)).days <= ACTIVE) or (not s["hourly"] and name not in ("rain", "tavg", "tmin", "tmax")):
                continue
            items[bool(known) and s["uid"] not in known].append((s["uid"], start))   # without an older list no station is new
        fresh += batches(name, items[True], today)
        rest += batches(name, items[False], today)
    return fresh + [b for i, b in enumerate(rest) if i % ROUND == today.toordinal() % ROUND]


def read_lists(folder: Path, known: set[str], ask=ask) -> list[dict]:
    """The stations of today. A list with a tenth less than before is an error of the server."""
    fetch_lists(folder, ask)
    out = listed_stations(folder)
    if len(out) < 0.9 * len(known):
        raise ValueError(f"{len(out)} stations instead of {len(known)}")
    return out


def new_lists(folder: Path, fresh: Path) -> None:
    """Copy the lists only when a station changed: the files have the time of the download."""
    if not folder.exists() or listed_stations(fresh) != listed_stations(folder):
        folder.mkdir(parents=True, exist_ok=True)
        for p in fresh.iterdir():
            (folder / p.name).write_bytes(p.read_bytes())


def rows_of(uid: str, name: str, body: bytes, today: dt.date) -> dict[tuple, str]:
    """{(uid, series, date): values}. An hourly day has 24 places separated by spaces, "-" where empty."""
    out: dict[tuple, dict[int, str]] = {}
    for d, m, y, h, v in LINE.findall(body):
        day = f"{y.decode()}-{m.decode()}-{d.decode()}"
        if day <= today.isoformat():
            out.setdefault((uid, name, day), {})[int(h) if name.endswith("_h") else 0] = v.decode()
    return {k: " ".join(v.get(h, "-") for h in range(24)) if name.endswith("_h") else v[0] for k, v in out.items()}


def merge(folder: Path, new: dict[tuple, str]) -> int:
    """Write the values in one file for each month. New values replace old ones, and nothing is deleted."""
    months: dict[str, dict] = {}
    for k, v in new.items():
        months.setdefault(k[2][:7], {})[k] = v
    changed = 0
    for month, rows in months.items():
        path, old = folder / f"{month}.csv", {}
        if path.exists():
            with path.open(encoding="utf-8", newline="") as f:
                old = {(r["uid"], r["series"], r["date"]): r["values"] for r in csv.DictReader(f)}
        body = to_csv(HEAD, [(*k, v) for k, v in sorted((old | rows).items())])
        if not path.exists() or path.read_bytes() != body:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
            changed += 1
    return changed


CELL = re.compile(r"-?[\d.]+")


def table(body: bytes, name: str, uids: list[str], today: dt.date) -> dict[tuple, str] | None:
    """The values of several stations, as in rows_of(). None when the columns are not one for each station."""
    lines = body.decode("latin-1").splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith("DATA,")), None)
    if start is None:
        raise ValueError("no table")
    if not LINE.search(body) and not any(CELL.match(c) for line in lines[start + 2:] for c in line.split(",")[1::2]):
        return {}            # no station has values, so the columns do not matter
    if lines[start + 1].split(",").count("FLAG") != len(uids):
        return None
    out: dict[tuple, dict[int, str]] = {}
    for line in lines[start + 2:]:
        if m := re.match(r"(\d\d)/(\d\d)/(\d{4}) (\d\d):\d\d,", line):
            day = f"{m[3]}-{m[2]}-{m[1]}"
            if day <= today.isoformat():
                for uid, cell in zip(uids, line.split(",")[1::2]):
                    if v := CELL.match(cell):
                        out.setdefault((uid, name, day), {})[int(m[4]) if name.endswith("_h") else 0] = v[0]
    return {k: " ".join(v.get(h, "-") for h in range(24)) if name.endswith("_h") else v[0] for k, v in out.items()}


def agrees(rows: dict[tuple, str], stored: dict[tuple, str]) -> bool:
    """Columns in another order would give the values of one station to another. Zeros say nothing."""
    same = total = 0
    for k, new in rows.items():
        for a, b in zip(stored.get(k, "").split(), new.split()):
            if a != "-" and b != "-" and (float(a) or float(b)):
                total += 1
                same += float(a) == float(b)
    return total < 5 or same >= AGREE * total


def read_batch(batch: Batch, today: dt.date, stored: dict, client: Client) -> dict[tuple, str]:
    name, uids, start = batch
    body = client.ask(data_url(",".join(uids), name, f"{start:%d/%m/%Y}", f"{today:%d/%m/%Y}"))
    if b"DATA," not in body:
        raise ValueError("no table")
    if len(uids) == 1:
        return rows_of(uids[0], name, body, today)
    rows = table(body, name, uids, today)
    if rows is not None and agrees(rows, stored):
        return rows
    print(f"{name}: {len(uids)} stations asked for again in two halves, {'other values' if rows else 'other columns'}")
    half = len(uids) // 2
    return read_batch((name, uids[:half], start), today, stored, client) | read_batch((name, uids[half:], start), today, stored, client)


def read_all(jobs: list[Batch], today: dt.date, stored: dict, client: Client, out: dict) -> int:
    """Add the values to `out`, and give the number of series that failed."""
    failed = 0
    for job in jobs:
        try:
            out |= read_batch(job, today, stored, client)
        except (OSError, ValueError) as e:
            failed += len(job[1])
            print(f"{job[0]}, {len(job[1])} stations: {e}")
    return failed


def found(rows: dict[tuple, str], state: dict, today: dt.date, client: Client, out: dict) -> None:
    """Series that came back, or new ones: the whole of what is missing. One that is not read here is not
    stored at all, and is found again in a later round, so that no days are lost."""
    for uid, name in sorted({k[:2] for k in rows}):
        last = state.get(uid, {}).get(name)
        try:
            if last:
                out |= read_batch((name, [uid], dt.date.fromisoformat(last) - dt.timedelta(SHORT)), today, {}, client)
            else:
                out |= rows_of(uid, name, series_text(uid, name, today, client.ask), today)
        except (OSError, ValueError) as e:
            print(f"{name}, station {uid}: {e}")


def read_stored(folder: Path, today: dt.date) -> dict[tuple, str]:
    """Values of the last months, to compare with."""
    out = {}
    for path in sorted(folder.glob("[12]*.csv"))[-3:]:
        with path.open(encoding="utf-8", newline="") as f:
            out |= {(r["uid"], r["series"], r["date"]): r["values"] for r in csv.DictReader(f)}
    return out


def git(*args: str) -> str:
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = os.environ | {"GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    r = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, encoding="utf-8", env=env, creationflags=flags, timeout=600)
    if r.returncode:
        raise RuntimeError(f"git {args[0]}: {r.stderr.strip()}")
    return r.stdout.strip()


def update() -> None:
    if git("status", "--porcelain") or git("log", "--oneline", "origin/main..HEAD"):
        raise RuntimeError("this clone has changes of its own: use one only for this script")
    sync()
    today = dt.date.today()
    with urllib.request.urlopen(STATE, timeout=60) as r:
        state = json.load(r)
    with tempfile.TemporaryDirectory() as t:
        new, dams, listed, problem = collect(state, today, Path(t), Client())
        if new or dams:
            update_with(new, Path(t) if listed else None, ROOT / "data/snirh/lists", dams)
    if problem:
        raise RuntimeError(problem)


def collect(state: dict, today: dt.date, fresh: Path, client: Client) -> tuple[dict, dict, bool, str]:
    """(values, volumes of the reservoirs, if there are new lists in `fresh`, problem). The most useful
    comes first, and what was read before a stop is kept."""
    folder = ROOT / "data/snirh"
    lists, stored = folder / "lists", read_stored(folder, today)
    stations_ = listed_stations(lists) if lists.exists() else []
    known = {s["uid"] for s in stations_}
    new, dams, listed, problem = {}, {}, False, ""
    live, idle = due(state, today)
    asked = sum(len(b[1]) for b in live)
    try:
        failed = read_all(live, today, stored, client, new)
        if not live or failed > MOST_FAILED * asked:
            problem = f"{failed} of the {asked} series of every day failed"
        dams = volumes(today, client)
        read_all(idle, today, stored, client, new)
        if not known or today.toordinal() % 7 == 0:
            try:
                stations_, listed = read_lists(fresh, known, client.ask), True
            except (OSError, ValueError, StopIteration) as e:
                print("lists not read:", e)
        back: dict[tuple, str] = {}
        read_all(quiet(state, stations_, known, today), today, stored, client, back)
        found(back, state, today, client, new)
    except Stop as e:
        print("stopped:", e)
        if client.refused >= REFUSED:
            problem = f"{e}: the download stopped. The next one recovers the days"
    print(f"{client.count} requests, {asked} series of every day, {len(new)} days with values")
    return new, dams, listed, problem


def volumes(today: dt.date, client: Client) -> dict:
    """Reservoirs. An error here does not stop the other values."""
    try:
        new = reservoirs.download(ROOT / "data/snirh/reservoirs", today, client.ask)
        print(f"{len(new)} volumes of reservoirs")
        return new
    except Stop:
        raise
    except Exception as e:
        print("reservoirs not read:", e)
        return {}


def sync() -> None:
    git("fetch", "-q", "--depth", "1", "origin", "main")
    git("reset", "-q", "--hard", "origin/main")


def update_with(new: dict[tuple, str], fresh: Path | None, lists: Path, dams: dict) -> None:
    for k in range(5):   # the hourly archive may push at the same moment
        sync()
        if fresh:
            new_lists(lists, fresh)
        merge(ROOT / "data/snirh", new)
        if dams:
            reservoirs.merge(ROOT / "data/snirh/reservoirs", dams)
        if not git("status", "--porcelain"):
            print("nothing new")
            return
        git("add", "data/snirh")
        git("commit", "-q", "-m", f"Add SNIRH observations up to {max([x[2] for x in new] or [x[1] for x in dams])}")
        try:
            git("push", "-q", "origin", "HEAD:main")
            print("sent")
            return
        except RuntimeError as e:
            print(e)
            time.sleep(10 * (k + 1))
    git("reset", "-q", "--hard", "origin/main")
    raise RuntimeError("could not send the values")


def make_state(raw: Path, out: Path) -> None:
    """Last day of every series, from the files that the history is made of."""
    state: dict[str, dict] = {}
    for s in stations(raw):
        for name in SERIES:
            if v := values(raw, s["uid"], name):
                last = max(v)
                state.setdefault(s["uid"], {})[name] = dt.date.fromordinal(last // 24 if name.endswith("_h") else last).isoformat()
    out.write_text(json.dumps(state, indent=0, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    print(f"ok state: {len(state)} stations, last value {max(d for s in state.values() for d in s.values())}")


def main() -> int:
    global ROOT
    if sys.argv[1:2] == ["state"]:
        make_state(Path(sys.argv[2]), Path(sys.argv[3]))
        return 0
    if len(sys.argv) != 3 or sys.argv[1] != "update":
        print(__doc__)
        return 2
    ROOT = Path(sys.argv[2]).resolve()
    if ROOT == CODE or not (ROOT / ".git").exists():
        print("CLONE has to be another folder, with a clone")
        return 2
    if sys.stdout is None:   # started by the task, without a window
        sys.stdout = sys.stderr = (ROOT.parent / "snirh.log").open("w", encoding="utf-8", buffering=1)
    print(dt.datetime.now().isoformat(timespec="seconds"))
    try:
        update()
        return 0
    except Exception:
        traceback.print_exc()
        return 1
    finally:
        sys.stdout.flush()


if __name__ == "__main__":
    sys.exit(main())
