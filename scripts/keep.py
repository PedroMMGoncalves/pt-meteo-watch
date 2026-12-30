#!/usr/bin/env python3
"""Keep what the sources replace and do not archive: fronts, warning criteria and fire risk.

Usage:
    python scripts/keep.py fronts   [--data DIR]            # after scripts/fronts.py
    python scripts/keep.py criteria [--data DIR] [--force]  # once a day
    python scripts/keep.py fire     [--data DIR] [--force]  # every 6 h

Writes
    DIR/fronts/YYYY-MM.jsonl    one line for each chart, by month of publication
    DIR/criteria/<time>.txt     text of IPMA's page of warning criteria, one file per version
    DIR/fire/YYYY.csv           IPMA's fire risk class of each mainland municipality, one row per day
    DIR/fire/tomorrow-YYYY.csv  the same, forecast on the day before

Nothing is written when nothing is new. Each reading of IPMA is recorded in DIR/runs, so
"no change" can be told from "not read".

Dependencies: Python >= 3.11, standard library only.

Methodological limits
- Fronts: a chart that was replaced between two runs is not seen. The lines are thinned:
  no point is moved by more than 0.02 degrees, less than half a pixel of the charts.
- Criteria: the time of a file is when the change was first read, not when IPMA made it.
- Fire risk: a forecast of danger, not an observation of fires. Mainland only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import sys
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

from archive import (BASE, ERRORS, USER_AGENT, SourceError, append_csv, describe, iso, log_run,
                     read_csv, write_atomic)

CRITERIA_URL = "https://www.ipma.pt/pt/enciclopedia/otempo/sam/index.html?page=criterios.xml"
FIRE_URL = BASE + "forecast/meteorology/rcm/rcm-d{}.json"  # 0 today, 1 tomorrow
# A little less than 24 h and 6 h, so that a run that starts slightly early is not skipped.
INTERVAL = {"criteria": dt.timedelta(hours=23, minutes=30), "fire": dt.timedelta(hours=5, minutes=30)}
TOLERANCE = 0.02  # degrees
FIRE_HEADER = ("date", "run", "file_date", "fetched_at")


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=40) as r:
        return r.read()


# ---------------------------------------------------------------------- fronts

def thin(line: list, tolerance: float = TOLERANCE) -> list:
    """Fewer points for the same shape (Douglas-Peucker)."""
    if len(line) < 3:
        return line
    (a, b), (x, y) = line[0], line[-1]
    length = math.hypot(x - a, y - b)
    away = [abs((x - a) * (b - q) - (a - p) * (y - b)) / length if length else math.hypot(p - a, q - b)
            for p, q in line]
    k = max(range(len(line)), key=away.__getitem__)
    if away[k] <= tolerance:
        return [line[0], line[-1]]
    return thin(line[:k + 1], tolerance)[:-1] + thin(line[k:], tolerance)


def compact(chart: dict) -> dict:
    """The same chart with 2 decimals and without points that do not change the lines."""
    def near(point):
        return [round(point[0], 2), round(point[1], 2), *point[2:]]

    lines = {kind: [{"line": [near(p) for p in thin(f["line"])], "symbols": [near(s) for s in f["symbols"]]}
                    for f in fronts] for kind, fronts in chart["lines"].items()}
    return {"published": chart["published"], "hours": chart["hours"], "valid": chart["valid"], "lines": lines}


def keep_fronts(data: Path) -> int:
    """Append the charts of fronts.json that are not in the history."""
    path, known, added = data / "fronts.json", {}, 0
    if not path.exists():
        return 0
    for chart in sorted(json.loads(path.read_text("utf-8"))["charts"], key=lambda c: (c["published"], c["hours"])):
        log = data / "fronts" / f"{chart['published'][:7]}.jsonl"
        if log not in known:
            old = log.read_text("utf-8").splitlines() if log.exists() else []
            known[log] = {(c["published"], c["hours"], c["valid"]) for c in map(json.loads, old)}
        key = (chart["published"], chart["hours"], chart["valid"])
        if key in known[log]:
            continue
        log.parent.mkdir(parents=True, exist_ok=True)
        with log.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(compact(chart), separators=(",", ":")) + "\n")
        known[log].add(key)
        added += 1
    return added


# -------------------------------------------------------------------- criteria

class Text(HTMLParser):
    """Titles, paragraphs and tables of a page. A cell that spans several rows is repeated
    in each one, so every row can be read alone. Over several columns, only titles are."""

    def __init__(self):
        super().__init__()
        self.out, self.words, self.row, self.spans, self.cell = [], [], None, {}, None

    def text(self) -> str:
        t = " ".join("".join(self.words).split())
        self.words = []
        return t

    def flush(self) -> None:
        """End of a paragraph outside tables."""
        t = self.text()
        if t:
            self.out.append(t)

    def close_cell(self) -> None:
        if self.cell is not None:
            title, cols, rows, t = *self.cell, self.text()
            self.cell = None
            self.carry()
            for i in range(cols):
                value = t if title or not i else ""
                self.spans[len(self.row)] = [rows - 1, value]
                self.row.append(value)

    def carry(self) -> None:
        """Copy the cells of the rows above that reach this one."""
        while self.spans.get(len(self.row), [0])[0] > 0:
            span = self.spans[len(self.row)]
            span[0] -= 1
            self.row.append(span[1])

    def close_row(self) -> None:
        if self.row is not None:
            self.close_cell()
            self.carry()
            if any(self.row):
                self.out.append(" | ".join(self.row))
            self.row = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table":
            self.flush()
            self.spans = {}
            self.out.append("")
        elif tag == "tr":
            self.close_row()
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.close_cell()
            self.words = []
            self.cell = tag == "th", int(a.get("colspan") or 1), int(a.get("rowspan") or 1)
        elif self.row is None and tag in ("h1", "h2", "h3", "h4", "p", "div", "li", "br"):
            self.flush()
        else:
            self.words.append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.row is not None:
            self.close_cell()
        elif tag == "tr":
            self.close_row()
        elif tag == "table":
            self.close_row()
            self.out.append("")
        elif self.row is None and tag in ("h1", "h2", "h3", "h4", "p", "div", "li"):
            self.flush()

    def handle_data(self, data):
        if self.row is None or self.cell is not None:
            self.words.append(data)


def criteria_text(page: str) -> str:
    """Text of the criteria, without menus, news and clock. Refuse an incomplete page."""
    m = re.search(r"<h2[^>]*>\s*Critérios de Emissão dos Avisos.*?(?=<!--\s*END CENTRAL)", page, re.S)
    if not m:
        raise SourceError("criteria: another page layout")
    p = Text()
    p.feed(m[0])
    p.close()
    p.flush()
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(p.out)).strip() + "\n"
    needed = ("Portugal Continental", "Madeira", "Açores", "Rajada", "Agitação Marítima", "Temperatura Máxima")
    missing = [w for w in needed if w not in text]
    if missing or text.count(" | ") < 200:
        raise SourceError(f"criteria: incomplete page {missing}")
    return text


def keep_criteria(data: Path, now: dt.datetime, get) -> tuple[int, int]:
    """Store the text only when it differs from the newest version."""
    text = criteria_text(get(CRITERIA_URL).decode("utf-8"))
    folder = data / "criteria"
    versions = sorted(folder.glob("*.txt"))
    if versions and versions[-1].read_text("utf-8").split("\n\n", 1)[1] == text:
        return text.count("\n"), 0
    head = f"Source: {CRITERIA_URL}\nRetrieved: {iso(now)}\n\n"
    write_atomic(folder / f"{now:%Y-%m-%dT%H%MZ}.txt", (head + text).encode())
    return text.count("\n"), 1


# ------------------------------------------------------------------- fire risk

def fire_classes(payload: object) -> tuple[tuple, dict[str, str]]:
    """Day, model run, date of the file and class (1 to 5) by municipality code."""
    values = {code: v["data"]["rcm"] for code, v in payload["local"].items()}
    if not values or any(type(v) is not int or not 1 <= v <= 5 for v in values.values()):
        raise SourceError("fire: no class from 1 to 5")
    day = dt.date.fromisoformat(payload["dataPrev"][:10])
    return (day.isoformat(), payload["dataRun"], payload["fileDate"]), {k: str(v) for k, v in values.items()}


def keep_fire(data: Path, now: dt.datetime, get) -> tuple[int, int]:
    """Today and tomorrow. Tomorrow comes last: if it fails, today is already saved."""
    parts = [keep_fire_day(data, now, get, *k) for k in ((0, ""), (1, "tomorrow-"))]
    return parts[0][0], sum(added for _, added in parts)


def keep_fire_day(data: Path, now: dt.datetime, get, ahead: int, name: str) -> tuple[int, int]:
    """Append the classes of one day. A revision by IPMA adds a row with a later fetched_at."""
    (day, run, file_date), values = fire_classes(json.loads(get(FIRE_URL.format(ahead))))
    folder = data / "fire"
    codes = sorted(values)
    # A new municipality needs another header, and old files are never rewritten.
    path = next((folder / f"{name}{day[:4]}{tail}.csv" for tail in ("", *(f"-{n}" for n in range(2, 100)))
                 if not (folder / f"{name}{day[:4]}{tail}.csv").exists()
                 or set(codes) <= set(read_header(folder / f"{name}{day[:4]}{tail}.csv"))))
    if path.exists() and len(codes) < len(read_header(path)) - len(FIRE_HEADER) - 28:
        raise SourceError(f"fire: only {len(codes)} municipalities")
    header = (*FIRE_HEADER, *codes) if not path.exists() else tuple(read_header(path))
    row = [values.get(c, "") for c in header[4:]]
    last = [r for r in read_csv(path) if r["date"] == day][-1:]
    if last and last[0]["run"] == run and [last[0][c] for c in header[4:]] == row:
        return len(values), 0
    append_csv(path, header, [(day, run, file_date, iso(now), *row)])
    return len(values), 1


def read_header(path: Path) -> list[str]:
    with path.open(encoding="utf-8") as f:
        return f.readline().rstrip("\n").split(",")


# ------------------------------------------------------------------------ main

def due(data: Path, dataset: str, now: dt.datetime, interval: dt.timedelta | None = None) -> bool:
    """The last reading without error is older than the interval."""
    last = max((r["fetched_at"] for path in sorted((data / "runs").glob("*.csv"))[-2:] for r in read_csv(path)
                if r["dataset"] == dataset and r["status"] == "ok"), default=None)
    return last is None or now - dt.datetime.fromisoformat(last) >= (interval or INTERVAL[dataset])


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("dataset", choices=("fronts", "criteria", "fire"))
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if a.dataset == "fronts":
        print(f"fronts: {keep_fronts(a.data)} charts added to the history")
        return 0
    if not a.force and not due(a.data, a.dataset, now):
        print(f"{a.dataset}: not due")
        return 0
    try:
        n, added = (keep_criteria if a.dataset == "criteria" else keep_fire)(a.data, now, get)
    except ERRORS as e:
        log_run(a.data, now, a.dataset, "error", message=describe(e))
        print(f"FAILED {a.dataset}: {describe(e)}", file=sys.stderr)
        return 1
    log_run(a.data, now, a.dataset, "ok", "", n, added, added)
    print(f"{a.dataset}: {'new version stored' if added else 'no change'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
