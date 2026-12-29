#!/usr/bin/env python3
"""Store AEMET's warnings for the zones of Spain next to Portugal in one small file.

Usage:
    python scripts/spain.py              # writes data/spain/latest.json, once an hour at most

Dependencies: Python >= 3.11, standard library only.
Source: AEMET, via MeteoAlarm (EUMETNET), https://feeds.meteoalarm.org/, CC BY 4.0. MeteoAlarm
does not let a page of another site read the feed, so this runs in the archive.

File: read_at, until (end of the last day with messages) and the warnings above green that have not ended more than KEEP ago: zone (code of
MeteoAlarm, outlines in site/data/spain.json), type (number of MeteoAlarm), level (as published
by AEMET), start, end and sent (UTC). There is no history.

Methodological limits
- The feed keeps messages that were replaced. A message is left out when a newer one names it, or
  when a newer green one covers its zone, phenomenon and period.
- Times between two reads are not known: a warning can start or end up to one interval earlier.
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.client
import json
import sys
import urllib.request
from pathlib import Path

FEED = "https://feeds.meteoalarm.org/api/v1/warnings/feeds-spain"
USER_AGENT = "pt-meteo-watch (+https://github.com/PedroMMGoncalves/pt-meteo-watch)"
ZONES = Path(__file__).resolve().parents[1] / "site" / "data" / "spain.json"
LEVELS = ("green", "yellow", "orange", "red")
EVERY = dt.timedelta(minutes=50)
KEEP = dt.timedelta(hours=4)  # the time cursor of the page goes back 3 h
ERRORS = (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError, AttributeError, StopIteration)


def fetch() -> dict:
    request = urllib.request.Request(FEED, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=40) as r:
        return json.load(r)


def utc(text: str) -> dt.datetime:
    t = dt.datetime.fromisoformat(text)
    if t.tzinfo is None:
        raise ValueError(f"time without zone: {text}")
    return t.astimezone(dt.timezone.utc)


def iso(t: dt.datetime) -> str:
    return f"{t:%Y-%m-%dT%H:%M:%SZ}"


def read(payload: dict, zones: set[str], now: dt.datetime) -> tuple[dt.datetime, list[dict]]:
    """End of the period of the feed, and warnings in force or to come. Raises if the format changed: an unreadable source must
    never look like a day without warnings."""
    if not payload["warnings"]:
        raise ValueError("empty feed")  # there are always green messages
    messages, replaced, seen = [], set(), set()
    for entry in payload["warnings"]:
        a = entry["alert"]
        if a["status"] != "Actual":
            continue
        # "sender,identifier,sent" of each message that this one replaces
        replaced |= {r.split(",")[1] for r in (a.get("references") or "").split()}
        if a["msgType"] == "Cancel":
            continue
        info = next(i for i in a["info"] if i["language"].lower().startswith("es"))
        parameters = {p["valueName"]: p["value"] for p in info["parameter"]}
        level = parameters["awareness_level"].split(";")[1].strip().lower()
        kind = int(parameters["awareness_type"].split(";")[0])
        if level not in LEVELS:
            raise ValueError(f"level {level}")
        codes = {g["value"] for area in info["area"] for g in area["geocode"] if g["valueName"] == "EMMA_ID"}
        seen |= codes
        messages += [{"id": a["identifier"], "zone": z, "type": kind, "level": level, "start": utc(info["onset"]),
                      "end": utc(info["expires"]), "sent": utc(a["sent"])} for z in codes & zones]
    if missing := zones - seen:
        raise ValueError(f"zones not in the feed: {sorted(missing)}")
    messages = [w for w in messages if w["id"] not in replaced]
    green = [w for w in messages if w["level"] == "green"]
    out = {}
    for w in messages:
        if w["level"] == "green" or w["end"] < now - KEEP or any(
                (g["zone"], g["type"]) == (w["zone"], w["type"]) and g["sent"] > w["sent"]
                and g["start"] <= w["start"] and g["end"] >= w["end"] for g in green):
            continue
        row = {"zone": w["zone"], "type": w["type"], "level": w["level"], "start": iso(w["start"]), "end": iso(w["end"]), "sent": iso(w["sent"])}
        key = tuple(row.values())[:5]
        if key not in out or out[key]["sent"] > row["sent"]:
            out[key] = row
    return max(g["end"] for g in green), [out[k] for k in sorted(out)]


def main(argv=None, now=None, get=fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", type=Path, default=Path("data"))
    path = ap.parse_args(argv).data / "spain" / "latest.json"
    now = now or dt.datetime.now(dt.timezone.utc)
    if path.exists():
        read_at = dt.datetime.fromisoformat(json.loads(path.read_text("utf-8"))["read_at"])
        if now - read_at < EVERY:
            print("warnings of Spain: not due")
            return 0
    zones = {f["properties"]["code"] for f in json.loads(ZONES.read_text("utf-8"))["features"]}
    try:
        until, warnings = read(get(), zones, now)
    except ERRORS as e:
        print(f"FAILED warnings of Spain: {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    head = {"source": "AEMET, via MeteoAlarm (EUMETNET), CC BY 4.0; only zones next to Portugal", "read_at": f"{now:%Y-%m-%dT%H:%MZ}", "until": iso(until)}
    lines = ",\n".join(json.dumps(w, separators=(",", ":")) for w in warnings)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(head)[:-1] + ', "warnings": [\n' + lines + "\n]}\n", "utf-8", newline="\n")
    print(f"warnings of Spain: {len(warnings)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
