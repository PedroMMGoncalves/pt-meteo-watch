# pt-meteo-watch

Weather warnings, station observations and satellite imagery for mainland
Portugal, Madeira and the Azores.

**Status:** data archive and map dashboard with satellite imagery and model forecast.

Website: <https://pedrommgoncalves.github.io/pt-meteo-watch/>

> Independent project, not affiliated with IPMA, EUMETSAT, EUMETNET, DWD, Open-Meteo, APA or any civil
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
| `data/fronts.json` | Fronts of the current analysis and forecast charts, without history | when a chart is new |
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
The browser reads IPMA and EUMETSAT directly every 5 min, and the forecast sources
when a forecast layer is on; "what changed today"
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
- Forecast: model output, not reviewed by a forecaster and not from IPMA.
  - From Deutscher Wetterdienst: rain in 3 h (ICON-EU; ICON global for the Azores and wide
    views) as maps (WMS), with the palette of the image replaced, because DWD uses the yellow
    and red that here belong to warnings; an unknown palette is refused; mean wind, temperature at 2 m and sea level pressure as values on
    a 0.25° grid or coarser (WCS), read in 3 h steps. Isobars, highs (A) and lows (B) are
    made in the browser from pressure values 1° apart, interpolated between model times.
    Small centres can be missing.
  - From Open-Meteo: gusts (ICON) and significant wave height (ECMWF WAM) at up to about
    300 points per region, 0.5° apart over the mainland and Madeira and wider elsewhere.
    Each point counts for its limit of 5000 per hour and address, so answers are kept in
    the browser for 3 h.
- Fronts: drawn by forecasters and published only as images. The analyses are from DWD
  (every 6 h) and the forecasts from NOAA's Ocean Prediction Center (24, 48, 72 and 96 h,
  public domain). In each archive run, `scripts/fronts.py` separates the fronts by colour
  and shape and writes their lines and symbols to `data/fronts.json`. It refuses a chart if its size,
  colours or projection change. The forecasts are for 00 and 12 UTC, and the page shows the
  closest chart. Fronts are moved from the time of the chart to the time of the map with
  the geostrophic wind across them, from the pressure of ICON, times 0.8.
  This is an estimate: the shape does not change, and the error
  grows with the time difference, so the move stops at 9 h.
- Radar: rain rate composite of EUMETNET OPERA (CC BY 4.0), every 15 min, about 13 min late,
  2 km (4 km in the wide views). The browser reads only the tiles over the region. It
  includes the radars of mainland Portugal and Spain, but not all contribute at all times,
  and it does not reach Madeira or the Azores. The page names the mainland districts where
  any pixel has 0.1 mm/h or more; false echoes count too. Up to now the radar takes the place
  of the rain forecast on the map, when both are chosen.
- Wind particles follow the mean wind at 10 m. They stop on request, and start still when
  the system asks for reduced motion.
- Municipal forecast: rain and gusts (ICON) at the point that IPMA uses for its own
  municipal forecast, and waves and sea level (Météo-France models) at a point about 4 km
  offshore for the 82 coastal municipalities, all from Open-Meteo. The page shows values,
  the time of the peak and IPMA's warnings, and never derives a level of risk. Points and
  outlines are built by `scripts/build_towns.py`.
- Tides: high and low water are the extremes of the modelled hourly sea level, by parabolic
  interpolation. At the Cascais tide gauge, over 32 h (28 and 29 December 2026), the times differed by at
  most 7 min and the heights by 4 cm (RMS, mean offset removed). Other places were not
  checked. Not for navigation.
- Fire risk: IPMA's daily class for the 278 mainland municipalities. The colours are not
  the official ones, which would be confused with the warnings.
- Earthquakes: IPMA, last 7 days, and those felt by the population in the last 30 days.
  Each unit of magnitude makes the circle 1.5 times wider, and the colour shows the age.
  Plate boundaries are from PB2002 (Bird, 2003). Between the Gulf of Cadiz and Gibraltar
  the real boundary is a wide zone of deformation, not a line.
- Coasts and borders of other countries: Natural Earth, built with the plate boundaries by
  `scripts/build_lines.py`.
- The map colours only the warnings in force at the chosen time. Later ones are on the
  timeline, and a button on the map moves the time to the next one.
- Flood zones: areas flooded with a return period of 100 years, mapped by Agência
  Portuguesa do Ambiente under the Floods Directive (mainland 2nd cycle, Madeira 1st cycle,
  nothing for the Azores). Only selected critical zones are mapped. It is not a forecast.
- Stations close to a criterion: rain in 1 h and 6 h, and mean wind in the Azores, from
  80 % of the yellow limit. An empty list does not mean that there is no hazard.
- Layout: sizes are in `rem`, and the base size grows with the window from about 1920x1000
  upwards. The map fills the height that is left by the timeline. There are one, two or
  three columns according to width and shape, and phones have controls below the map.
- Libraries stored in `site/vendor`: Leaflet 1.9.4 (BSD-2) and Barlow (OFL).

## Limits

- Warnings are issued by district or island group. They record what was
  forecast, not what happened.
- A warning issued and withdrawn between two runs is not recorded.
- "Hourly" and "every 6 h" are targets. GitHub starts scheduled runs late and skips
  many, so each run starts the next one after a wait of 55 min. The wait is the timer
  of the `archive-wait` environment in the repository settings. An hourly schedule
  restarts the chain if it breaks.
  Stations recover after a gap of up to about 23 h; warnings do not recover.
- Wind is the hourly mean. The feed has no gusts.
- Warning times are read as UTC, as on IPMA's warnings page. The
  observations are in UTC too, and each value is for the hour that ends at its time: the
  solar radiation of 2026-12-28 is centred half an hour after solar noon.
- The day of the daily summary is 00:00 to 23:00 UTC by time stamp, so its rain fell from
  23:00 of the day before to 23:00. In summer it also differs from the local day.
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
<https://api.ipma.pt>, under IPMA's terms of use. Satellite: contains modified
EUMETSAT Meteosat data and Copernicus Sentinel data. Flood zones: Agência Portuguesa
do Ambiente. Administrative limits: CAOP 2025, Direção-Geral do Território.
Other countries: Natural Earth (public domain). Plate boundaries: Bird (2003),
doi:10.1029/2001GC000252, data by Hugo Ahlenius, Nordpil (ODC-BY 1.0). Forecast: Deutscher Wetterdienst
and [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0. Open-Meteo's free service is
for non-commercial use. The MIT licence covers the
code only, not the data.
