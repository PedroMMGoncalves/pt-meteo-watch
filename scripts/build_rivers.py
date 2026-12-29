#!/usr/bin/env python3
"""Build site/data/rivers.json: cells of the river model on large rivers, and their usual discharge.

Usage: python scripts/build_rivers.py   (standard library only; run only to change the points)

Source: GloFAS version 4 (Copernicus Emergency Management Service), through Open-Meteo.

The model has cells of 0.05 degrees, and the nearest one to a place can belong to a stream. Each
cell was therefore chosen near a gauge of SNIRH (Agencia Portuguesa do Ambiente), and the mean
discharge of both was compared on 29 December 2026 (SNIRH parameter 1849, monthly runoff):

  River     Gauge                Months            Gauge  Model  Ratio  Correlation of months
  Minho     Foz do Mouro         72, 2003-2020     216    235    1.09   0.75
  Tejo      Almourol             216, 1997-2020    285    326    1.15   0.91
  Guadiana  Pulo do Lobo         218, 1997-2020    46     61     1.32   0.78
  Sado      Moinho da Gamitinha  171, 1997-2020    5.8    17     2.93   0.72   left out

The gauges of the other three rivers have no values since 1997. Their older mean is compared with
the mean of the model in 1997-2020, which is weaker evidence: see "gauge" below and the output.
A point is refused outside a ratio of 0.5 to 2.

Usual discharge: quartiles and median of all days of each calendar month, 1997-2020.
"""
import json
import statistics
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://flood-api.open-meteo.com/v1/flood?"
# river, place, cell, gauge with its period, its mean in m3/s, and the model in the same months if known
POINTS = [
    ("Minho", "Foz do Mouro", (42.075, -8.425), "Foz do Mouro, 2003-2020", 216, 235),
    ("Douro", "Régua", (41.175, -7.825), "Régua, 1939-1969", 515, None),
    ("Vouga", "Pessegueiro do Vouga", (40.725, -8.375), "Pessegueiro do Vouga, 1936-1949", 21.5, None),
    ("Mondego", "Coimbra", (40.225, -8.425), "Ponte de Santa Clara, 1955-1985", 92, None),
    ("Tejo", "Almourol", (39.475, -8.425), "Almourol, 1997-2020", 285, 326),
    ("Guadiana", "Pulo do Lobo", (37.775, -7.675), "Pulo do Lobo, 1997-2020", 46, 61),
]


def main():
    out = []
    for river, place, (lat, lon), gauge, measured, same_months in POINTS:
        query = urllib.parse.urlencode({"latitude": lat, "longitude": lon, "daily": "river_discharge",
                                        "start_date": "1997-01-01", "end_date": "2020-12-31"})
        with urllib.request.urlopen(API + query, timeout=90) as r:
            answer = json.load(r)
        daily = answer["daily"]
        if abs(answer["latitude"] - lat) > 0.01 or abs(answer["longitude"] - lon) > 0.01 or None in daily["river_discharge"]:
            raise SystemExit(f"{river}: other cell or missing days")
        months = [[] for _ in range(12)]
        for day, value in zip(daily["time"], daily["river_discharge"]):
            months[int(day[5:7]) - 1].append(value)
        mean = statistics.fmean(daily["river_discharge"])
        ratio = (same_months or mean) / measured
        print(f"{river}, {place}: model {mean:.1f}, gauge {measured} ({gauge}), ratio {ratio:.2f}")
        if not 0.5 <= ratio <= 2:
            raise SystemExit(f"{river}: the cell may be on another river")
        usual = [[float(f"{q:.3g}") for q in statistics.quantiles(v, n=4)] for v in months]
        out.append({"river": river, "place": place, "at": [lat, lon], "usual": usual})
        time.sleep(20)  # long periods count as many calls
    path = Path(__file__).resolve().parents[1] / "site" / "data" / "rivers.json"
    path.write_text("[\n" + ",\n".join(json.dumps(p, ensure_ascii=False) for p in out) + "\n]\n", "utf-8", newline="\n")


if __name__ == "__main__":
    main()
