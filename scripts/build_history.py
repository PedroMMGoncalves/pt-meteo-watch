#!/usr/bin/env python3
"""Historical series of SNIRH and IPMA, for the branch "history".

SNIRH answers 403 to GitHub Actions, so `fetch` was run once by hand and its files are in the
release "snirh-base". New values come from scripts/snirh.py, in RAW/updates, and
.github/workflows/history.yml runs `build`.

Usage:
    python scripts/build_history.py fetch RAW        # download what is missing in the folder RAW
    python scripts/build_history.py build RAW OUT    # tests, daily and monthly files in OUT

Sources
- SNIRH (Agencia Portuguesa do Ambiente): daily rain, temperature read once a day, and hourly
  temperature and wind of its three weather networks. A daily value has the date of its reading
  at 09:00 and belongs to the 24 h before (compared with the hourly rain of 3 stations: equal in
  more than 99 % of 4200 days). Hourly values become a day from 00 to 23 h, as published, with 18 h or more.
- IPMA: long monthly series of 17 stations and of the mainland, and the days of Lisbon.

Dependencies: Python >= 3.11 and, for the old Excel file of Lisbon, xlrd.
"""
from __future__ import annotations

import argparse
import collections
import csv
import datetime as dt
import functools
import gzip
import html
import http.cookiejar
import io
import json
import math
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from archive import to_csv
from episodes import FAR as FAR_DEGREES, in_ring

AREAS = Path(__file__).resolve().parents[1] / "site/data/areas.json"

SNIRH = "https://snirh.apambiente.pt"
SITE = f"{SNIRH}/snirh/_dadosbase/site"
IPMA = "https://api.ipma.pt/open-data/observation/climate/monthly-long-series"
NETWORKS = {"c": "920123704", "a": "111307213", "m": "100406020"}
SERIES = {"rain": "413026594", "tavg": "490270830", "tmax": "1852", "tmin": "1853", "temp_h": "100745177", "wind_h": "100750606", "wmax_h": "100750612",
          "humidity": "439882260", "radiation": "490269378", "evaporation": "100733600"}
WORKERS = 4              # requests at the same time: a public service
# Position, from the description in each file. Ponta Delgada has the position of another station
# there, so its own is used. `now` is the station of today with the same
# place in its name. The other four are in OLD, in site/js/networks.js.
LONG = {"11": ("Montalegre", 41.82, -7.78, 1005, "1210611"), "107": ("Coimbra, Bencanta", 40.20, -8.45, 35, "1210707"),
        "132": ("Santarém, Fonte Boa", 39.20, -8.73, 73, "1210734"), "170": ("Setúbal", 38.53, -8.88, 35, "1210770"),
        "205": ("Castelo Branco", 39.84, -7.48, 386, "1200570"), "320": ("Angra do Heroísmo", 38.66, -27.23, 52, ""),
        "360": ("Ponta Delgada", 37.74, -25.67, 36, ""), "522": ("Funchal", 32.63, -16.88, 58, "1200522"),
        "535": ("Lisboa, Geofísico", 38.717, -9.149, 77, "1200535"), "546": ("Porto, Serra do Pilar", 41.13, -8.60, 93, "1240546"),
        "549": ("Coimbra, Geofísico", 40.207, -8.417, 141, ""), "554": ("Faro", 37.017, -7.967, 8, "1200554"),
        "557": ("Évora", 38.57, -7.90, 309, ""), "562": ("Beja", 38.02, -7.87, 246, "1200562"),
        "568": ("Penhas Douradas", 40.42, -7.55, 1380, "1200568"), "571": ("Portalegre", 39.294, -7.421, 597, "1200571"),
        "575": ("Bragança", 41.80, -6.73, 690, "1200575"), "PT100": ("Portugal continental, média de cerca de 50 estações", None, None, None, "")}
LISBON = ("tmintmaxdaily_1855-2018_Lisbon-Geofisico.xlsx", "precdaily_1863-2018_Lisbon-Geofisico_28072020.xls")

# Records of mainland Portugal (Miranda do Douro and Penhas da Saúde, Amareleja), daily mm. Wind in m/s:
# mean of an hour, and maximum (176 km/h in Figueira da Foz, 13 October 2018)
TEMP, WIND, GUST, RAIN = (-16, 47.3), (0, 30), (0, 50), (0, 500)
SPIKE = 8                # °C in one hour, from both the hour before and the hour after
PEAK = 14                # °C, maximum or minimum of a day, from both the day before and the day after
STUCK = 12               # hours with the same value
CALM = 72                # hours of wind zero: a blocked sensor
CODE = (30, 4)           # m/s, a maximum with the same value this many times is an error code of the sensor
FACTOR = (15, 5)         # m/s, a maximum above this and above so many times the mean of the hour (usually 1.5 to 2.2)
HOURS = 18               # hours of a daily mean
LAPSE = 0.0065           # °C per m
FAR = 12                 # °C between the mean of a day and the neighbours
FAR_EXTREME = 15         # °C, minimum or maximum
CLIMATE = (4, 2, 90)     # times the quartile range (at least 2 °C) from the median of the month, with 90 days or more
DRY = 60                 # mm in a month at the neighbours, with zero at the station
ALONE = {"rain": (100, 10), "wind_max": (30, 10)}   # mm or m/s in a day, and the most at the neighbours around it
NEAR_KM, LEAST, MOST = 30, 3, 8
# Doubtful rain, which stays in the files with a mark: mm, times what is expected from the neighbours
# (their median times the usual ratio of the station to them), times the most at any of them
DAY_FAR = (60, 5, 2)     # one day, with the neighbours on the day before and after as well
SUM_FAR = (100, 3, 1.5)  # five days, because a gauge can count too much for days
LOW = (80, 0.1, 0.33)    # five days with 80 mm expected and less than a tenth: a blocked gauge
LONG_LOW = (200, 0.25, 0.4)  # six months with 200 mm expected, less than a quarter, and 0.4 of the second driest neighbour
# A month with 5 % of the usual rain of the station (60 mm or more, of 10 years) when two neighbours had half of
# theirs. This comes first: in the winter of 2018-2019 most gauges of some areas failed together, and the
# median of the neighbours was wrong.
EMPTY = (60, 0.05, 0.5, 10)
# Doubtful temperature and wind, which have fewer stations: neighbours up to 60 km
WIDE_KM = 60
TEMP_FAR = (12, 8)       # °C from the median of the neighbours, and outside all of them by so much
WIND_FAR = (20, 3.5, 2.5, 15)  # m/s, times the most at any neighbour; 2.5 times up to 15 days from such a day

DAY = ("date", "rain", "temp", "tmin", "tmax", "wind", "wind_max", "humidity", "radiation", "evaporation")
MEAN = tuple(k for k in DAY[2:] if k != "wind_max")   # the rain is a sum
COUNTS = ("year", "days_rain", "rain_10", "rain_20", "rain_50", "dry_run", "days_temp", "frost", "tropical", "hot")
WET = 1                  # mm of a day with rain, for the longest dry spell
WHOLE = 0.95             # share of the days of a year needed to count
LIMITS = {"humidity": (5, 100), "evaporation": (0, 20)}   # %, mm in a day
SAME = 10                # days with the same humidity
MONTH = ("period", "rain", "days_rain", "temp", "tmin", "tmax", "days_temp", "wind", "days_wind", "wind_max",
         "humidity", "radiation", "evaporation", "et0", "doubt")
STATION = ("id", "source", "code", "name", "area", "lat", "lon", "altitude", "status", "now", "from", "to", "days_rain", "days_temp", "days_wind",
           "rain_year", "years", "rain_max", "rain_max_day", "wind_max", "wind_max_day", "tmax", "tmax_day", "tmin", "tmin_day", "excluded", "daily",
           "rain_from", "wind_max_from", "tmax_from", "tmin_from", "doubt")
RECENT = ("id", "name", "lat", "lon", "from", "to", "rain", "rain_day", "wind_max", "wind_max_day", "temp", "tmin", "tmax", "temp_day")
EVENT = ("rain", "wind_max", "tmin", "tmax")   # variables of the report of an event
LATEST = 30              # days after which a last value is not written for the map
FLAG = ("id", "variable", "from", "to", "values", "test", "action")


# --------------------------------------------------------------------- fetch

def ask(url: str, data: bytes | None = None, opener=None, tries: int = 4) -> bytes:
    for k in range(tries):
        try:
            r = (opener.open if opener else urllib.request.urlopen)(req(url, data), timeout=120)
            body = r.read()
            return gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body
        except OSError as e:
            if k == tries - 1 or getattr(e, "code", None) == 403:   # a refusal is not asked again
                raise
            time.sleep(5 * (k + 1))
    raise AssertionError


def req(url, data=None):
    return urllib.request.Request(url, data, {"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"})


def data_url(uid: str, series: str, a: str, b: str) -> str:
    return f"{SITE}/paraCSV/dados_csv.php?sites={uid}&pars={SERIES[series]}&tmin={a}&tmax={b}&formato=csv"


def series_text(uid: str, series: str, today: dt.date, ask=ask) -> bytes:
    """The whole series. The server fails with some long ones, which are read in parts."""
    end = f"{today:%d/%m/%Y}"
    try:
        out = ask(data_url(uid, series, "01/01/1850", end), tries=2)
    except OSError:
        cuts = [2000, 2004, 2008, 2012, 2016, 2020, 2024, today.year + 1]
        out = b"".join(ask(data_url(uid, series, f"01/01/{a}", f"31/12/{b - 1}")) for a, b in zip([1850, *cuts], cuts))
    if b"DATA," not in out:
        raise ValueError(f"no table for {uid} {series}")
    return out


def fetch_lists(folder: Path, ask=ask) -> None:
    """The map and the list of the stations of each network, for stations()."""
    folder.mkdir(parents=True, exist_ok=True)
    for net, code in NETWORKS.items():
        cookies = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        home = f"{SNIRH}/index.php?idMain=2&idItem=1"
        ask(home, opener=cookies)
        ask(home, urllib.parse.urlencode({"f_redes_seleccao[]": code, "aplicar_filtro": 1}).encode(), cookies)
        (folder / f"markers_{net}.xml").write_bytes(ask(f"{SITE}/xml/xml_listaestacoes.php", opener=cookies))
        (folder / f"list_{net}.csv").write_bytes(ask(f"{SITE}/paraCSV/lista_csv.php?obj_janela=INFO_ESTACOES&s_cover={code}&tp_lista=&completa=1&formato=csv"))


def fetch(raw: Path) -> None:
    today = dt.date.today()
    fetch_lists(raw)
    jobs = [(s["uid"], s["hourly"]) for s in stations(raw)]

    def one(job):
        uid, hourly = job
        for name in SERIES:
            path = raw / f"{uid}_{name}.gz"
            if path.exists() or (name == "wmax_h" and not values(raw, uid, "wind_h")) or (name in ("wind_h", "humidity", "radiation", "evaporation") and not hourly) or (name == "temp_h" and not hourly and not values(raw, uid, "tavg")):
                continue
            try:
                path.write_bytes(gzip.compress(series_text(uid, name, today)))
            except (OSError, ValueError) as e:
                print("failed", uid, name, e, flush=True)

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(one, jobs))
    for name in (*(f"{k}-tx-tn-prec.xlsx" for k in LONG if k != "535"), "535-tx-tn-prec-press-hom.xlsx", *LISBON):
        if not (raw / name).exists():
            (raw / name).write_bytes(ask(f"{IPMA}/{name}"))


# ---------------------------------------------------------------------- read

def number(v: str) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def title(name: str) -> str:
    """SNIRH writes names in capitals."""
    words = re.sub(r"[^\W\d_]+", lambda m: m[0].capitalize(), name)
    words = re.sub(r"(?<=\s)(D[aeo]s?|E|À|Ao)(?=\s)", lambda m: m[0].lower(), words)
    return re.sub(r"\((Edia|Drapc|Eta)\)", lambda m: m[0].upper(), words)


def stations(raw: Path) -> list[dict]:
    """Stations of the first download, with the newer lists of scripts/snirh.py: new stations and
    changes of name, position or status. None is lost when SNIRH removes it."""
    out = {s["uid"]: s for s in listed_stations(raw)}
    if (newer := raw / "updates/lists").exists():
        out |= {s["uid"]: s for s in listed_stations(newer)}
    return list(out.values())


def listed_stations(raw: Path) -> list[dict]:
    """The numbers and positions of the map joined with the list, by code."""
    out = []
    for net in NETWORKS:
        text = (raw / f"list_{net}.csv").read_bytes().decode("latin-1").splitlines()
        head = next(i for i, line in enumerate(text) if line.startswith("CÓDIGO,"))
        listed = {}
        for r in csv.reader(text[head:]):
            if r and r[0] == "CÓDIGO":
                names = r
            elif len(r) >= len(names) - 1 and "/" in r[0]:
                listed[r[0].strip()] = dict(zip(names, r))
        marks = (raw / f"markers_{net}.xml").read_text(encoding="utf-8")
        for m in re.findall(r"<marker\s([^>]*)/?>", marks):
            a = dict(re.findall(r'(\w+)="([^"]*)"', m))
            label = html.unescape(html.unescape(a.get("estacao") or a.get("estacao3") or "")).replace("■", "").strip()
            found = re.fullmatch(r"(.*)\(([^()]+)\)", label)
            code = (found[2] if found else label).strip()
            r = listed.get(code, {})
            lat, lon = number(a.get("lat")), number(a.get("lng"))
            out.append({"uid": a["site"], "code": code, "name": title((r.get("NOME") or (found[1] if found else label)).strip()), "lat": lat, "lon": lon,
                        "altitude": number(r.get("ALTITUDE (M)")), "status": r.get("ESTADO", "").strip("- ").lower(),
                        "hourly": net != "c" or r.get("TIPO ESTAÇÃO (AUTOMÁTICA)", "-") != "-" or r.get("ENTRADA FUNCIONAMENTO (AUTOMÁTICA)", "-") != "-"})
    return out


LINE = re.compile(rb"(?m)^(\d\d)/(\d\d)/(\d{4}) (\d\d):\d\d,(-?[\d.]+)")


def values(raw: Path, uid: str, series: str) -> dict:
    """{hour or date: value} of a downloaded file; hours count from the year 1."""
    path = raw / f"{uid}_{series}.gz"
    out, days, hourly = {}, {}, series.endswith("_h")
    for d, m, y, h, v in LINE.findall(gzip.decompress(path.read_bytes())) if path.exists() else ():
        key = days.get((y, m, d))
        if key is None:
            key = days[(y, m, d)] = dt.date(int(y), int(m), int(d)).toordinal()
        out[key * 24 + int(h) if hourly else key] = float(v)
    for date, got in updates(raw / "updates").get((uid, series), ()):
        key = dt.date.fromisoformat(date).toordinal()
        out.update({key * 24 + h: float(v) for h, v in enumerate(got.split()) if v != "-"} if hourly else {key: float(got)})
    return out


@functools.cache
def updates(folder: Path) -> dict[tuple, list]:
    """Values of scripts/snirh.py: {(uid, series): [(date, values)]}. They replace those of the base."""
    out: dict[tuple, list] = {}
    for path in sorted(folder.glob("*.csv")):
        with path.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                out.setdefault((r["uid"], r["series"]), []).append((r["date"], r["values"]))
    return out


# --------------------------------------------------------------------- tests

def runs(keys: list[int]):
    """Consecutive numbers as (first, last)."""
    out = []
    for k in keys:
        if out and k == out[-1][1] + 1:
            out[-1][1] = k
        else:
            out.append([k, k])
    return out


def test_hours(series: dict[int, float], kind: str) -> dict[int, str]:
    """Hours to leave out: {hour: test}."""
    lo, hi = {"temp": TEMP, "wind": WIND, "wind_max": GUST}[kind]
    bad = {h: "range" for h, v in series.items() if not lo <= v <= hi}
    good = {h: series[h] for h in sorted(series) if h not in bad}
    run: list[int] = []

    def close():
        if len(run) >= (CALM if kind != "temp" and good[run[0]] == 0 else STUCK):
            bad.update(dict.fromkeys(run, "stuck"))

    for h, v in good.items():
        if run and h == run[-1] + 1 and v == good[run[-1]]:
            run.append(h)
        else:
            if run:
                close()
            run = [h]
        if kind == "temp" and h - 1 in good and h + 1 in good:
            a, b = v - good[h - 1], v - good[h + 1]
            if a * b > 0 and min(abs(a), abs(b)) > SPIKE:
                bad[h] = "spike"
    if run:
        close()
    return bad


def test_wind(mean: dict[int, float], most: dict[int, float]) -> tuple[dict[int, str], dict[int, str]]:
    """Hours of the mean and of the maximum wind to leave out. A broken maximum says that the
    mean of the same hour, from the same sensor, is wrong too, and the other way round."""
    bad, worst = test_hours(mean, "wind"), test_hours(most, "wind_max")
    times = collections.Counter(v for v in most.values() if v >= CODE[0])
    worst.update({h: "code" for h, v in most.items() if times[v] >= CODE[1]})
    broken = dict(worst)
    for h, v in most.items():
        if h in mean and h not in worst:
            if h in bad:
                worst[h] = bad[h]
            elif v < mean[h] - 0.05:
                worst[h] = "order"
            elif v > FACTOR[0] and v > FACTOR[1] * mean[h]:
                worst[h] = "factor"
    bad.update({h: t for h, t in broken.items() if h in mean and h not in bad})
    return bad, worst


def by_day(series: dict[int, float], bad) -> dict[int, list[float]]:
    out: dict[int, list[float]] = {}
    for h, v in series.items():
        if h not in bad:
            out.setdefault(h // 24, []).append(v)
    return {d: v for d, v in out.items() if len(v) >= HOURS}


def station_days(raw: Path, uid: str) -> tuple[dict[int, dict], list[tuple]]:
    """Days of one station {ordinal: {rain, temp, tmin, tmax, wind, wind_max}} and what was left out."""
    days: dict[int, dict] = {}
    flags = []
    for d, v in values(raw, uid, "rain").items():
        if RAIN[0] <= v <= RAIN[1]:
            days.setdefault(d, {})["rain"] = v
        else:
            flags.append(("rain", d, d, 1, "range", "excluded"))
    # Read once a day: used where there are no hourly values
    once = {k: values(raw, uid, k) for k in ("tavg", "tmin", "tmax")}
    for d in {*once["tmin"], *once["tmax"], *once["tavg"]}:
        got = {k: once[k].get(d) for k in once}
        lo, hi, mid = got["tmin"], got["tmax"], got["tavg"]
        if any(v is not None and not TEMP[0] <= v <= TEMP[1] for v in got.values()):
            flags.append(("temp", d, d, 1, "range", "excluded"))
        elif None not in (lo, hi) and lo > hi:
            flags.append(("temp", d, d, 1, "order", "excluded"))
        else:
            days.setdefault(d, {}).update({n: v for n, v in (("temp", mid), ("tmin", lo), ("tmax", hi)) if v is not None})
    temp, wind, most = (values(raw, uid, k) for k in ("temp_h", "wind_h", "wmax_h"))
    bad_wind, bad_most = test_wind(wind, most)
    for name, series, bad in (("temp", temp, test_hours(temp, "temp")), ("wind", wind, bad_wind), ("wind_max", most, bad_most)):
        for test in sorted(set(bad.values())):
            flags += [(name, a // 24, b // 24, b - a + 1, test, "excluded") for a, b in runs(sorted(h for h, t in bad.items() if t == test))]
        for d in {h // 24 for h in bad}:  # the value read once a day came from the same sensor
            if name == "temp" and d in days:
                for k in ("temp", "tmin", "tmax"):
                    days[d].pop(k, None)
        for d, v in by_day(series, bad).items():
            row = days.setdefault(d, {})
            row[name] = max(v) if name == "wind_max" else round(statistics.fmean(v), 1)
            if name == "temp":
                row.update(tmin=min(v), tmax=max(v))
    odd = dict.fromkeys(unusual(days), "climate") | dict.fromkeys(peaks(days), "peak")
    for d, test in sorted(odd.items()):
        flags.append(("temp", d, d, 1, test, "excluded"))
        for k in ("temp", "tmin", "tmax"):
            days[d].pop(k, None)
    return days, flags


def peaks(days: dict[int, dict]) -> list[int]:
    """Days with a minimum or maximum far above, or far below, both the day before and the day after.
    The largest goes first, so that a good day beside a wrong one is not lost."""
    out = set()
    for k in ("tmin", "tmax"):
        v = {d: r[k] for d, r in days.items() if k in r}

        def jump(d):
            if d not in v or d - 1 not in v or d + 1 not in v:
                return 0
            a, b = v[d] - v[d - 1], v[d] - v[d + 1]
            return min(abs(a), abs(b)) if a * b > 0 else 0
        for _, d in sorted(((n, d) for d in v if (n := jump(d)) > PEAK), reverse=True):
            if jump(d) > PEAK:
                out.add(d)
                del v[d]
    return sorted(out)


def unusual(days: dict[int, dict]) -> list[int]:
    """Days with a minimum or maximum far from all others of the same month at the station."""
    out = set()
    for key in ("tmin", "tmax"):
        months: dict[int, list[tuple]] = {}
        for d, row in days.items():
            if key in row:
                months.setdefault(dt.date.fromordinal(d).month, []).append((row[key], d))
        for list_ in months.values():
            if len(list_) >= CLIMATE[2]:
                a, mid, b = statistics.quantiles([v for v, _ in list_], n=4)
                out |= {d for v, d in list_ if abs(v - mid) > CLIMATE[0] * max(b - a, CLIMATE[1])}
    return sorted(out)


def extraterrestrial(lat: float, day: int) -> float:
    """Radiation at the top of the atmosphere, MJ/m2 in a day (FAO-56, equation 21)."""
    j = 2 * math.pi * dt.date.fromordinal(day).timetuple().tm_yday / 365
    sun, phi = 0.409 * math.sin(j - 1.39), math.radians(lat)
    w = math.acos(max(-1, min(1, -math.tan(phi) * math.tan(sun))))
    return 37.586 * (1 + 0.033 * math.cos(j)) * (w * math.sin(phi) * math.sin(sun) + math.cos(phi) * math.cos(sun) * math.sin(w))


def hargreaves(tmin: float, tmax: float, ra: float) -> float:
    """Reference evapotranspiration, mm in a day (FAO-56, equation 52)."""
    return max(0.0, 0.0023 * ((tmin + tmax) / 2 + 17.8) * math.sqrt(max(0, tmax - tmin)) * 0.408 * ra)


def other_days(raw: Path, s: dict, days: dict[int, dict]) -> list[tuple]:
    """Adds humidity, radiation and evaporation, read as daily values. The radiation is a sum of
    24 hourly means in W/m2, which is Wh/m2, and cannot be more than at the top of the atmosphere."""
    flags = []
    for name in ("humidity", "radiation", "evaporation"):
        got = values(raw, s["uid"], name)
        if name == "radiation":
            got = {d: v * 0.0036 for d, v in got.items()}
        bad = {}
        for d, v in got.items():
            lo, hi = LIMITS.get(name) or (0, 0.9 * extraterrestrial(s["lat"], d))
            if not lo <= v <= hi:
                bad[d] = "range"
        if name == "humidity":
            run: list[int] = []
            for d in [*sorted(got), None]:
                if d is not None and run and d == run[-1] + 1 and got[d] == got[run[-1]]:
                    run.append(d)
                    continue
                if len(run) >= SAME:
                    bad.update(dict.fromkeys(run, "stuck"))
                run = [d]
        for test in sorted(set(bad.values())):
            flags += [(name, a, b, b - a + 1, test, "excluded") for a, b in runs(sorted(d for d, t in bad.items() if t == test))]
        for d, v in got.items():
            if d not in bad:
                days.setdefault(d, {})[name] = round(v, 1)
    return flags


def counts(days: dict[int, dict]) -> list[tuple]:
    """Days of each year above or below fixed limits, only in years with nearly all the days."""
    years: dict[int, list[int]] = {}
    for d in sorted(days):
        years.setdefault(dt.date.fromordinal(d).year, []).append(d)
    out = []
    for y, list_ in years.items():
        size = dt.date(y, 12, 31).timetuple().tm_yday
        rain = [(d, days[d]["rain"]) for d in list_ if "rain" in days[d]]
        temp = [days[d] for d in list_ if "tmin" in days[d] and "tmax" in days[d]]
        row = [y, len(rain), "", "", "", "", len(temp), "", "", ""]
        if len(rain) >= WHOLE * size:
            row[2:5] = [sum(v >= n for _, v in rain) for n in (10, 20, 50)]
            best = run = 0
            before = None
            for d, v in rain:  # a missing day ends the spell
                run = 0 if v >= WET else run + 1 if before == d - 1 else 1
                best, before = max(best, run), d
            row[5] = best
        if len(temp) >= WHOLE * size:
            row[7:] = [sum(t["tmin"] < 0 for t in temp), sum(t["tmin"] >= 20 for t in temp), sum(t["tmax"] >= 35 for t in temp)]
        if row[2] != "" or row[7] != "":
            out.append(tuple(row))
    return out


def km(a: dict, b: dict) -> float:
    return 111.2 * math.hypot(a["lat"] - b["lat"], (a["lon"] - b["lon"]) * math.cos(math.radians((a["lat"] + b["lat"]) / 2)))


def neighbours(s: dict, all_: list[dict], limit: float = NEAR_KM) -> list[dict]:
    if s["lat"] is None:
        return []
    near = sorted((d, o["uid"], o) for o in all_ if o is not s and o["lat"] is not None and (d := km(s, o)) <= limit)
    return [o for *_, o in near]


def middle(v: list[float]) -> float | None:
    return statistics.median(v) if len(v) >= LEAST else None


def doubtful(days: dict[int, dict], near: list[dict[int, dict]]) -> dict[int, str]:
    """{day: test} of the rain that the neighbours contradict. A thunderstorm can fall on one gauge only,
    so these values are marked and never removed."""
    own = {d: r["rain"] for d, r in days.items() if "rain" in r}
    others = [{d: r["rain"] for d, r in o.items() if "rain" in r} for o in near]
    others = [o for o in others if o]
    if len(others) < LEAST:
        return {}
    around = {}   # rain of the closest neighbours of each day
    for d in own:
        v = []
        for o in others:
            if d in o:
                v.append(o[d])
                if len(v) == MOST:
                    break
        around[d] = v
    ratio = [own[d] / m for d, v in around.items() if len(v) >= LEAST and (m := statistics.median(v)) >= 10]
    usual = max(1, statistics.median(ratio)) if len(ratio) >= 30 else 1
    out: dict[int, str] = {}
    for d, x in own.items():
        if x >= DAY_FAR[0]:
            v = [max(k) for o in others if (k := [o[e] for e in (d - 1, d, d + 1) if e in o])][:MOST]
            if len(v) >= LEAST and x >= DAY_FAR[1] * max(5, usual * statistics.median(v)) and x >= DAY_FAR[2] * max(v):
                out[d] = "far"
        five = range(d, d + 5)
        if not all(e in own for e in five):
            continue
        total = sum(own[e] for e in five)
        if total < SUM_FAR[0] and sum(max(around[e], default=0) for e in five) < LOW[0]:
            continue
        v = [sum(o[e] for e in five) for o in others if all(e in o for e in five)][:MOST]
        if len(v) < LEAST:
            continue
        expected = usual * statistics.median(v)
        if total >= SUM_FAR[0] and total >= SUM_FAR[1] * max(15, expected) and total >= SUM_FAR[2] * max(v):
            out |= {e: "far" for e in five if own[e] >= 10 and own[e] >= 2 * usual * (middle(around[e]) or 0)}
        elif statistics.median(v) >= LOW[0] and total <= LOW[1] * statistics.median(v) and total <= LOW[2] * min(v):
            out |= {e: "low" for e in five if (middle(around[e]) or 0) >= 1 and own[e] <= 0.33 * middle(around[e])}
    return {d: "long" for d in long_low(own, others, statistics.median(ratio) if len(ratio) >= 30 else 1)} | out


def by_month(rain: dict[int, float]) -> dict[int, tuple[float, list[int]]]:
    """{month: (sum, days)} of the months with 25 days or more; months count from the year 0."""
    out: dict[int, list[int]] = {}
    for d in rain:
        day = dt.date.fromordinal(d)
        out.setdefault(day.year * 12 + day.month - 1, []).append(d)
    return {m: (sum(rain[d] for d in v), v) for m, v in out.items() if len(v) >= 25}


def usual_months(months: dict[int, tuple]) -> dict[int, float]:
    """Median rain of each month of the year, with 10 years or more."""
    by: dict[int, list[float]] = {}
    for m, (total, _) in months.items():
        by.setdefault(m % 12, []).append(total)
    return {k: statistics.median(v) for k, v in by.items() if len(v) >= EMPTY[3]}


def empty_months(own: dict[int, tuple], near: list[dict[int, tuple]]) -> set[int]:
    """Days of the months without rain that the station cannot have had."""
    usual, others = usual_months(own), [(o, usual_months(o)) for o in near]
    bad = set()
    for m, (total, days) in own.items():
        mine = usual.get(m % 12, 0)
        if mine >= EMPTY[0] and total <= EMPTY[1] * mine:
            share = [o[m][0] / u[m % 12] for o, u in others if m in o and u.get(m % 12, 0) >= EMPTY[0] / 2][:MOST]
            if sum(v >= EMPTY[2] for v in share) >= 2:
                bad |= set(days)
    return bad


def _empty(args):
    return empty_months(*args)


def long_low(own: dict[int, float], others: list[dict[int, float]], usual: float) -> set[int]:
    """Days of the months of a gauge that failed for long: too little rain for five days at a time to show it."""
    mine, near, bad = by_month(own), [{m: v[0] for m, v in by_month(o).items()} for o in others], set()
    for m in mine:
        six = range(m, m + 6)
        if not all(k in mine for k in six):
            continue
        v = [sum(o[k] for k in six) for o in near if all(k in o for k in six)][:MOST]
        if len(v) < LEAST:
            continue
        total, expected = sum(mine[k][0] for k in six), usual * statistics.median(v)
        if expected >= LONG_LOW[0] and total <= LONG_LOW[1] * expected and total <= LONG_LOW[2] * sorted(v)[1]:
            bad |= {k for k in six if (e := middle([o[k] for o in near if k in o][:MOST])) is not None and mine[k][0] <= LONG_LOW[2] * usual * e}
    return {d for m in bad for d in mine[m][1]}


def far_sensors(days: dict[int, dict], near: list[tuple[dict[int, dict], float | None]], height: float | None) -> list[tuple]:
    """Minimum and maximum temperature and maximum wind that the stations up to 60 km contradict: marked, never removed."""
    out = []
    for k in ("tmin", "tmax") if height is not None else ():
        others = [({d: r[k] for d, r in o.items() if k in r}, LAPSE * (z - height)) for o, z in near if z is not None]
        others = [(o, c) for o, c in others if o]
        for d, r in days.items():
            if k in r:
                v = [o[d] + c for o, c in others if d in o][:MOST]
                m = middle(v)
                if m is not None and abs(r[k] - m) > TEMP_FAR[0] and not min(v) - TEMP_FAR[1] <= r[k] <= max(v) + TEMP_FAR[1]:
                    out.append((k, d))
    winds = [w for o, _ in near if (w := {d: r["wind_max"] for d, r in o.items() if "wind_max" in r})]
    around = {d: v for d, r in days.items() if "wind_max" in r and len(v := [w[d] for w in winds if d in w][:MOST]) >= LEAST}
    ratio = [days[d]["wind_max"] / m for d, v in around.items() if (m := statistics.median(v)) >= 8]
    usual = max(1, statistics.median(ratio)) if len(ratio) >= 30 else 1  # an exposed station has more wind
    times = {d: days[d]["wind_max"] / (usual * max(1, *v)) for d, v in around.items() if days[d]["wind_max"] >= WIND_FAR[0]}
    sure = [d for d, n in times.items() if n >= WIND_FAR[1]]
    return out + [("wind_max", d) for d, n in times.items() if n >= WIND_FAR[2] and any(abs(d - s) <= WIND_FAR[3] for s in sure)]


def compare(days: dict[int, dict], near: list[tuple[dict[int, dict], float | None]], height: float | None) -> list[tuple]:
    """Tests against the neighbours, all with values as they came: (variable, from, to, values, test, action)."""
    out = []
    months: dict[int, list[int]] = {}
    for d, row in days.items():
        for k, limit in (("temp", FAR), ("tmin", FAR_EXTREME), ("tmax", FAR_EXTREME)) if height is not None else ():
            if k in row:
                m = middle([o[d][k] + LAPSE * (z - height) for o, z in near if z is not None and k in o.get(d, ())][:MOST])
                if m is not None and abs(row[k] - m) > limit:
                    out.append(("temp", d, d, 1, "spatial", "excluded"))
                    break
        if "rain" in row:
            day = dt.date.fromordinal(d)
            months.setdefault(day.year * 12 + day.month - 1, []).append(d)
        for name, (much, little) in ALONE.items():
            if row.get(name, 0) >= much:
                around = [max((o[k][name] for k in (d - 1, d, d + 1) if name in o.get(k, ())), default=None) for o, _ in near]
                around = [v for v in around if v is not None][:MOST]
                if len(around) >= LEAST and max(around) < little:
                    out.append((name, d, d, 1, "alone", "excluded"))
    for list_ in months.values():
        if len(list_) >= 25 and not any(days[d]["rain"] for d in list_):
            sums = [sum(o[d]["rain"] for d in list_ if "rain" in o.get(d, ())) for o, _ in near if sum("rain" in o.get(d, ()) for d in list_) >= 25][:MOST]
            if (middle(sums) or 0) >= DRY:
                out.append(("rain", min(list_), max(list_), len(list_), "dry", "excluded"))
    gone = {d for name, a, b, *_ in out if name == "rain" for d in range(a, b + 1)}
    doubt = {d: t for d, t in doubtful(days, [o for o, _ in near]).items() if d not in gone}
    for test in ("far", "low", "long"):
        out += [("rain", a, b, b - a + 1, test, "suspect") for a, b in runs(sorted(d for d, t in doubt.items() if t == test))]
    return out


# --------------------------------------------------------------------- write

Doubt = dict[str, set[int]]  # days with a doubtful value, by variable


def summary(days: dict[int, dict], lat: float | None = None, doubt: Doubt = {}) -> list[tuple]:
    """Months and years. Rain is the sum of the days with a value, with their number. A monthly
    mean or maximum of the wind needs at most 10 missing days, and an annual one its 12 months.
    The last column is the number of days with doubtful rain, which is part of the sum."""
    groups: dict[str, list[dict]] = {}
    for d, row in sorted(days.items()):
        groups.setdefault(dt.date.fromordinal(d).isoformat()[:7], []).append(row)
    out, years = [], {}
    marked = collections.Counter(k for d in doubt.get("rain", ()) for k in (dt.date.fromordinal(d).isoformat()[:7], dt.date.fromordinal(d).isoformat()[:4]))
    for month, rows in groups.items():
        y, m = map(int, month.split("-"))
        size = (dt.date(y + m // 12, m % 12 + 1, 1) - dt.date(y, m, 1)).days
        got = {k: [r[k] for r in rows if k in r] for k in DAY[1:]}
        mean = {k: statistics.fmean(got[k]) if len(got[k]) >= size - 10 else None for k in MEAN}
        mean["wind_max"] = max(got["wind_max"]) if len(got["wind_max"]) >= size - 10 else None
        mean["et0"] = None
        if lat is not None:
            each = [hargreaves(r["tmin"], r["tmax"], extraterrestrial(lat, dt.date(y, m, 15).toordinal())) for r in rows if "tmin" in r and "tmax" in r]
            if len(each) >= size - 10:
                mean["et0"] = size * statistics.fmean(each)
        n = [len(got["rain"]), max(len(got["temp"]), min(len(got["tmin"]), len(got["tmax"]))), len(got["wind"])]
        years.setdefault(month[:4], []).append((sum(got["rain"]), n, mean))
        out.append(line(month, sum(got["rain"]), n, mean))
    for year, list_ in years.items():
        mean = {k: statistics.fmean(m[k] for *_, m in list_) if len(list_) == 12 and all(m.get(k) is not None for *_, m in list_) else None for k in (*MEAN, "et0")}
        mean["et0"] = mean["et0"] and 12 * mean["et0"]
        most = [m["wind_max"] for *_, m in list_ if m["wind_max"] is not None]
        mean["wind_max"] = max(most) if len(most) == 12 else None
        out.append(line(year, sum(r for r, *_ in list_), [sum(n[i] for _, n, _ in list_) for i in range(3)], mean))
    return [(*r[:-1], marked[r[0]] or "") for r in out]


def text(v, digits=1) -> str:
    return "" if v is None else f"{round(v, digits):g}"


def line(period, rain, n, mean) -> tuple:
    return (period, text(rain) if n[0] else "", n[0], text(mean["temp"]), text(mean["tmin"]), text(mean["tmax"]), n[1], text(mean["wind"]), n[2], text(mean.get("wind_max")),
            *(text(mean.get(k)) for k in ("humidity", "radiation", "evaporation")), text(mean.get("et0"), 0), "")


def facts(days: dict[int, dict], periods: list[tuple], doubt: Doubt = {}) -> dict:
    """What the list of stations says about a series. Doubtful values make no record and no usual year."""
    iso = lambda d: dt.date.fromordinal(d).isoformat()
    whole = [float(r[1]) for r in periods if len(r[0]) == 4 and r[2] >= 365 and not r[-1]]
    out = {"from": iso(min(days)), "to": iso(max(days)), "years": len(whole), "rain_year": text(statistics.fmean(whole), 0) if len(whole) >= 10 else ""}
    for k in ("rain", "temp", "wind"):
        out[f"days_{k}"] = sum(k in r or (k == "temp" and "tmin" in r) for r in days.values())
    for name, key, pick in (("rain_max", "rain", max), ("wind_max", "wind_max", max), ("tmax", "tmax", max), ("tmin", "tmin", min)):
        got = [(r[key], -d if pick is max else d) for d, r in days.items() if key in r and d not in doubt.get(key, ())]
        if got:
            v, d = pick(got)
            out |= {name: text(v), f"{name}_day": iso(abs(d)), f"{key}_from": iso(min(d for d, r in days.items() if key in r))}
    return out


def year_rows(id_: str, days: dict[int, dict], doubt: Doubt = {}) -> dict[int, list[tuple]]:
    """{year: [(id, variable, values)]}: a value for each day of the year separated by spaces, "-" where
    nothing was measured and "?" after a doubtful value. The report of an event reads one of these files instead of every station."""
    years: dict[int, dict[int, dict]] = {}
    for d, row in days.items():
        years.setdefault(dt.date.fromordinal(d).year, {})[d] = row
    out = {}
    for y, rows in years.items():
        first, last = dt.date(y, 1, 1).toordinal(), dt.date(y, 12, 31).toordinal()
        for k in EVENT:
            if any(k in r for r in rows.values()):
                out.setdefault(y, []).append((id_, k, " ".join((text(rows.get(d, {}).get(k)) or "-") + ("?" if d in doubt.get(k, ()) else "") for d in range(first, last + 1))))
    return out


def recent(days: dict[int, dict], today: int) -> dict:
    """The last day of each variable that passed the tests, with its date, for the main map."""
    out = {}
    for name, keys in (("rain", ("rain",)), ("wind_max", ("wind_max",)), ("temp", ("temp", "tmin", "tmax"))):
        last = max((d for d, r in days.items() if keys[0] in r and today - LATEST <= d <= today), default=None)
        if last is not None:
            out |= {k: text(days[last].get(k)) for k in keys} | {f"{name}_day": dt.date.fromordinal(last).isoformat()}
    return out


def write(path: Path, header, rows) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(to_csv(header, rows))


def day_rows(days: dict[int, dict], doubt: Doubt = {}):
    return [(dt.date.fromordinal(d).isoformat(), *(text(days[d].get(k)) for k in DAY[1:]), " ".join(k for k in EVENT if d in doubt.get(k, ()))) for d in sorted(days) if days[d]]


# ---------------------------------------------------------------------- IPMA

def sheet(path: Path, name: str | None) -> list[dict[str, str]]:
    """Cells of a sheet of an .xlsx file, by column."""
    z = zipfile.ZipFile(path)
    read = lambda n: z.read(n).decode("utf-8")
    words = []
    if "xl/sharedStrings.xml" in z.namelist():
        words = ["".join(re.findall(r"<t[^>]*>([^<]*)</t>", x)) for x in re.findall(r"<si>(.*?)</si>", read("xl/sharedStrings.xml"), re.S)]
    names = re.findall(r'<sheet [^>]*name="([^"]*)"', read("xl/workbook.xml"))
    body = read(f"xl/worksheets/sheet{names.index(name) + 1 if name else 1}.xml")
    cell = re.compile(r'<c r="([A-Z]+)\d+"([^>/]*)>(?:<f[^>]*/>|<f[^>]*>.*?</f>)?<v>([^<]*)</v>', re.S)
    return [{c: words[int(v)] if 't="s"' in a else v for c, a, v in cell.findall(r)} for r in re.findall(r"<row [^>]*?(?:/>|>(.*?)</row>)", body, re.S)]


def long_months(path: Path) -> list[tuple]:
    got: dict[str, dict] = {}
    for name in ("tmin", "tmax", "prec"):
        for r in sheet(path, name):
            if re.fullmatch(r"(1[89]|20)\d\d(\.0)?", r.get("A", "")):
                for i, c in enumerate("BCDEFGHIJKLM", 1):
                    if (v := number(r.get(c))) is not None:
                        got.setdefault(f"{r['A'][:4]}-{i:02}", {})[name] = v
    out, years = [], {}
    for month in sorted(got):
        g = got[month]
        lo, hi = g.get("tmin"), g.get("tmax")
        size = (dt.date(int(month[:4]) + int(month[5:]) // 12, int(month[5:]) % 12 + 1, 1) - dt.date(int(month[:4]), int(month[5:]), 1)).days
        mean = {"tmin": lo, "tmax": hi, "temp": (lo + hi) / 2 if None not in (lo, hi) else None, "wind": None}
        n = [size if "prec" in g else 0, size if mean["temp"] is not None else 0, 0]
        years.setdefault(month[:4], []).append((g.get("prec", 0), n, mean))
        out.append(line(month, g.get("prec", 0), n, mean))
    for year, list_ in years.items():
        mean = {k: statistics.fmean(m[k] for *_, m in list_) if len(list_) == 12 and all(m.get(k) is not None for *_, m in list_) else None for k in (*MEAN, "et0")}
        mean["et0"] = mean["et0"] and 12 * mean["et0"]
        out.append(line(year, sum(r for r, *_ in list_), [sum(n[i] for _, n, _ in list_) for i in range(3)], mean))
    return out


def lisbon(raw: Path) -> dict[int, dict]:
    import xlrd
    days: dict[int, dict] = {}
    for r in sheet(raw / LISBON[0], None):
        if (y := number(r.get("A"))) and r.get("C"):
            d, lo, hi = dt.date(int(y), int(float(r["B"])), int(float(r["C"]))).toordinal(), number(r.get("D")), number(r.get("E"))
            if lo is not None and hi is not None and TEMP[0] <= lo <= hi <= TEMP[1]:
                days[d] = {"tmin": lo, "tmax": hi, "temp": (lo + hi) / 2}
    book = xlrd.open_workbook(raw / LISBON[1]).sheet_by_index(0)
    for i in range(book.nrows):
        y, m, d, v = book.row_values(i)[:4]
        if isinstance(y, float) and isinstance(v, float) and RAIN[0] <= v <= RAIN[1]:
            days.setdefault(dt.date(int(y), int(m), int(d)).toordinal(), {})["rain"] = v
    return days


def area_of(x: float, y: float, shapes: list) -> str:
    """District or island: the polygon around the point, or the nearest on the coast."""
    for code, parts in shapes:
        if any(in_ring(x, y, p[0]) for p in parts):
            return code
    d, code = min((math.hypot((a - x) * 0.78, b - y), c) for c, parts in shapes for p in parts for a, b, *_ in p[0])
    return code if d <= FAR_DEGREES else ""


def _days(args):
    raw, s = args
    days, flags = station_days(raw, s["uid"])
    flags += other_days(raw, s, days)
    return days, flags, by_month({d: r["rain"] for d, r in days.items() if "rain" in r})


def certain(days: dict[int, dict], doubt: Doubt) -> dict[int, dict]:
    """The days without the doubtful values."""
    return {d: {k: v for k, v in r.items() if d not in doubt.get(k, ())} for d, r in days.items()}


SENSORS: dict[str, dict] = {}  # of every station, once in each process


def _sensors(all_: dict[str, dict]) -> None:
    SENSORS.update(all_)


def _far(args):
    uid, (warm, windy), height = args
    slim = lambda keys: {d: {k: r[k] for k in keys if k in r} for d, r in SENSORS[uid].items()}
    return far_sensors(slim(("tmin", "tmax")), [(SENSORS[o], z) for o, z in warm], height) + far_sensors(slim(("wind_max",)), [(SENSORS[o], z) for o, z in windy], None)


def _write(args):
    out, id_, days, lat, doubt = args
    periods = summary(days, lat, doubt)
    if rows := counts(certain(days, doubt)):
        write(out / f"counts/{id_}.csv", COUNTS, rows)
    write(out / f"days/{id_}.csv", (*DAY, "doubt"), day_rows(days, doubt))
    write(out / f"months/{id_}.csv", MONTH, periods)
    return facts(days, periods, doubt)


def _compare(args):
    return compare(*args)


def build(raw: Path, out: Path) -> None:
    all_ = stations(raw)
    listed, flags = [], []
    with ProcessPoolExecutor(6) as pool:
        got = dict(zip((s["uid"] for s in all_), pool.map(_days, [(raw, s) for s in all_], chunksize=4)))
        some = [s for s in all_ if got[s["uid"]][0]]
        near = {s["uid"]: neighbours(s, some)[:2 * MOST] for s in some}
        empty = dict(zip(near, pool.map(_empty, [(got[u][2], [got[o["uid"]][2] for o in list_ if got[o["uid"]][2]]) for u, list_ in near.items()], chunksize=4)))
        sure = {u: certain(got[u][0], {"rain": days}) if days else got[u][0] for u, days in empty.items()}
        jobs = [(sure[s["uid"]], [(sure[o["uid"]], o["altitude"]) for o in near[s["uid"]]], s["altitude"]) for s in some]
        for s, more in zip(some, pool.map(_compare, jobs, chunksize=2)):
            days, own, _ = got[s["uid"]]
            more += [("rain", a, b, b - a + 1, "empty", "suspect") for a, b in runs(sorted(empty[s["uid"]]))]
            s["doubt"] = {"rain": {d for name, a, b, *_, action in more if action == "suspect" for d in range(a, b + 1)}}
            for name, a, b, *_, action in more:
                for d in range(a, b + 1) if action == "excluded" else ():
                    for k in ("temp", "tmin", "tmax") if name == "temp" else (name,):
                        days.get(d, {}).pop(k, None)
            s["flags"] = own + more
            s["days"] = {d: r for d, r in days.items() if r}
        some = [s for s in some if s["days"]]
        slim = {s["uid"]: x for s in some if (x := {d: v for d, r in s["days"].items() if (v := {k: r[k] for k in EVENT[1:] if k in r})})}
        with ProcessPoolExecutor(4, initializer=_sensors, initargs=(slim,)) as wide:
            with_ = [s for s in some if s["uid"] in slim]
            has = {k: [s for s in with_ if any(k in r for r in slim[s["uid"]].values())] for k in ("tmax", "wind_max")}
            jobs = [(s["uid"], [[(o["uid"], o["altitude"]) for o in neighbours(s, has[k], WIDE_KM)[:3 * MOST]] for k in has], s["altitude"]) for s in with_]
            for s, found in zip(with_, wide.map(_far, jobs, chunksize=2)):
                for k in EVENT[1:]:
                    s["doubt"][k] = {d for name, d in found if name == k}
                    s["flags"] += [(k, a, b, b - a + 1, "far", "suspect") for a, b in runs(sorted(s["doubt"][k]))]
        for s, f in zip(some, pool.map(_write, [(out, f"snirh-{s['uid']}", s["days"], s["lat"], s["doubt"]) for s in some], chunksize=4)):
            id_ = f"snirh-{s['uid']}"
            iso = lambda d: dt.date.fromordinal(d).isoformat()
            flags += [(id_, n, iso(a), iso(b), *rest) for n, a, b, *rest in sorted(s["flags"])]
            listed.append(f | {"id": id_, "source": "SNIRH", "now": "", "daily": 1, "excluded": sum(x[3] for x in s["flags"] if x[-1] == "excluded"), "doubt": sum(map(len, s["doubt"].values())) or "", **{k: s[k] for k in ("code", "name", "lat", "lon", "altitude", "status")}})
    for code, (name, lat, lon, height, now) in LONG.items():
        id_ = f"ipma-{code}"
        periods = long_months(raw / (f"{code}-tx-tn-prec.xlsx" if code != "535" else "535-tx-tn-prec-press-hom.xlsx"))
        write(out / f"months/{id_}.csv", MONTH, periods)
        months, whole = [r for r in periods if len(r[0]) == 7], [float(r[1]) for r in periods if len(r[0]) == 4 and r[2] >= 365]
        row = {"id": id_, "source": "IPMA", "code": code, "name": name, "lat": lat, "lon": lon, "altitude": height, "status": "", "now": now, "daily": 0, "excluded": 0,
               "from": months[0][0], "to": months[-1][0], "days_rain": sum(r[2] for r in months), "days_temp": sum(r[6] for r in months), "days_wind": 0,
               "years": len(whole), "rain_year": text(statistics.fmean(whole), 0) if len(whole) >= 10 else ""}
        if code == "535":
            days = lisbon(raw)
            write(out / f"days/{id_}.csv", (*DAY, "doubt"), day_rows(days))
            write(out / f"counts/{id_}.csv", COUNTS, counts(days))
            f = facts(days, [])
            row |= {k: v for k, v in f.items() if re.match(r"rain_max|tm", k)} | {"daily": 1}
        listed.append(row)
    listed.sort(key=lambda r: (r["source"], r["name"]))
    shapes = [(f["properties"]["code"], f["geometry"]["coordinates"] if f["geometry"]["type"] == "MultiPolygon" else [f["geometry"]["coordinates"]])
              for f in json.loads(AREAS.read_text("utf-8"))["features"]]
    for r in listed:
        r["area"] = area_of(r["lon"], r["lat"], shapes) if r["lat"] is not None else ""
    area = {r["id"]: r["area"] for r in listed}
    files: dict[tuple, list] = {}
    for s in some:
        id_ = f"snirh-{s['uid']}"
        if area[id_]:
            for y, rows in year_rows(id_, s["days"], s["doubt"]).items():
                files.setdefault((area[id_], y), []).extend(rows)
    for (code, y), rows in files.items():
        write(out / f"years/{code}/{y}.csv", ("id", "variable", "values"), sorted(rows))
    write(out / "stations.csv", STATION, [tuple("" if r.get(k) is None else r.get(k, "") for k in STATION) for r in listed])
    write(out / "quality.csv", FLAG, flags)
    today = dt.date.today().toordinal()
    write(out / "recent.csv", RECENT, [tuple(text(row[k], 4) if k in ("lat", "lon") else row.get(k, "") for k in RECENT) for s in some if s["lat"] is not None
                                       for row in [{"id": f"snirh-{s['uid']}", "name": s["name"].replace(",", ""), "lat": s["lat"], "lon": s["lon"], "from": dt.date.fromordinal(min(s["days"])).year,
                                                    "to": dt.date.fromordinal(max(s["days"])).year} | recent(certain(s["days"], s["doubt"]), today)]])
    (out / "index.json").write_text(json.dumps({"made": dt.date.today().isoformat(), "last": max(r["to"] for r in listed if r["source"] == "SNIRH"), "stations": len(listed)}) + "\n", encoding="utf-8")
    print(f"ok history: {len(listed)} series, {sum(r['excluded'] for r in listed)} values left out, {sum(f[4] for f in flags if f[-1] == 'suspect')} doubtful")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("action", choices=("fetch", "build"))
    ap.add_argument("raw", type=Path)
    ap.add_argument("out", type=Path, nargs="?")
    a = ap.parse_args(argv)
    if a.action == "fetch":
        fetch(a.raw)
    elif a.out is None:
        ap.error("build needs the folder OUT")
    else:
        build(a.raw, a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
