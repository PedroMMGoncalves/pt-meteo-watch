#!/usr/bin/env python3
"""Volume of the reservoirs in SNIRH, once a day. Used by snirh.py on the computer that downloads.

Reads   CLONE/data/snirh/reservoirs/list.csv   uid, code, name, river (made by build_reservoirs.py)
Writes  CLONE/data/snirh/reservoirs/YYYY-MM.csv   uid, date, volume (1000 m3, last hour of the day)
        CLONE/data/snirh/reservoirs/latest.csv    uid, date, volume, before_date, before

One request has up to 45 reservoirs, so two are enough. Some reservoirs send a value a day and others
one a week, some days late: the last 30 days are asked again. `before` is the value nearest to 7 days
earlier, from 5 to 10 days. Values are not corrected here.

The table of SNIRH does not say which column is of which reservoir, and leaves out the columns without
the parameter. A table with another number of columns is therefore refused.

Dependencies: Python >= 3.11, no packages.
"""
from __future__ import annotations

import csv
import datetime as dt
import re
from pathlib import Path

from archive import to_csv
from build_history import SITE, ask

VOLUME = "354895398"     # "Volume armazenado na última hora", 1000 m3
BATCH, AGAIN = 45, 30
HEAD, LATEST = ("uid", "date", "volume"), ("uid", "date", "volume", "before_date", "before")
DAY = re.compile(r"(\d\d)/(\d\d)/(\d{4}) \d\d:\d\d,")


def parse(text: str, uids: list[str], today: dt.date) -> dict[tuple[str, str], str]:
    """{(uid, date): volume} of one table."""
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith("DATA,")), None)
    if start is None or start + 1 >= len(lines):
        raise ValueError("no table")
    if (columns := lines[start + 1].split(",").count("FLAG")) != len(uids):
        raise ValueError(f"{columns} columns for {len(uids)} reservoirs")
    out = {}
    for line in lines[start + 2:]:
        if m := DAY.match(line):
            day, cells = f"{m[3]}-{m[2]}-{m[1]}", line.split(",")[1::2]
            if day <= today.isoformat():
                out |= {(uid, day): v.strip() for uid, v in zip(uids, cells) if re.fullmatch(r"\s*\d+(\.\d+)?\s*", v)}
    return out


def download(folder: Path, today: dt.date, ask=ask) -> dict[tuple[str, str], str]:
    with (folder / "list.csv").open(encoding="utf-8", newline="") as f:
        uids = [r["uid"] for r in csv.DictReader(f) if r["uid"].isdigit()]
    out = {}
    a, b = today - dt.timedelta(AGAIN), today + dt.timedelta(1)   # the end is at 00:00
    for k in range(0, len(uids), BATCH):
        part = uids[k:k + BATCH]
        url = f"{SITE}/paraCSV/dados_csv.php?sites={','.join(part)}&pars={VOLUME}&tmin={a:%d/%m/%Y}&tmax={b:%d/%m/%Y}&formato=csv"
        out |= parse(ask(url, tries=3).decode("latin-1"), part, today)
    return out


def read(path: Path) -> dict[tuple[str, str], str]:
    if not path.exists():
        return {}
    with path.open(encoding="utf-8", newline="") as f:
        return {(r["uid"], r["date"]): r["volume"] for r in csv.DictReader(f)}


def merge(folder: Path, new: dict[tuple[str, str], str]) -> None:
    """New values replace old ones, and nothing is deleted."""
    months: dict[str, dict] = {}
    for k, v in new.items():
        months.setdefault(k[1][:7], {})[k] = v
    for month, rows in months.items():
        path = folder / f"{month}.csv"
        path.write_bytes(to_csv(HEAD, [(*k, v) for k, v in sorted((read(path) | rows).items())]))
    (folder / "latest.csv").write_bytes(to_csv(LATEST, latest([p for p in sorted(folder.glob("[12]*.csv"))[-4:]])))


def latest(paths: list[Path]) -> list[tuple]:
    by: dict[str, dict[dt.date, str]] = {}
    for p in paths:
        for (uid, day), v in read(p).items():
            by.setdefault(uid, {})[dt.date.fromisoformat(day)] = v
    out = []
    for uid, days in sorted(by.items()):
        last = max(days)
        near = [d for d in days if 5 <= (last - d).days <= 10]
        before = min(near, key=lambda d: (abs((last - d).days - 7), d)) if near else None
        out.append((uid, last.isoformat(), days[last], before.isoformat() if before else "", days[before] if before else ""))
    return out
