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

Dependencies: Python >= 3.11 and git, no packages.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import reservoirs
from archive import to_csv
from build_history import LINE, SERIES, WORKERS, ask, data_url, fetch_lists, listed_stations, series_text, stations, values

CODE = Path(__file__).resolve().parents[1]
ROOT = CODE              # the clone; `update` changes it to CLONE
STATE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/history/snirh.json"
AGAIN = 45               # days read again, because values arrive late
ACTIVE = 400             # days without values after which a series is asked for only once in ROUND days
ROUND = 30
MOST_FAILED = 0.2        # share of the requests
REFUSED = 3              # answers 403 after which nothing more is asked that day
HEAD = ("uid", "series", "date", "values")


def due(state: dict, today: dt.date) -> list[tuple[str, str, dt.date]]:
    """Series to ask for, each with its first day."""
    out = []
    for uid, series in sorted(state.items()):
        for name, last in sorted(series.items()):
            end = min(dt.date.fromisoformat(last), today)
            if name in SERIES and (today - end).days <= ACTIVE:
                out.append((uid, name, end - dt.timedelta(AGAIN)))
    return out


def quiet(state: dict, listed: list[dict], known: set[str], today: dt.date) -> list[tuple[str, str, dt.date | None]]:
    """Series without recent values, or never seen: a part of them each day, so that a station that
    comes back or gets a new sensor is found within ROUND days. Stations that are new in the list
    are asked at once. No first day means the whole series."""
    busy, out = {(u, n) for u, n, _ in due(state, today)}, []
    for s in listed:
        uid, new = s["uid"], bool(known) and s["uid"] not in known   # without an older list no station is new
        for i, name in enumerate(SERIES):
            if (uid, name) in busy or (not s["hourly"] and name not in ("rain", "tavg", "tmin", "tmax")):
                continue
            if new or (int(uid) + 7 * i) % ROUND == today.toordinal() % ROUND:
                last = state.get(uid, {}).get(name)
                out.append((uid, name, last and dt.date.fromisoformat(last) - dt.timedelta(AGAIN)))
    return out


def read_lists(folder: Path, known: set[str]) -> list[dict]:
    """The stations of today. A list with a tenth less than before is an error of the server."""
    fetch_lists(folder)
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


def download(jobs: list[tuple], today: dt.date) -> dict[tuple, str]:
    end, failed, refused = f"{today:%d/%m/%Y}", [], []
    print(f"{len(jobs)} series to ask")

    def one(job):
        uid, name, start = job
        if len(refused) >= REFUSED:
            return {}
        try:
            body = ask(data_url(uid, name, f"{start:%d/%m/%Y}", end), tries=3) if start else series_text(uid, name, today)
            if b"DATA," not in body:
                raise ValueError("no table")
            return rows_of(uid, name, body, today)
        except (OSError, ValueError) as e:
            failed.append((uid, name, str(e)))
            if getattr(e, "code", None) == 403:
                refused.append(uid)
            return {}

    with ThreadPoolExecutor(WORKERS) as pool:
        out = {k: v for rows in pool.map(one, jobs) for k, v in rows.items()}
    if len(refused) >= REFUSED:
        raise RuntimeError("SNIRH refuses this computer (403): the download stopped. The next one recovers the days")
    print(f"{len(jobs)} series asked, {len(failed)} failed, {len(out)} days with values", *failed[:5], sep="\n")
    if not jobs or len(failed) > MOST_FAILED * len(jobs):
        raise RuntimeError("SNIRH did not answer to most requests" if jobs else "no active series")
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
    today = dt.date.today()
    with urllib.request.urlopen(STATE, timeout=60) as r:
        state = json.load(r)
    lists = ROOT / "data/snirh/lists"
    known = {s["uid"] for s in listed_stations(lists)} if lists.exists() else set()
    with tempfile.TemporaryDirectory() as t:
        fresh, listed = Path(t), []
        try:
            listed = read_lists(fresh, known)
        except (OSError, ValueError, StopIteration) as e:
            print("lists not read:", e)
        update_with(download(due(state, today) + quiet(state, listed, known, today), today), fresh if listed else None, lists, volumes(today))


def volumes(today: dt.date) -> dict:
    """Reservoirs. An error here does not stop the other values."""
    try:
        new = reservoirs.download(ROOT / "data/snirh/reservoirs", today)
        print(f"{len(new)} volumes of reservoirs")
        return new
    except Exception as e:
        print("reservoirs not read:", e)
        return {}


def update_with(new: dict[tuple, str], fresh: Path | None, lists: Path, dams: dict) -> None:
    for k in range(5):   # the hourly archive may push at the same moment
        git("fetch", "-q", "--depth", "1", "origin", "main")
        git("reset", "-q", "--hard", "origin/main")
        if fresh:
            new_lists(lists, fresh)
        merge(ROOT / "data/snirh", new)
        if dams:
            reservoirs.merge(ROOT / "data/snirh/reservoirs", dams)
        if not git("status", "--porcelain"):
            print("nothing new")
            return
        git("add", "data/snirh")
        git("commit", "-q", "-m", f"Add SNIRH observations up to {max(x[2] for x in new)}")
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
