#!/usr/bin/env python3
"""Keep the title, date and address of the notices to the population of civil protection: ANEPC for the
mainland, SRPCBA for the Azores and SRPC, IP-RAM for Madeira.

Usage:
    python scripts/notices.py [--data DIR] [--force]    # every 3 h

Writes DIR/notices/notices.csv, one row for each notice seen: date, title, url, seen_at,
and DIR/notices/latest.json, latest-a.json and latest-m.json with the last list of each source, for
the dashboard. Only these are kept, never the text, and the page links to the notice.

Sources, one request each:
- https://prociv.gov.pt/pt/avisos-a-populacao/ . The site refuses automatic requests for each
  notice, so they are not made.
- https://www.prociv.azores.gov.pt/_vo/rss/alertas/ , the feed of alerts of the Azores.
- https://procivmadeira.pt/ , the posts of the site of Madeira, given by its public interface.

Methodological limits
- Of the posts of Madeira, only those that are notices are kept, by category or title: one with
  another title can be missed. The site is new and does not have the notices of 2026 of the old one.
- The alerts of the Azores include the seismic bulletins. The feed only has the last ones.
- The list of ANEPC cuts titles at 60 characters: those end with an ellipsis here.
- The list of ANEPC says "Ativo" on notices that are weeks old, so the state is not kept.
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
from email.utils import parsedate_to_datetime
from pathlib import Path

from archive import ERRORS, USER_AGENT, SourceError, append_csv, describe, iso, log_run, read_csv, write_atomic
from keep import due

HOST = "https://prociv.gov.pt"
LIST = f"{HOST}/pt/avisos-a-populacao/"
AZORES = "https://www.prociv.azores.gov.pt"
MADEIRA = "https://procivmadeira.pt"
INFORMATION = 19  # category "Informação à População"
NOTICE = re.compile(r"\bavisos?\b(?! de abertura)|medidas (preventivas|de prevenção|de autoproteção)|agravamento|situação de (alerta|contingência)", re.I)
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


def azores(page: str) -> list[tuple[str, str, str]]:
    """The same from the feed of the Azores. It only has the last alerts, so it can be empty."""
    if "SRPCBA" not in page or "</rss>" not in page:
        raise SourceError("notices: the feed of the Azores has another format")
    out = []
    for item in re.findall(r"<item>(.*?)</item>", page, re.S):
        title, link, day = (re.search(rf"<{k}>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</{k}>", item, re.S) for k in ("title", "link", "pubDate"))
        url = html.unescape(link[1]).strip()
        if not url.startswith(f"{AZORES}/"):
            raise SourceError("notices: address of another site in the feed of the Azores")
        out.append((parsedate_to_datetime(day[1]).astimezone(dt.timezone.utc).date().isoformat(), " ".join(html.unescape(title[1]).split()), url))
    return out


def madeira(page: str) -> list[tuple[str, str, str]]:
    """The same from the posts of Madeira. Most are news: only those in the category of information
    to the population, or with a title of a notice, are kept."""
    posts = json.loads(page)
    if not isinstance(posts, list) or not posts:
        raise SourceError("notices: no post in the answer of Madeira")
    out = []
    for p in posts:
        title = " ".join(html.unescape(p["title"]["rendered"]).split())
        if not p["link"].startswith(f"{MADEIRA}/"):
            raise SourceError("notices: address of another site in the answer of Madeira")
        if INFORMATION in p["categories"] or NOTICE.search(title):
            out.append((dt.date.fromisoformat(p["date"][:10]).isoformat(), title, p["link"]))
    return out


# Name in the log of the runs, letter of the region, address, reader
SOURCES = (("notices", "c", LIST, listed),
           ("notices_azores", "a", f"{AZORES}/_vo/rss/alertas/", azores),
           ("notices_madeira", "m", f"{MADEIRA}/wp-json/wp/v2/posts?per_page=20&_fields=date,title,link,categories", madeira))


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    ap.add_argument("--force", action="store_true", help="read now, even if the last reading is recent")
    a = ap.parse_args(argv)
    now = now or dt.datetime.now(dt.timezone.utc)
    folder, failed = a.data / "notices", 0
    for name, region, url, reader in SOURCES:
        if not a.force and not due(a.data, name, now, INTERVAL):
            print(f"{name}: not due")
            continue
        try:
            found = reader(get(url))
        except ERRORS as e:  # the others are still read
            log_run(a.data, now, name, "error", message=describe(e))
            print(f"FAILED {name}: {describe(e)}", file=sys.stderr)
            failed = 1
            continue
        known = {(r["url"], r["title"]) for r in read_csv(folder / "notices.csv")}
        rows = [(*n, iso(now)) for n in sorted(found) if (n[2], n[1]) not in known]
        if rows:
            append_csv(folder / "notices.csv", HEADER, rows)
        # One file for each region, so that a source that fails keeps its last reading
        file = folder / ("latest.json" if region == "c" else f"latest-{region}.json")
        write_atomic(file, (json.dumps({"read_at": iso(now), "notices": [dict(zip(HEADER, n)) for n in found]}, ensure_ascii=False, indent=1) + "\n").encode())
        log_run(a.data, now, name, "ok", "", len(found), len(rows), 1)
        print(f"{name}: {len(rows)} new of {len(found)}")
    return failed


if __name__ == "__main__":
    sys.exit(main())
