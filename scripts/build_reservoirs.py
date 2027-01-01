#!/usr/bin/env python3
"""Build the list of the reservoirs of SNIRH, with their highest and their usual volume.

Usage: python scripts/build_reservoirs.py RAW   (run by hand, once a year or to add a reservoir)

RAW has stations.csv (uid, code, name, river, district, latitude, longitude) and <uid>.gz, the whole
series of "Volume armazenado na última hora" of each one, as downloaded from SNIRH on 1 January 2027.
It is kept in the release "snirh-base", file reservoirs.tar.

Writes
- site/data/reservoirs.json    for each reservoir: uid, name, river, area, at, since, max, usual
- data/snirh/reservoirs/list.csv    what scripts/reservoirs.py asks for every day
- data/snirh/reservoirs/YYYY-MM.csv of the last 60 days, and latest.csv, when they do not exist yet

Method
- Only reservoirs with a value in the last 60 days of RAW.
- Errors of the source: a value of 0 or less, or more than 1.5 times the 95th percentile, is not used
  (for example 90 102 050 where the usual is 100 000),
  and neither is one 8 % above the median of the values up to 3 days before and after, when there are two or more.
  With 10 years or more, a value is also not used when 10 % above the third highest of the yearly maxima.
- `max` is the highest value left, in 1000 m3. It is not the capacity of the project, which no open
  official table gives. `since` is the year of the first value.
- `usual`: 25 %, 50 % and 75 % of the medians of each calendar month, one for each year, with 10
  years or more since 1990. The years before the reservoir first had 90 % of `max` are the first
  filling, and are not used. Reservoirs with fewer years have null.
"""
from __future__ import annotations

import csv
import datetime as dt
import gzip
import json
import re
import statistics
import sys
from pathlib import Path

import reservoirs
from archive import to_csv
from build_history import LINE, title

ROOT = Path(__file__).resolve().parents[1]
AREAS = {"VIANA DO CASTELO": "VCT", "ÉVORA": "EVR", "VISEU": "VIS", "VILA REAL": "VRL", "BEJA": "BJA", "LISBOA": "LSB", "COIMBRA": "CBR", "BRAGANÇA": "BGC", "LEIRIA": "LRA",
         "AVEIRO": "AVR", "BRAGA": "BRG", "CASTELO BRANCO": "CBO", "SANTARÉM": "STM", "PORTO": "PTO", "PORTALEGRE": "PTG", "SETÚBAL": "STB", "GUARDA": "GDA", "FARO": "FAR"}
RECENT, YEARS, FIRST, FULL = 60, 10, 1990, 0.9


def clean(values: dict[dt.date, float]) -> dict[dt.date, float]:
    good = {d: v for d, v in values.items() if v > 0}
    if not good:
        return {}
    high = sorted(good.values())[int(len(good) * 0.95)]
    days = sorted(d for d, v in good.items() if v <= 1.5 * high)
    out = {}
    for i, d in enumerate(days):
        near = [good[e] for e in days[max(0, i - 2):i] + days[i + 1:i + 3] if abs((e - d).days) <= 3]
        if len(near) < 2 or good[d] <= 1.08 * statistics.median(near):
            out[d] = good[d]
    years: dict[int, float] = {}
    for d, v in out.items():
        years[d.year] = max(v, years.get(d.year, 0))
    if len(years) >= YEARS:
        top = 1.1 * sorted(years.values())[-3]
        out = {d: v for d, v in out.items() if v <= top}
    return out


def usual(values: dict[dt.date, float]) -> list[list[float]] | None:
    """Quartiles of each calendar month, or None."""
    top = max(values.values())
    full = min(d for d, v in values.items() if v >= FULL * top)
    by: dict[tuple, list[float]] = {}
    for d, v in values.items():
        if d >= full and d.year >= FIRST:
            by.setdefault((d.month, d.year), []).append(v)
    out = []
    for m in range(1, 13):
        years = [statistics.median(l) for (k, _), l in by.items() if k == m]
        if len(years) < YEARS:
            return None
        out.append([round(q) for q in statistics.quantiles(years, n=4, method="inclusive")])
    return out


def short(name: str) -> str:
    name = re.sub(r"\s*\(R\.E\.\)", "", name)
    return title(re.sub(r"^ALBUFEIRA (D[AEO] )?", "", name)).strip()


def main(raw: Path) -> None:
    with (raw / "stations.csv").open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    series = {}
    for r in rows:
        path = raw / f"{r['uid']}.gz"
        got = {dt.date(int(y), int(m), int(d)): float(v) for d, m, y, _, v in LINE.findall(gzip.decompress(path.read_bytes()))} if path.exists() else {}
        if got := clean(got):
            series[r["uid"]] = got
    last = max(max(v) for v in series.values())
    out = []
    for r in rows:
        v = series.get(r["uid"])
        if v and (last - max(v)).days <= RECENT:
            out.append({"uid": r["uid"], "code": r["code"], "name": short(r["name"]), "river": title(re.split(r" OU ", r["river"])[0]), "area": AREAS.get(r["district"], ""),
                        "at": [float(r["latitude"]), float(r["longitude"])], "since": min(v).year, "max": round(max(v.values())), "usual": usual(v)})
    out.sort(key=lambda r: -r["max"])
    (ROOT / "site/data/reservoirs.json").write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in out) + "\n]\n", encoding="utf-8", newline="\n")
    folder = ROOT / "data/snirh/reservoirs"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "list.csv").write_bytes(to_csv(("uid", "code", "name", "river"), [(r["uid"], r["code"], r["name"], r["river"]) for r in out]))
    if not (folder / "latest.csv").exists():
        reservoirs.merge(folder, {(r["uid"], d.isoformat()): f"{v:g}" if v < 1e6 else f"{v:.0f}" for r in out for d, v in series[r["uid"]].items() if (last - d).days <= RECENT})
    print(f"ok reservoirs: {len(out)}, {sum(r['usual'] is not None for r in out)} with usual values, last {last}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
