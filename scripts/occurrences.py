#!/usr/bin/env python3
"""Store when civil protection occurrences of natural hazards open and close, by municipality.

Usage:
    python scripts/occurrences.py [--data DIR]

Writes DIR/occurrences/YYYY-MM.csv, one row for each change seen, by month of reading:
    open     first reading with the occurrence
    changed  its type or municipality was corrected at the source
    closed   first reading without it

Source: ANEPC, open occurrences of the mainland, https://prociv.gov.pt. Only the types in CODES
(the same as in site/js/occurrences.js) and no address, locality or coordinates are asked for.
Dependencies: Python >= 3.11, standard library only.

Methodological limits
- Times are those of the readings, about one hour apart: a short occurrence can be missed.
- "closed" means that it left the list of open occurrences, not that the damage ended.
- An occurrence is a request for help. It is not a measure of severity, and its cause is not
  always the weather.
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
import urllib.parse
from pathlib import Path

from archive import ERRORS, SourceError, append_csv, describe, fetch, iso, log_run, read_csv

SERVICE = "https://services-eu1.arcgis.com/VlrHb7fn5ewYhX6y/arcgis/rest/services/OcorrenciasSite/FeatureServer/0/query"
CODES = (1101, 1103, 1107, 1115, 1125, 3101, 3103, 3105, 3301, 3309, 3313, 3315, 3329)
FIELDS = ("Numero", "CodNatureza", "Natureza", "Concelho", "DataOcorrencia")
SIZE, PAGES = 1000, 10
HEADER = ("seen_at", "event", "number", "code", "type", "municipality", "started_at")


def parse(payload: object, old: dict[str, tuple] | None = None) -> dict[str, tuple]:
    """Open occurrences by number. An incomplete answer is an error: it would close the others.
    A record without all its fields stays as it was in `old`, or waits for the next reading."""
    if not isinstance(payload, dict) or not isinstance(payload.get("features"), list) or payload.get("exceededTransferLimit"):
        raise SourceError("occurrences: another format or incomplete list")
    out = {}
    for f in payload["features"]:
        a = f["attributes"]
        if a.get("Numero") in (None, ""):
            raise SourceError("occurrences: record without number")
        if any(a.get(k) in (None, "") for k in FIELDS) or a["CodNatureza"] not in CODES:
            if (n := str(a["Numero"])) in (old or {}):
                out[n] = old[n]
            print(f"incomplete record {n}", file=sys.stderr)
            continue
        start = dt.datetime.fromtimestamp(a["DataOcorrencia"] / 1000, dt.timezone.utc)
        kind = a["Natureza"].split(" - ", 1)[-1].strip()
        out[str(a["Numero"])] = (str(a["CodNatureza"]), kind, a["Concelho"].strip(), iso(start))
    return out


def still_open(folder: Path) -> dict[str, tuple]:
    """Occurrences open at the last reading, from all the changes stored."""
    now = {}
    for path in sorted(folder.glob("*.csv")):
        for r in read_csv(path):
            if r["event"] == "closed":
                now.pop(r["number"], None)
            else:
                now[r["number"]] = (r["code"], r["type"], r["municipality"], r["started_at"])
    return now


def changes(old: dict, new: dict, at: str) -> list[tuple]:
    rows = [(at, "changed" if n in old else "open", n, *v) for n, v in sorted(new.items()) if old.get(n) != v]
    return rows + [(at, "closed", n, *v) for n, v in sorted(old.items()) if n not in new]


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    a = ap.parse_args(argv)
    now, folder = now or dt.datetime.now(dt.timezone.utc), a.data / "occurrences"
    query = urllib.parse.urlencode({"where": f"CodNatureza IN ({','.join(map(str, CODES))})", "outFields": ",".join(FIELDS),
                                    "returnGeometry": "false", "orderByFields": "Numero", "resultRecordCount": SIZE, "f": "json"})
    try:
        old, new = still_open(folder), {}
        for page in range(PAGES):  # the service gives at most 2000 at a time
            answer = get(f"{SERVICE}?{query}&resultOffset={page * SIZE}")[0]
            more = isinstance(answer, dict) and answer.get("exceededTransferLimit")
            new |= parse({**answer, "exceededTransferLimit": False} if more else answer, old)
            if not more:
                break
        else:
            raise SourceError("occurrences: incomplete list")
    except ERRORS as e:
        log_run(a.data, now, "occurrences", "error", message=describe(e))
        print(f"FAILED occurrences: {describe(e)}", file=sys.stderr)
        return 1
    rows = changes(old, new, iso(now))
    if rows:
        append_csv(folder / f"{now:%Y-%m}.csv", HEADER, rows)
    log_run(a.data, now, "occurrences", "ok", "", len(new), len(rows), int(bool(rows)))
    print(f"occurrences: {len(new)} open, {len(rows)} changes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
