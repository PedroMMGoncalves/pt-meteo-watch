#!/usr/bin/env python3
"""Keep the title, date and address of the notices to the population of civil protection (ANEPC).

Usage:
    python scripts/notices.py [--data DIR] [--force]    # every 3 h

Writes DIR/notices/notices.csv, one row for each notice seen: date, title, url, seen_at,
and DIR/notices/latest.json with the first page of the list, for the dashboard.
Only these are kept, never the text, and the page links to the notice of ANEPC.

Source: https://prociv.gov.pt/pt/avisos-a-populacao/ , one request. The site refuses automatic
requests for each notice, so they are not made.

Methodological limits
- The list cuts titles at 60 characters: those end with an ellipsis here.
- The list says "Ativo" on notices that are weeks old, so the state is not kept.
- `date` is the day of publication. The notice does not say in a fixed way when it ends.
- When the page changes its format the script fails and the last notices stay.

Dependencies: Python >= 3.11, standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

from archive import ERRORS, USER_AGENT, SourceError, append_csv, describe, iso, log_run, read_csv, write_atomic
from keep import due

HOST = "https://prociv.gov.pt"
LIST = f"{HOST}/pt/avisos-a-populacao/"
INTERVAL = dt.timedelta(hours=2, minutes=45)
HEADER = ("date", "title", "url", "seen_at")
CUT = 58  # characters of a title that the list may have cut
ITEM = re.compile(r"window\.location\.href='(/pt/avisos-a-populacao/[\w%.-]+/)'(.*?)(?=window\.location\.href=|\Z)", re.S)
DATE = re.compile(r">\s*(\d\d)\.(\d\d)\.(\d{4})\s*<")
TITLE = re.compile(r"<p class=\"?h3-style[^>]*>([^<]*)<")


def fetch(url: str) -> str:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=25) as r:
        return r.read(2_000_000).decode("utf-8", "replace")


def listed(page: str) -> list[tuple[str, str, str]]:
    """[(date, title, address)] of the list. A list without notices is an error: there are always old ones."""
    out = []
    for path, rest in ITEM.findall(page):
        day, title = DATE.search(rest), TITLE.search(rest)
        text = " ".join(html.unescape(title[1]).split()) if title else ""
        if day and text:
            cut = "…" if len(html.unescape(title[1]).strip("\r\n")) >= CUT else ""
            out.append((dt.date(int(day[3]), int(day[2]), int(day[1])).isoformat(), text + cut, HOST + path))
    if not out:
        raise SourceError("notices: no notice in the page")
    return out


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    if not a.force and not due(a.data, "notices", now, INTERVAL):
        print("notices: not due")
        return 0
    folder = a.data / "notices"
    try:
        found = listed(get(LIST))
    except ERRORS as e:
        log_run(a.data, now, "notices", "error", message=describe(e))
        print(f"FAILED notices: {describe(e)}", file=sys.stderr)
        return 1
    known = {(r["url"], r["title"]) for r in read_csv(folder / "notices.csv")}
    rows = [(*n, iso(now)) for n in sorted(found) if (n[2], n[1]) not in known]
    if rows:
        append_csv(folder / "notices.csv", HEADER, rows)
    write_atomic(folder / "latest.json", (json.dumps({"read_at": iso(now), "notices": [dict(zip(HEADER, n)) for n in found]}, ensure_ascii=False, indent=1) + "\n").encode())
    log_run(a.data, now, "notices", "ok", "", len(found), len(rows), 1)
    print(f"notices: {len(rows)} new of {len(found)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
