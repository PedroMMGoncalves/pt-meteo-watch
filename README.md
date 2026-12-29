# pt-meteo-watch

Weather warnings, station observations and satellite imagery for mainland
Portugal, Madeira and the Azores.

**Status:** data archive and first version of the map dashboard.

Website: <https://pedrommgoncalves.github.io/pt-meteo-watch/>

> Independent project, not affiliated with IPMA, EUMETSAT or any civil
> protection authority. Do not use it for safety decisions. Official warnings:
> <https://www.ipma.pt>.

## Why an archive

IPMA publishes the warnings for the next 3 days and the last 24 h of station
observations. Neither feed keeps history. This repository stores both, so that
what was warned can be compared with what was measured.

## Data

| Path | Content | Updated |
|---|---|---|
| `data/warnings/YYYY/YYYY-MM.jsonl` | Yellow, orange and red warnings: one snapshot per change | hourly |
| `data/warnings/latest.json` | Last snapshot | on change |
| `data/stations/open/YYYY-MM-DD.csv` | Hourly observations of days still receiving data | every 6 h |
| `data/stations/YYYY/YYYY-MM-DD.csv.gz` | Hourly observations of finished days | daily |
| `data/stations/stations.csv` | Stations, with first and last date seen | every 6 h |
| `data/daily/YYYY.csv` | Daily summary per station | daily |
| `data/runs/YYYY-MM.csv` | Log of every run, failures included | every run |

**Reading the warnings.** A snapshot holds until the next one. An empty list
means that no warning was in force. Check `data/runs` before reading a gap as
calm weather: no successful run means no information.
Status `partial` means that the observations were saved but the station list was not updated.

**Reading the observations.** Units as published by IPMA: temperature °C, humidity %,
wind m/s (direction as a class: 1 or 9 = N, 2 = NE ... 8 = NW, 0 = none), hourly precipitation mm, pressure hPa, radiation kJ/m². A blank is a missing
value. If a record was revised at the source it appears twice; use the row with
the latest `fetched_at`. In the daily summary, `n_*` is the number of hours
available: a total over few hours is not a daily total.

## Dashboard

`site/` is a static page without a build step, published by the `Pages` workflow.
The browser reads IPMA and EUMETSAT directly every 5 min; "what changed today"
comes from `data/warnings`.

- Warning areas: CAOP 2025 (Direção-Geral do Território), simplified by
  `scripts/build_areas.py`. IPMA does not publish the limits of its three Madeira
  areas, so that division is approximate.
- Warned against measured: for a warning that has started, the most extreme value at
  the stations of its area is compared with IPMA's published issue criteria. Rain
  uses 1 h and 6 h totals, temperature uses hourly means, and wind can only be
  compared in the Azores, where a criterion for mean wind exists. Snow, sea state,
  thunderstorms and fog are not measured by these stations.
- Rain totals need every hour for 6 h and at least 22 hours for 24 h; otherwise the
  station is shown without data. Extremes leave out values that are physically
  implausible in Portugal (below -20 °C, above 50 °C, over 150 mm or 200 km/h).
- Moving the time cursor to the past shows the warnings that the archive had recorded
  at that time, and the station values of that hour. Without an archive check in the
  previous 3 h, the page says so and shows the current warnings.
- Satellite: EUMETSAT EUMETView. High clouds appear displaced from their true
  position, and the resolution over Portugal is lower than nominal.
- Libraries stored in `site/vendor`: Leaflet 1.9.4 (BSD-2) and Barlow (OFL).

## Limits

- Warnings are issued by district or island group. They record what was
  forecast, not what happened.
- A warning issued and withdrawn between two runs is not recorded.
- "Hourly" and "every 6 h" are targets. GitHub starts scheduled runs late and skips
  many, so an attempt is scheduled every 10 min and only what is due is fetched.
  Stations recover after a gap of up to about 23 h; warnings do not recover.
- Wind is the hourly mean. The feed has no gusts.
- Warning times are read as UTC, as on IPMA's warnings page. IPMA does not state
  the time zone of the observations; they are stored as published and assumed UTC.
- Temperature is an hourly mean, so `tmin` and `tmax` are the lowest and highest
  hourly means, not the true extremes of the day.
- The observations are not documented as quality-controlled.

## Run locally

Python 3.11 or later, no packages needed.

```sh
python scripts/archive.py warnings
python scripts/archive.py stations
python -m unittest discover -s tests
node --test tests/*.test.mjs
python -m http.server -d site   # dashboard at http://localhost:8000
```

## Sources and licence

Warnings and observations: Instituto Português do Mar e da Atmosfera (IPMA),
<https://api.ipma.pt>, under IPMA's terms of use. The MIT licence covers the
code only, not the data.
