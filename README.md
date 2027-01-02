<img src="site/img/icon.svg" alt="" width="72">

# PT Meteo Watch

What was warned and what was measured, side by side: weather warnings, station
observations and satellite imagery for mainland Portugal, Madeira and the Azores.

**Status:** data archive and map dashboard with satellite imagery and model forecast.

Website: <https://pedrommgoncalves.github.io/pt-meteo-watch/>

> Independent project, not affiliated with IPMA, AEMET, EUMETSAT, EUMETNET, DWD, NOAA, IOC, Copernicus, Open-Meteo, APA or any civil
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
| `data/series/` | Daily, monthly and annual series with marked gap filling, see [Time series](#time-series) | every 6 h |
| `data/series/quality/` | Values that failed the quality control, see [Quality control](#quality-control) | every 6 h |
| `data/stats/` | Statistics by day, month and year, see [Statistics](#statistics) | every 6 h |
| `data/series/rain.csv` | Rain of the last 7 and 30 days per station, with the hours measured, without history | every 6 h |
| `data/metar/YYYY/YYYY-MM-DD.csv` | Weather reports of 21 aerodromes (METAR and SPECI): raw report, mean wind and gust in knots | every run |
| `data/metar/days.csv` | Highest mean wind and gust of each aerodrome and UTC day, in knots | every run |
| `data/episodes/` | Warning episodes, their versions and station values, see [Warning episodes and reports](#warning-episodes-and-reports) | every run |
| `data/storms/` | Storms with a name: days, facts with their source and links to photos at Arquivo.pt | by hand |
| `data/reports/` | Report of each complete month (JSON and CSV) | monthly |
| `data/comparison/` | Warnings and the ICON forecast against the stations | daily |
| `data/fronts.json` | Fronts of the current analysis and forecast charts, without history | when a chart is new |
| `data/radar/YYYY-MM.csv` | Radar rain of the hour at the mainland stations, wet hours only, see [Other sources](#other-sources-kept) | every 6 h |
| `data/radar/YYYY-MM-hours.csv` | Every radar hour read, dry ones included | every 6 h |
| `data/fronts/YYYY-MM.jsonl` | History of the fronts: one line per chart, by month of publication | when a chart is new |
| `data/criteria/<time>.txt` | Text of IPMA's warning criteria, one file per version | read daily, on change |
| `data/fire/YYYY.csv` | IPMA's fire risk class of the 278 mainland municipalities | read every 6 h, one row per day |
| `data/fire/tomorrow-YYYY.csv` | The same class, forecast on the day before | read every 6 h, one row per day |
| `data/forecasts/cities-YYYY-MM.csv`, `sea-YYYY-MM.csv` | IPMA's forecasts for the cities and the coast, today and the next two days: one row per change | read every 3 h |
| `data/municipal/YYYY-MM.csv` | IPMA's daily rain and temperature of the 278 mainland municipalities, since 9 December 2026 | twice a day |
| `pressure.gz` in branch `model` | Sea level pressure of the newest ICON run, without history | when a run is new |
| `data/spain/latest.json` | Warnings of AEMET for the zones of Spain near Portugal, without history | hourly |
| `data/burnt/latest.json` | Burnt areas of the last 12 months, 10 ha or more, simplified, without history | daily |
| `data/ground/latest.json` | By mainland municipality: forecast rain of each 3 h, rain of the last 7 and 30 days, burnt area of 12 months | replaced every 3 h |
| `data/basins/latest.json` | Forecast rain of each river basin: the most in any 24, 48 and 72 h of the next 5 days, and when it starts | replaced every 3 h |
| `data/notices/notices.csv`, `latest*.json` | Title, date and address of the notices to the population of civil protection: ANEPC, Azores, Madeira and three of its municipalities | read every 3 h |
| `data/population.csv` | Residents of the 308 municipalities (INE, estimate at the end of the year) | once a year |
| `data/occurrences/YYYY-MM.csv` | Civil protection occurrences of natural hazards on the mainland: opened, changed, closed, by municipality | every run |
| `data/checks/YYYY-MM.csv` | Whether the images are recent and the radar shows the rain of the gauges | every run |
| `data/runs/YYYY-MM.csv` | Log of every run, failures included | every run |

**Reading the warnings.** A snapshot holds until the next one. An empty list
means that no warning was in force. Check `data/runs` before reading a gap as
calm weather: no successful run means no information.
Status `partial` means that the observations were saved but the station list was not updated; for `metar`, that some reports could not be read.

**Reading the observations.** Units as published by IPMA: temperature °C, humidity %,
wind m/s (direction as a class: 1 or 9 = N, 2 = NE ... 8 = NW, 0 = none), hourly precipitation mm, pressure hPa, radiation kJ/m². A blank is a missing
value. If a record was revised at the source it appears twice; use the row with
the latest `fetched_at`. In the daily summary, `n_*` is the number of hours
available: a total over few hours is not a daily total.

### Other sources kept

These sources replace their data and keep no public history that we know of, so an hour or
a day that is not read is lost. `data/runs` also records each reading of the radar, criteria and fire risk.

**Forecasts** (`scripts/forecasts.py`): IPMA replaces them several times a day. A row is added only
when the forecast for a place and day changes, so the forecast in force at some time is the last row
published before it. They are kept to compare them with what happened.

**Rain and ground** (`scripts/ground.py`): three facts of each mainland municipality for one layer
of the map: the forecast rain (ICON, at the seat of the municipality), IPMA's estimate of the rain
of the last 7 and 30 days, and the burnt area of the last 12 months (EFFIS, 10 ha or more). There is
no level of risk: slope, soil and streams are not known. The limits of 20 mm, 50 mm and 100 ha only
choose what the list and the dots show. A sum with a rate above 300 mm/h is marked as doubtful.

**Notices of civil protection** (`scripts/notices.py`): only title, date and address, never the text.
The list of ANEPC cuts long titles, and it keeps old notices as "Ativo", so that state is not used.
The notices of the Azores come from the feed of alerts of SRPCBA, with its seismic bulletins. Those of Madeira are the
posts of its site that are notices, by category or title. That site is new and did not keep the notices
of 2026 of the old one, so the feeds of three municipalities complete it: Santa Cruz has one only for these
notices, and of the news of Funchal and Porto Santo only those with the title of a notice are kept. The page
shows those with less than 90 days, and for Madeira it separates those of the last 7 days.

**Residents** (`scripts/population.py`, workflow Population, every July): INE, indicator 0012918. The
event report shows them for a municipality or for all those of a district.

**Values by municipality** (`scripts/municipal.py`): IPMA publishes only the last 20 days. They are
estimates made by IPMA from its stations, by inverse distance, and are kept as published. One broken
gauge spreads to its neighbours: on 17 December 2026 Matosinhos has 251 mm with a rate of 816. A
`rate_max` above 300 says that the rain of that row is doubtful.

**Radar rain** (`scripts/radar_rain.py`): the 1 h total (ACRR) of the EUMETNET OPERA composite,
in the 2 km pixel of each of the 177 mainland stations. It is an estimate, not a measurement
at the ground.

- `time` is the end of the hour, UTC, as in the station observations. `mm` is the pixel of the
  station, `mm_max` the largest of the 3 x 3 pixels around it (6 km), and `quality` the index
  of the producer (0 to 1). There is a row when `mm_max` is 0.1 mm or more.
- **No row is not the same as dry.** An hour was read only if it is in `-hours.csv`. In that
  hour a station without a row had less than 0.1 mm, except if it is listed under `no_radar`
  (no coverage) or `rejected` (over 150 mm, not plausible; the value is kept there).
  For a total, count the hours read: the others are unknown.
- What the file means, compared pixel by pixel for two hours of 28 and 29 December 2026: the total is the
  mean of four rain rates, at minutes 15, 30, 45 and 00. "Not a number" means no echo in any of
  the four, zero an echo that rounds to 0.00 mm, and -9999000 that at least one of the four
  had no radar there. A short shower between two images is missed.
- `pt_radars` names the Portuguese radars in the composite and `es_radars` counts the Spanish
  ones. When a radar is out of service the area can still count as covered, from further away
  and higher above the ground: `ptlis` (Coruche) is absent since 12 h on
  29 December 2026 and Arouca was never there. Rain in the north and centre is underestimated or missed in those hours.
- Not adjusted to rain gauges, false echoes included, and not yet compared with real rain here
  (the first two days were dry). Madeira and the Azores are not included.
- The store keeps between one and two days. Each reading looks for every hour still there.

**Checks of the content** (`scripts/content.py`): one row for each measurement, with `time`,
`check`, `value`, `reference` and `detail`. It says whether the data make sense, which the log
of the runs does not.

- `images`, every run: how many of the image sources of the page are too old, of how many, and which.
- `radar_por`, `radar_azo` and `radar_pst`, for each hour with 0.5 mm or more in at least three
  gauges: in how many of them the images of IPMA show rain within 1.5 km, of how many, and the
  gauges where they do not. Without a value, there were fewer than 9 of the 12 images.
- `scripts/check.py --content` reads this file, the radar rain and the stations once a day, and an
  issue is opened when something looks wrong. Its limits are in the text of the script. Until 7
  January 2027 the result only goes to the log.
- The radar sees rain above the ground, and a faulty gauge counts as rain that the radar missed.

**Fronts** (`scripts/keep.py fronts`): `published`, `hours` (0 is an analysis of DWD, the others
are forecasts of NOAA), `valid` and `lines`, as in `data/fronts.json`: kinds 1 cold, 2 warm,
3 occluded; points are latitude and longitude, and symbols also have a direction. Lines have fewer points: none moves by more than 0.02°,
less than half a pixel of the chart. A chart replaced between two runs is not seen.

**Warning criteria** (`scripts/keep.py criteria`): the name of the file is the time when that
version was first read, UTC, not when IPMA changed it. Cells that span several rows are repeated.

**Fire risk** (`scripts/keep.py fire`): class 1 (reduced) to 5 (maximum) of the forecast for the day itself
(`rcm-d0`), one column per municipality code. `run` is the day of the model run, `file_date` the
date of IPMA's file as published, and `fetched_at` when it was read. If IPMA revises a day it has
another row: use the latest `fetched_at`. A forecast of danger, not a record of fires.

**Size per year**, estimated from the first files: radar 4 to 7 MB (hours 0.8 MB, the rest
depends on the rain), fronts 12 MB for 12 charts a day (about a third of that compressed), fire
risk 0.2 MB, criteria 11 kB per version.

### Sea state criteria changed on 17 December 2026

IPMA [announced on 16 December 2026](https://www.ipma.pt/pt/media/noticias/news.detail.jsp?y=2026&f=Criterios_avisos_agitacao_maritima.html)
that from 17 December the warnings use wave power instead of only the significant height. IPMA
calculates it as Hs² × T / 2 (Hs in m, peak period T in s). Warnings from before and after that day cannot be compared by level.
This archive starts after the change. The older values are from the page of the criteria
[as kept by the Internet Archive on 10 December 2026](https://web.archive.org/web/20261210030508/https://www.ipma.pt/pt/enciclopedia/otempo/sam/index.html?page=criterios.xml),
the newer ones from [IPMA](https://www.ipma.pt/pt/enciclopedia/otempo/sam/index.html?page=criterios.xml) on 29 December 2026.

| | Before: significant height, m (yellow, orange, red) | Now: wave power, kW/m (yellow, orange, red) |
|---|---|---|
| Mainland, west coast | 4 to 5, 5 to 7, > 7 | 80 to 150, 150 to 350, > 350 (300 with high tide) |
| Mainland, sheltered coasts | 2 to 3, 3 to 5, > 5, only south Algarve with south-east swell | 30 to 50, 50 to 120, > 120 (100): south Algarve, Cabo Raso to the Tejo, Cabo Espichel to the Sado |
| Madeira, north and west coasts; Porto Santo, north | 4 to 5, 5 to 7, > 7 | 80 to 150, 150 to 350, > 350 (300) |
| Madeira, Praia Formosa to Ponta de São Lourenço; Porto Santo, south | 4 to 5, 5 to 7, > 7 | 30 to 50, 50 to 120, > 120 (100) |
| Azores | 6 to 7, 7 to 9, > 9 | 150 to 250, 250 to 450, > 450 (400) |

The lower red limit applies when the tide is above 3.5 m (Cascais), 2.3 m (Funchal) or 1.6 m
(Azores). In these two copies of the page no other criterion changed.

## Dashboard

`site/` is a static page without a build step, published by the `Pages` workflow.
The browser reads IPMA and EUMETSAT directly every 5 min, and the forecast sources
when a forecast layer is on or a municipality is chosen; "what changed today"
comes from `data/warnings`.

- The side panel has six tabs: summary, IPMA warnings, civil protection, weather, sea and rivers,
  and archive. The place is chosen in three steps (region, district or island, municipality) and
  filters all of them; it is kept in the browser. A tab puts its own layer on the map (open
  occurrences, river flow, stations), but never replaces a layer chosen in the menus.
- In the warnings tab, areas with the same levels at the same times share a row, under each phenomenon.
- The warnings are not taken as complete when IPMA's file is more than 3 h old (it is written every hour),
  when all its records have ended or when one of the 25 areas is not in it. The page then says "por confirmar"
  instead of "sem avisos", and shows the time of the file. IPMA's updates can reach this file up to an hour later.
- Warning areas: CAOP 2025 (Direção-Geral do Território), simplified by
  `scripts/build_areas.py`. IPMA does not publish the limits of its three Madeira
  areas, so that division is approximate.
- Warned against measured: for a warning that has started, the most extreme value at
  the stations of its area is compared with IPMA's published issue criteria. Rain
  uses 1 h and 6 h totals, temperature uses hourly means, and wind can only be
  compared in the Azores, where a criterion for mean wind exists. Snow, sea state,
  thunderstorms and fog are not measured by these stations.
- Rain totals need every hour for 6 h and at least 22 hours for 24 h; otherwise the
  map shows the station without data, and the lists show the sum as the least that fell ("pelo menos"),
  with the hours measured. No rain is only said of the stations with a whole total. Extremes leave out values that are physically
  implausible in Portugal (below -20 °C, above 50 °C, over 150 mm or 200 km/h).
- Rain of 7 and 30 days: the sum of the measured hours up to the newest hour in the archive,
  made by `scripts/rain.py`. Missing hours are never filled. A ring, instead of a filled circle, marks a
  station with less than 22/24 of the hours: its total is a lower limit. Without rain in the
  hours measured, such a station has no colour, because it could have rained. The legend says how many days
  the archive covers. It is valid at the station only and says nothing about the soil.
- Stations: the menu chooses the variable and the legend chooses the network (IPMA, aerodromes, SNIRH or
  all). The shape is the network: circle, triangle and square, and diamond for Spain. The filling is the
  state: filled for a recent value, outline for an old or incomplete one, small and empty for no value.
  With all the networks only IPMA has colours, because the others measure other hours or other variables.
- Gusts at aerodromes: IPMA's stations publish only the mean wind, so `scripts/metar.py` stores the
  reports of the 21 Portuguese aerodromes that answer at NOAA's Aviation Weather Center. That
  source cannot be read by a browser, so the page is as late as the last archive run. A gust is
  reported only when it stands out from the mean wind (in our data, always by 10 kt or more): a blank is
  "sem rajada comunicada", never zero. Each report describes the 10 min before it. Gusts are
  not compared with IPMA's criteria, because an aerodrome does not represent a district.
  The files grow by about 70 kB per day, 26 MB per year before compression.
- Stations of SNIRH: rain, maximum wind and temperature of the last day received from each
  station, from `recent.csv` in the branch `history`. They are squares, off by default, and never
  mixed with the hourly values of IPMA. Filled: a value of the last 3 days. Outline: up to 30
  days. Small: only historical series. They do not follow the time cursor or enter the extremes.
- Stations of Spain: temperature, rain of 1 h and wind (mean of 10 min, IPMA uses 1 h) of about 20
  stations up to 100 km from the border, from EUMETNET (E-SOH). They are read when the
  person asks for them in the legend, drawn as diamonds, only on large windows, and never
  enter the extremes or the comparison with the criteria. The rain of 12 UTC is often missing at the source.
- Moving the time cursor to the past shows the warnings that the archive had recorded
  at that time, and the station values of that hour. Without an archive check in the
  previous 3 h, the page says so and shows the current warnings.
- Satellite: EUMETSAT EUMETView. High clouds appear displaced from their true
  position, and the resolution over Portugal is lower than nominal.
- Forecast: model output, not reviewed by a forecaster and not from IPMA.
  - From Deutscher Wetterdienst: rain in 3 h (ICON-EU; ICON global for the Azores and wide
    views) as maps (WMS), with the palette of the image replaced, because DWD uses the yellow
    and red that here belong to warnings; an unknown palette is refused; mean wind, temperature at 2 m and sea level pressure as values on
    a 0.25° grid or coarser (WCS), read in 3 h steps and interpolated to the time of the map.
    Every request names the model run, because this service otherwise answers with the oldest
    run it keeps. Isobars, highs (A) and lows (B) are
    made in the browser from pressure values 1° apart.
    Small centres can be missing.
  - Pressure comes first from one file (39 or 40 times, 165 kB), so that the animation does
    not depend on the speed of DWD. `scripts/pressure.py` writes it in the archive runs, rounded
    to 0.1 hPa, and its header says which run each time comes from. It is kept in the branch
    `model`, whose single commit is replaced each time, because in `main` it would add about
    240 MB of history each year. When it is missing, damaged or more than 18 h after the start
    of its run, the page asks DWD.
  - DWD's value service (WCS) answers with the oldest run that it keeps unless the request
    names one, so every request names the run.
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
- Radar of Portugal: images of rain rate that IPMA publishes for the mainland (Arouca, Coruche
  and Loulé), the Azores (Flores, Terceira and São Miguel) and Madeira (Porto Santo), every
  5 min and 5 to 10 min late, with a reach of 300 km. The page may show them but not read their
  pixels, so it does not say where it rains, and it finds the newest one by asking for the
  possible names (at most 12 for each area; an image is used up to 90 min old, or 30 min in
  the past). An SVG filter in
  `site/js/islands.js` changes IPMA's colours to the classes of the other radar. The limits at 0.1,
  0.5, 2, 10 and 30 mm/h are limits of IPMA's scale; the one at 5 is halfway between its 4 and
  6. The page checks the filter on sample colours and draws nothing if the browser gets one wrong.
  An image does not tell if one of the radars is missing, and its rain rate is not
  computed like that of OPERA, so the two may differ.
- Radar outside the reach of those of the mainland: rain rate composite of EUMETNET OPERA
  (CC BY 4.0), every 15 min, about 13 min late, 2 km (4 km in the wide views). The browser reads
  only the tiles over the region. It also covers the mainland when the image of IPMA is missing;
  then the page names the districts where any pixel has 0.1 mm/h or more and says how many of
  the three radars of the mainland the composite has. It had none of Arouca from 28 December
  2026, when the archive starts, and lost Coruche at 12 h on 29 December: on 30 December it
  missed rain in the northwest that the gauges and the images of IPMA show. Up to now the
  radar takes the place of the rain forecast on the map, when both are chosen.
- Snow on the ground: Snow RGB of Meteosat, only from 10 to 14 h UTC. With a low sun the high
  clouds take the red of the snow. Outside those hours the page keeps the last image.
- Wind on the sea: arrows of the ASCAT radars of Metop-B and Metop-C, drawn by EUMETSAT (OSI SAF,
  12.5 km), morning and evening, 3 to 5 h late. The page joins the orbits of one morning or evening, newest on top,
  and changes the colours to its own classes of wind, at limits of the Beaufort scale. The times
  shown are the start of the first orbit and the end of the last, so each arrow is within them.
- Wind particles follow the mean wind at 10 m. They stop on request, and start still when
  the system asks for reduced motion.
- Municipal forecast: rain and gusts (ICON) at the point that IPMA uses for its own
  municipal forecast, and waves and sea level (Météo-France models) with the peak period of the waves (ECMWF) at a point about 4 km
  offshore for the 82 coastal municipalities, all from Open-Meteo. The page shows values,
  the time of the peak and IPMA's warnings, and never derives a level of risk. Points and
  outlines are built by `scripts/build_towns.py`.
- Tides: high and low water are the extremes of the modelled hourly sea level, by parabolic
  interpolation. At the Cascais tide gauge, over 32 h (28 and 29 December 2026), the times differed by at
  most 7 min and the heights by 4 cm (RMS, mean offset removed). Other places were not
  checked. Not for navigation.
- Measured sea level: for municipalities whose sea is at most 30 km from the tide gauge of
  Cascais, Lagos or Ponta Delgada, the panel can read the last 25 h of the gauge (IOC, 0.2 to
  1 MB, on request). `site/js/gauge.js` makes means of 10 min without spikes and removes the
  median difference to the model at the gauge, because the zero of a gauge is arbitrary. A rise
  that lasts longer than a day is therefore not seen. The rest is an estimate, not the storm surge: the model
  already includes the effect of air pressure. On a calm day (29 December 2026) it varied
  between -10 and +8 cm at Cascais and Ponta Delgada (standard deviation 4 cm).
  The comparison is refused when the measured tide has another size (more than 25 %) or time
  (more than 40 min) than the model. This is the case of **Lagos**: on that day its gauge showed 47 % of
  the modelled tide, 115 min late, so the page says so and shows no difference.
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
- Warnings of Spain: AEMET, through MeteoAlarm, for the 23 land and coastal zones within
  about 25 km of the mainland. MeteoAlarm does not let other pages read its feed, so
  `scripts/spain.py` does it in the archive runs. The level is AEMET's and is shown as a word
  and a density of lines, never with the colours of IPMA. The criteria of the two services
  differ. Outlines: `scripts/build_spain.py`. After 24 h without a new read nothing is shown.
- Burnt areas: perimeters mapped by EFFIS on satellite images. Small fires are often missing,
  and `scripts/burnt.py` leaves out those under 10 ha (on 29 December 2026, 61 % of the
  fires and 2 % of the area). They are not the official figures, and not active fires.
- River discharge: GloFAS model (about 5 km) at six points, read by the browser from Open-Meteo,
  against the middle half of the days of the same month in 1997-2020, with a tolerance of 10 %. It is
  not measured and not a flood warning. The cell nearest to a place can belong to a stream, so
  each one was compared with a gauge of SNIRH by `scripts/build_rivers.py`:

  | Point | Period of the gauge | Gauge, m³/s | Model / gauge |
  |---|---|---|---|
  | Minho, Foz do Mouro | 2003-2020 | 216 | 1.09 |
  | Douro, Régua | 1939-1969 | 515 | 0.88 (other period) |
  | Vouga, Pessegueiro | 1936-1949 | 21.5 | 0.94 (other period) |
  | Mondego, Coimbra | 1955-1985 | 92 | 0.61 (other period) |
  | Tejo, Almourol | 1997-2020 | 285 | 1.15 |
  | Guadiana, Pulo do Lobo | 1997-2020 | 46 | 1.32 |
  | Sado, Moinho da Gamitinha | 1997-2020 | 5.8 | 2.93, left out |

- Dust and PM10: CAMS global model (about 45 km), hourly, at up to 100 points per view, read by the
  browser from Open-Meteo. PM10 includes sea salt and smoke, not only dust.
- Open occurrences: no public list was found for the Azores and Madeira, and the page says so. ANEPC, mainland only, read by the browser from the service of ANEPC's own page
  every 5 min, for the numbers of the panel and the layer. `data/occurrences` keeps when each one opened and closed, seen about once an hour. Only natural hazards are asked
  for (floods, landslides, falls of trees or structures, wind, snow, rural fires), with type, start and
  municipality, and the archive also keeps the number of the occurrence: no address, locality or coordinates. The mark is at the municipality. The cause is not
  always weather, and some stay open for months. The service states no licence; the data are public administrative
  information, reused with the source named (Portuguese Law 26/2016, article 19).
- Stations close to a criterion: rain in 1 h and 6 h, and mean wind in the Azores, from
  80 % of the yellow limit. An empty list does not mean that there is no hazard.
- Lettering: six sizes, defined and explained at the top of `site/style.css`. Charts stretch to their box, so
  `site/js/lettering.js` keeps their text at the smallest of the six. Columns of numbers have fixed decimals.
- Blues: `--link` is text to press, `--accent` the edge of what is selected and the main action, `--sel` the
  background of what is selected. The blue of the charts is only for measured values.
- Layout: sizes are in `rem`, and the base size grows with the window from about 1920x1000
  upwards. The map fills the height that is left by the timeline. There are one, two or
  three columns according to width and shape, and phones have controls below the map.
- Libraries stored in `site/vendor`: Leaflet 1.9.4 (BSD-2) and Barlow (OFL).

## Radon

One layer of the map ("Outros dados", with the flood zones) has the radon susceptibility index of each parish, as
published: APA for the 2882 parishes of the mainland (file of 2022) and the Regional Government of Madeira for its
54 (2024). No index was found for the Azores: the legend lists four local studies instead. It has three classes. It does not give the value of a building, which only a
measurement gives, and it is not a level of risk of this page. The outlines are those of CAOP 2023 and 2024 (DGT), because the
index does not have the parishes created in 2025. `scripts/build_radon.py` makes `site/data/radon.json` from the
PDF and CAOP files and stops when a parish of one is not in the other.

## River basins

`site/bacias.html` shows river basins and their parts. The rivers shared with Spain are drawn in both countries.

- **Terrain:** the 2 m LiDAR terrain model of DGT, reduced to 10 m with the lowest height of each cell, so that
  water passes under bridges and embankments. In Spain, the 5 m LiDAR model of IGN. Shared rivers use one
  grid of 20 m, or 40 m in the Douro and the Guadiana because of their size. The terrain is downloaded for one basin at a time and deleted afterwards. It is not in this repository.
- **Madeira:** the 10 m terrain model of the Regional Government, which is not LiDAR. Its file declares EPSG:5016, but
  the heights only agree with the summits and with an independent model (GEM-15 of Google) when it is read as EPSG:3061,
  the older system: about 510 m apart. The 26 basins differ by less than 6 % from the areas of Caetano (2014, IST), except
  Santa Luzia, which is 8 % below it and 1 % above EARAM2, the study of the Regional Government. On the plateau of Paul da Serra
  the model is almost flat, and GEM-15 (CC BY 4.0) gives the divide between Janela and Madalena. An urban strip of 1.2 km²
  between Santa Luzia and João Gomes is in neither, because the studies do not agree. There is no rare rain yet.
- **Azores:** the 5 m LiDAR terrain model of DGT (2024), reduced to 10 m. Each basin is compared with the official map at
  1:25 000 of the Regional Government (CC BY 4.0). It is shown when it has a name, at least 3 km², an area within 8 % and an
  overlap (intersection over union) of at least 0.85: 75 streams in seven islands. Ribeira Grande and Ribeira Seca, in the north of São Miguel, are 10 and 11 % smaller
  than in the official map, with an overlap above 0.85. The valleys are the same. The plain near the sea has no channels, and the divide is
  the one of the LiDAR, the same with the lowest and with the mean height of each cell. A plain of 2.5 km² that only
  reaches the sea behind the beach is in neither. The closed basins of lakes and craters are left out,
  as in the official map. On recent lava, as in Pico, few streams pass. The forecast model
  has cells of about 11 km there, so neighbouring streams can get the same value.
- **Graciosa and Corvo:** no stream meets those limits, so lower ones are used: 1 km² or more, with or without a name, and
  an overlap of at least 0.60. This gives eight streams in Graciosa (overlap 0.60 to 0.86) and Ribeira da Lapa in Corvo (0.86).
  Graciosa is low and full of volcanic cones, and the LiDAR gives other divides than the 1:25 000 map. Ten ways to treat the
  hollows of the terrain gave nearly the same basins there. The page shows the official area and the overlap of each stream.
- **Parts:** Pfafstetter numbers, from the four largest tributaries at each level. Even numbers are
  tributaries and odd numbers are reaches of the main river.
- **Check:** a basin is added only when its area agrees with the outline of APA. Differences so far are below 3 %.
- **Douro:** 97 689 km², of which 18 643 km² in Portugal (APA: 18 640 km²). The overlap with the official outlines is 0.999.
  Some reaches have no name in the official lists of
  rivers, or a different one on each side of the border. They use the name of the maps (Tâmega, Sabor, Tuela, Maçãs, Arlanza).
- **Guadiana:** 67 214 km², of which 11 594 km² in Portugal (APA: 11 597 km²).
- **Forecast rain** (`scripts/basins.py`): mean of ICON at points inside the basin, every 3 h.
- **Rare rain:** rain reached once in 10 and once in 50 years on average. Daily means of the basin come from the
  SNIRH and IPMA gauges, weighted by distance. The largest value of each year in 1, 2 and 3 days is fitted to a
  Gumbel distribution, and multiplied by 1.13, 1.04 and 1.03 to compare with any 24, 48 or 72 h.
- **Rare rain of Minho and Lima:** long gauges of AEMET (GHCN-Daily, NOAA) are added. GHCN leaves out the days that AEMET
  marks as rain below 0.1 mm. They count as zero when the thermometer was read, the gap has at most 3 days and the
  other gauges had 10 mm or less on average. In 22 wet spells of 2022 to 2026 the mean was compared with the dense network of
  MeteoGalicia: in the Minho it was too high, and it is multiplied by 0.88 (scatter of 23 % between spells). In the Lima
  the difference was not significant, and there is no correction.
- **Rare rain of the Douro, Tejo and Guadiana:** the Spanish part is the mean of the daily grid of AEMET (ROCIO_IBEB version 2, 5 km,
  3236 gauges, 1951 to 2022). The Portuguese part comes from the SNIRH and IPMA gauges. Each part counts by its area in each day. A day of the
  grid starts at 7 h, so it goes with the SNIRH day that ends on the next morning. Against 14 long gauges of AEMET the daily correlation
  is 0.88 to 0.95 in most of them since 1980. For the mean of the gauges, the highest day of each year is 7 to 11 % lower in the grid, and 3 days
  differ by 2 % at most. No correction is made. The grid is not used in the Minho and Lima, because in Galicia its days are one day off in the older years.
- **Time of concentration:** six formulas, not shown above 2000 km². They do not include reservoirs.

Limits: there are no flood flows, because they were not yet compared with measured flows. The upper Sil has few
gauges, and the value of the Minho depends on them. The streams come from the terrain and differ
from official maps, most of all near motorways and quarries. The page gives no level of risk.

**Roads and places:** the button "Estradas e povoações" puts the map of OpenStreetMap over the relief, in greys. The tiles are asked for only
while it is on, and only those in view, as the tile policy of OpenStreetMap requires. The drawings are in national coordinates: `geo` in the file of each basin
is a polynomial that gives the place of each tile (error below 0.1 pixels of the drawing).

Files in `site/data/basins`: `index.json` (outlines and rare rain), `places.json` (search), one `.json` and one
`.jpg` for each basin, read only when it is opened.

## Time series

The panel of a station shows the last 24 h, 7 and 30 days, 12 months and, after the first
complete calendar year, years. The chart has only values of that station, never of a model
or of another station:

- **Measured**: filled circles and bars. A hollow circle includes hours interpolated between
  the hours of the same station, and a hatched bar is a lower limit of the rain, because
  hours are missing.
- **Usual value** (dashed line), 1991-2020: IPMA normals of temperature and rain, for the 24
  stations that have them, copied from its page by `scripts/build_normals.py`. IPMA's mean
  temperature is the middle of minimum and maximum, which is not the mean of 24 hours
  (0.7 °C higher on 28 December 2026, 189 stations).

`scripts/series.py` makes the derived files from `data/stations`, which it never changes:

| Path in `data/series` | Content |
|---|---|
| `daily/YYYY/<station>.csv` | One row per finished day |
| `open.csv` | The same for the days still receiving data, all stations |
| `periods/<station>.csv` | Finished months (`2027-01`) and years (`2027`) |
| `filled/YYYY-MM.csv` | Every interpolated hour of finished days |
| `days.csv` | Days processed, hours without any data, stations with valid values, hours filled |

`n_*` counts measured hours, `filled_*` estimated hours and `days_*` valid days. Units are
those of the observations (wind in m/s). Days are 00 to 23 h UTC.

**Rules for gaps**

| | Temperature | Mean wind | Rain |
|---|---|---|---|
| 1 to 3 h missing | straight line between the hours around (`interpolated`) | the same | empty |
| Longer, or without a value on both sides | empty | empty | empty |

- Daily mean: 24 hours after filling, at least 18 of them measured. Minimum and maximum
  use measured hours only.
- Monthly mean: at most 10 missing days and fewer than 5 in a row (WMO-No. 1203).
  Annual mean: 12 valid months.
- Rain: the sum of the measured hours, always with their number. It is a total only when
  no hour is missing. Otherwise the real value is the same or higher.
- Values outside the plausible limits given above count as missing.

**Why.** `python scripts/series.py check` hides known values, fills them and prints the
error. On 27 to 29 December 2026 (37 hours, 199 stations):

| Hidden | Temperature, RMSE | Mean wind, RMSE |
|---|---|---|
| 1 h, interpolated | 0.51 °C | 0.85 m/s |
| 3 h, interpolated | 0.94 °C | 0.99 m/s |
| 6 h, interpolated | 1.65 °C | 1.15 m/s |
| Daily mean, 3 h left out | 0.45 °C | 0.14 m/s |
| Daily mean, 3 h interpolated | 0.11 °C | 0.10 m/s |

Two days of winter weather are too few to conclude: fronts and summer days will give
other errors. Repeat the check after 30 days of archive, and each season.

### Quality control

`scripts/quality.py` tests every hour before anything is calculated. The archive in
`data/stations` is never changed: a value that fails is left out ("excluded") or only listed
("suspect") in `data/series/quality`, with the test and the value it was compared with.
IPMA publishes no quality flags, and these limits are of this project.

| Test | Limit | Result |
|---|---|---|
| Range | temperature -20 to 50 °C, rain 0 to 150 mm/h, mean wind up to 200 km/h | excluded |
| Spike | one hour 8 °C or 15 m/s away from the hours before and after, not seen around it | excluded |
| Stuck | same value for 12 h or more while the neighbours changed 3 °C or 1.5 m/s (wind of zero does not count) | excluded |
| Spatial | temperature 12 °C (suspect) or 18 °C (excluded) from the median of the neighbours, corrected by 6.5 °C per km | both |
| Calm | wind of zero all day, with 3 m/s or more around | suspect |
| Dry | no rain all day, with 10 mm or more around | suspect |
| Alone | 20 mm or more in an hour, with no rain around in 3 h | suspect |

Neighbours are the closest stations within 50 km, at least 4 and at most 8. On 27 to 29
December 2026 none of 20,389 values failed; the largest real difference was 10.9 °C, with fog
in Chaves. With errors added on purpose to 60 stations each, the tests found 47 spikes of
10 °C, 56 of 15 °C, 49 stuck thermometers, 52 stuck anemometers and 55 offsets of 15 °C, but
only 6 offsets of 8 °C: a sensor that is wrong by a few degrees can pass.

**To repair a gap**: nothing has to be done after missed runs of up to 23 h, because IPMA
gives the last 24 h. Later than that the hours are lost and stay empty (`hours_without_data`).
After a change of the rules, run `python scripts/series.py rebuild` and commit `data/series`.

### Historical series

The sheet of a station in the page "Estações" shows the old series of each station by year, month and day, only with
values measured there. The files are in the branch [`history`](https://github.com/PedroMMGoncalves/pt-meteo-watch/tree/history),
so that the archive runs do not have to read them:

| Path | Content |
|---|---|
| `stations.csv` | Series, position, period, days with values, mean rain of the complete years, extremes |
| `months/<id>.csv` | Months and years: sum of the rain with the number of days, means |
| `days/<id>.csv` | Days (SNIRH, and Lisbon of IPMA) |
| `counts/<id>.csv` | Days of each year above or below fixed limits, in years with 95 % of the days |
| `years/<area>/<year>.csv` | A row for each SNIRH station and variable, with a value for each day of the year (`-`: no value), for the report of an event |
| `completed/<id>.csv` | Months with the gaps estimated, each value marked 0 (measured) or 1 (estimated) |
| `completed/methods.csv` | Formula, error and stations used for each completed series |
| `drought/<id>.csv` | Standardized precipitation index (SPI) of 1, 3, 6 and 12 months |
| `loss.csv` | Each SNIRH gauge against IPMA's long series, before and after 2001: `less`, `unsure` or `steady`, with the change in % |
| `shift.csv` | Half years in which the dates of a gauge seem to be one day late (1) or early (-1) |
| `rare.csv` | Rain of 1, 2 and 3 days with a chance of 1 in 10 and 1 in 50 in any year, with its 90 % interval |
| `rare-recent.csv` | Rain of the last 30 days that reached one of those values |
| `season.csv`, `season/<id>.csv` | Rain since 1 October against the other years of the station, now and for each day of the year |
| `ranks.csv` | Values of the last 30 days among the 10 most extreme of their month in the series, with the place and the years compared |
| `waves.csv`, `waves-base.csv` | Heat and cold waves, and the series with enough years to look for them |
| `recent.csv` | Last day of each SNIRH station with a value in 30 days, for the main map |
| `quality.csv` | Values left out (`excluded`) or doubtful but kept (`suspect`), with the test |

- **SNIRH** (Agência Portuguesa do Ambiente): rain, temperature and wind of its weather
  networks. The date of a daily value is that of the reading at 09:00, so it belongs to the
  24 h before. Hourly temperature and wind become days of 00 to 23 h with 18 h or more.
  Humidity, radiation and evaporation are its daily values. The daily radiation is labelled
  W/m2 but is a sum of 24 hourly means (Wh/m2); it is converted to MJ/m2.
- **IPMA**: 17 long monthly series, the mean of the mainland, and the days of Lisbon.

**Doubtful values.** Each day of SNIRH rain is compared with up to 8 stations within 30 km, corrected by the usual
ratio of the station to them. Temperature and wind have fewer stations, so theirs are up to 60 km away. These values are never
removed: they stay in every file, with the names of the variables in the column `doubt` of the days, the number of days
of rain in the months and a `?` in `years/`. They make no record, and months with doubtful rain are estimated as if missing.

| Test | Rule |
|---|---|
| `empty` | a month with 5 % or less of the usual rain of the station (60 mm or more), when two neighbours had half of theirs or more. It comes first, and these months are not used to judge others: in the winter of 2018-2019 most gauges of some areas failed together |
| `far`, one day | 60 mm or more, 5 times the expected and twice the most at any neighbour on the day before, the same or the next |
| `far`, five days | 100 mm or more in five days, 3 times the expected and 1.5 times the most at any neighbour |
| `low` | five days with 80 mm or more at the neighbours, and less than a tenth of it here: a blocked gauge |
| `long` | six months with 200 mm or more expected, less than a quarter of it here, and less than 0.4 of the second driest neighbour: the months with less than 0.4 of the expected |
| `far`, temperature | minimum or maximum more than 12 °C from the median of the neighbours at the same altitude, and 8 °C outside all of them |
| `far`, wind | 20 m/s or more and 3.5 times the most at any neighbour, or 2.5 times up to 15 days from such a day |

In the build of 30 December 2026 they were 75 573 days of rain (0.7 %), 460 of temperature and 67 of wind, in 567 stations.
A local thunderstorm can be among them, and faults remain where there are few neighbours or many failed together:
read a drought index of -3 with care.

**Less rain since 2001.** The gauges of SNIRH measure less rain since about 2001 than the same gauges did before.
Against IPMA's long series up to 40 km away, in whole months without doubtful days, the ratio of the sums changed
by 0 % in 1970-1994, -12 % in 2001-2005 (291 pairs) and -17 % in 2006-2010 (248 pairs), compared with 1980-2000.
Later years have few pairs. Pairs of IPMA stations do not show it (+6 % and +4 %), and neither did the rain of ERA5 at 9 IPMA sites.
Not all gauges are affected and the cause is not known; the change to automatic gauges is a possible one. The tests above cannot
see it, because the neighbours changed too. The values are not corrected. Records, counts of days, estimated months and
the drought index after 2001 are affected, so the pages say it and no trends are given.

The workflow `history.yml` makes all of them again, once a day, from the download of 29
December 2026 (release [`snirh-base`](https://github.com/PedroMMGoncalves/pt-meteo-watch/releases/tag/snirh-base))
and the newer values in `data/snirh`: tests, means, estimated months and drought index.

**Daily download of SNIRH.** SNIRH answers 403 to GitHub Actions (tested on 29 December 2026),
so a computer in Portugal downloads the new values and pushes them. It does nothing else. To
install it, or to move it to another Windows computer, with Python 3.11, Git and an account
that can push to this repository:

```powershell
git clone https://github.com/PedroMMGoncalves/pt-meteo-watch.git
powershell -ExecutionPolicy Bypass -File pt-meteo-watch\scripts\install_snirh.ps1
```

The task runs a copy of the scripts, made by the installer outside the clone: a change on GitHub does not run on
that computer until somebody reads it and runs the installer again. The task runs every day at 10:30, or when the computer is on again. Nothing is kept only on
that computer: each download starts 7 days before the last value on GitHub, and 45 days before it once a week, so missed days
are recovered. After 7 days without new values, the workflow opens an issue. New
stations of SNIRH are added when they appear in its list, read once a week. Series without values for 30 days are asked for
once a week, and those without values for 400 days, or never seen, once in 30 days. On other systems, run `python scripts/snirh.py update CLONE`, where
CLONE is another clone, used only for this.

| `data/snirh/YYYY-MM.csv` | |
|---|---|
| `uid`, `date` | Number of the station in SNIRH, and day |
| `series` | `rain`, `tavg`, `tmin`, `tmax`, `temp_h`, `wind_h`, `wmax_h` (maximum wind of the hour), `humidity`, `radiation`, `evaporation`, as received and before the tests |
| `values` | One value, or 24 hours separated by spaces with `-` where empty |

**Few requests to SNIRH.** It is a public service, so a day takes about 25 requests and never more than 60, one at a time and 3 seconds
apart, each with up to 45 stations. The download stops at the third answer 403. The table of SNIRH does not say which column is of which
station: it is used only when it has a column for each station and repeats at least 80 % of the values already stored. If not, it is
asked for again in two halves, down to one station.

**Reservoirs.** The same daily download asks for the volume of 76 reservoirs, in two requests (`scripts/reservoirs.py`).

| `data/snirh/reservoirs/` | |
|---|---|
| `YYYY-MM.csv` | `uid`, `date`, `volume` in 1000 m³, the last hour of the day, as received |
| `latest.csv` | Last value of each reservoir, and the nearest one to 7 days before |
| `list.csv` | Reservoirs asked for, with a value in the 60 days before 1 January 2027 |

`site/data/reservoirs.json` has the highest volume measured and the usual volume of each month (25 %, 50 % and 75 % of the
years since 1990, with 10 years or more), made by hand with `scripts/build_reservoirs.py`. The rules that leave out
impossible values are in that script. The page gives the percentage of the highest volume measured, not of the capacity, because
no open official table of capacities was found. Discharges are not in these data.

Tests of the daily series: temperature outside the records of mainland Portugal (-16 and
47.3 °C) and other impossible values, minimum above maximum, one hour 8 °C away from
both sides, a minimum or maximum 14 °C away from the day before and the day after, the same
value for 12 h, wind of zero for 72 h, a mean wind above 30 m/s in an hour, a maximum wind above
50 m/s, below the mean, above 5 times the mean (from 15 m/s), or with the same value of 30 m/s
or more 4 times in the series, which is an error code and also removes the mean of that hour, a minimum or maximum more than
4 quartile ranges from the median of the month, temperature 12 °C (mean) or 15 °C (extremes)
from the median of 3 or more stations within 30 km, a month without rain when they had 60 mm,
100 mm in a day when none had 10 mm, and a maximum wind of 30 m/s when none had 10 m/s. All of these values are left out. Small offsets and
changes of instrument or place are not corrected.

**Marks of the rain gauges.** `python scripts/build_marks.py` writes what is known about each gauge and changes no
value. The rules and limits are at the top of the script. Results of 30 December 2026:

- Lost rain: of 486 gauges that can be compared with IPMA's long series up to 80 km, 167 measure at least 20 % less
  since 2001 and 122 show no loss. The loss grows: in the 382 gauges with 2 years or more in each period, medians of
  12 % in 2002-2005, 17 % in 2006-2010 and 27 % in 2011-2018. The same test in years without the problem marks 2 to 8 % of the gauges, not 34 %.
  In 194 gauges there is only one reference. With 2 or more, 79 of 292 (27 %) measure less. If the gain of every
  reference were wrong by 10 %, 76 of the 167 would still do.
- Shifted dates: 752 half years, most of them before 1950 and from 1970 to 1999.
- Rare days: 331 gauges with 30 years or more. The highest day measured passes the 1 in 50 value in 69 % of the
  series, and 67 % was expected from their length.

**Climate normals** ([`#normais`](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#normais)).
`python scripts/build_climate.py` calculates the mean of each month in 1961-1990, 1971-2000, 1981-2010 and 1991-2020,
for rain and temperature. A normal needs 24 of the 30 years in every month. A month counts with every day of rain, or with
5 days of temperature missing at most. Months with doubts and estimated months are left out. The result is `normals.csv`: 1155 normals
of 404 series on 30 December 2026. IPMA's own normals of 1991-2020 (`site/data/normals.json`, 24 stations) take the place of the calculated ones.
In the 7 stations with both, the year differs by 0.4 °C and 5 % of the rain at most. The page marks the
normals after 2001 of the gauges that lost rain, or may have lost it.

**Estimated months.** `python scripts/build_completed.py` fills gaps of temperature and monthly
rain from other stations of the same history, never from a model. The page shows them only on
request, as outlines and with the sign ≈. For the same month of the year, with the stations x
(gap) and i (others within 60 km for rain and 120 km for temperature):

| Formula | Temperature | Rain |
|---|---|---|
| Simple | mean of Ti + (mean Tx - mean Ti) | mean of Pi · mean Px / mean Pi (normal ratio) |
| Weighted | the same, with weights r²(n - 2)/(1 - r²) (Young, 1992) | the same |
| Regression | multiple linear | multiple, with square roots |

A station i needs 10 years in common, a correlation of 0.8 and no break against x (SNHT,
Alexandersson, 1986, limit 12). Blocks of three whole years are hidden and estimated from the
other years; each station gets the formula with the smallest error, and is filled only if it
explains 70 % or more of the variance around the usual value of the month. The error of each
station is in `methods.csv`. Extremes always come from measured days. Radiation, wind and
evaporation are not estimated: radiation reached 70 % in 3 of 82 stations.

Humidity is estimated directly, or from the vapour pressure (FAO-56, equation 11) with the
temperature. Each station gets the one with the smaller error, which for the second includes
an estimated temperature.

**Calculated values.** Reference evapotranspiration by the formula of Hargreaves (FAO-56,
equation 52), and SPI by a gamma distribution with 30 years or more (WMO-No. 1090). They are
not measured.

### Recent extremes, heat and cold waves

`python scripts/build_extremes.py OUT` compares each daily value of the last 30 days (rain, maximum and minimum temperature) with
the days of the same calendar month in the same station. It needs 10 years of that month with 25 days or more. A gauge that measures,
or may measure, less rain since 2001 is compared only with its days since 2002. The sheet of a station also gives the place
of each month and year. IPMA's hourly stations are not ranked, because their record here starts in December 2026.

A heat wave follows the [definition of IPMA](https://www.ipma.pt/pt/oclima/ondascalor/): 6 or more days in a row with a maximum more than
5 °C above the mean of the daily maxima of the month in 1991-2020. Here 15 of those 30 years are enough, because the sensors of SNIRH
are recent. A cold wave is the same rule with the daily minima below their mean. A day without a value ends a wave, so some may be missing.

### Rain since October

`python scripts/build_season.py OUT` adds the rain of each station from 1 October and compares the sum with that of the
other years up to the same day: median, middle half, driest and wettest year, and place. It needs 10 years with all days but 11,
and at most 5 days missing in the season of now. Missing days are never estimated, so the sum is then a lower limit.
Blocked gauges would look like a drought. Each season is therefore compared with the stations up to 60 km: past seasons that
do not agree are left out, and the season of now is shown as doubtful, without a place. The rules are in the script.

## Statistics

`scripts/stats.py` makes `data/stats` from the series, for the pages
[Statistics](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#estatisticas) and
[State of the stations](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#estado): one table of
stations for each day, month and year, the same for each area and region, and the newest hour of
each station. The header of the script describes the files and the rules.

The page [Stations](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#estacoes) lists
the stations of the three networks (IPMA, SNIRH and aerodromes) together, by place and by name. Each one
opens a sheet with its whole record and the CSV files.

- The value of an area is the mean of its stations, not of the territory.
- An open day, month or year is marked as provisional. Means need the same days as in the series.
- The usual value of a month exists for 24 stations (IPMA normals 1991-2020), and is compared with the
  middle of the mean minimum and the mean maximum, as IPMA calculates it.

## Estimated maps

The map can estimate temperature and pressure between the stations (`site/js/estimate.js`). It uses
only values measured in the same hour: a linear trend with latitude, longitude and altitude (only
altitude in Madeira, no altitude for pressure), plus what is left at the 20 closest stations, weighted by the inverse
of the distance. The legend gives the error of the hour: each station is hidden and estimated from the others.

Error (RMSE) of that test on 24 hours of 28 and 29 December 2026:

| | Mainland | Azores | Madeira |
|---|---|---|---|
| Temperature, mean of the stations | 2.7 °C | | |
| Temperature, ICON model at the station | 2.2 °C | 1.4 °C | 1.4 °C |
| Temperature, this method | 2.1 °C | 0.8 °C | 1.4 °C |
| Pressure, this method | 0.7 hPa | not shown | not shown |

Starting from the model instead gave 2.1, 1.0 and 1.3 °C, too little to depend on it. Wind (5.1 km/h,
against 5.5 for the mean) and humidity (11 against 12 %) have no map because the estimate hardly
improves on the mean, and rain was too rare in those hours to test. One day of fog and inversions is
not all weather: repeat it in other seasons. Altitudes are in `site/data/elevation.json`, made by
`scripts/build_elevation.py`; run it again when IPMA adds stations, because one without altitude is not used.

## Any day, and stations side by side

**Any day** ([`#dia`](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#dia), `site/js/day.js` and
`dayview.js`): rain, highest wind and temperature of every station on a chosen day, from the files of the branch
`history` and of `data/stats`. SNIRH and IPMA are never joined. The card of a station says the place of the value
among all its measured days, and marks the highest day of each year with at least 300 days. The pages of
the storms use the same parts. `shown` in the file of a storm sets other days than its own.

The pictures are read by the browser from their source and nothing is stored (`site/js/pictures.js`):

| Layer | Source | Since |
|---|---|---|
| Clouds, one picture a day | MODIS on Terra and Aqua, NASA GIBS | 24 February 2000 |
| Clouds at 00, 06, 12 and 18 UTC | Meteosat infrared, EUMETSAT | October 2020 |
| Rain rate, each hour | IMERG, about 10 km, NASA GIBS | 1998 |
| Sea level pressure | ERA5, and ICON for the last 6 days, through Open-Meteo | 1940 |

- IMERG is an estimate from satellites, not radar. Its colours are changed to the rain scale of the page.
- The pressure is asked for at 269 points: every 4° over the Atlantic and Europe and every 1.5° around Iberia.
  With 3° alone, the centre of storm Kristin passed between the points. The value of a centre is approximate.
- Open-Meteo counts each point as a request, for up to 14 days, and allows 600 a minute and 10 000 a day. The page
  asks for fixed blocks of 14 days, so moving from day to day repeats few requests.
  An answer is kept in the browser for 3 h.
- The limits are for each internet address, so visitors do not use up the quota of others, except when they share a
  network. The same is true of the files read from `raw.githubusercontent.com`.
- There are no fronts and no radar of past days. The public archive of the European radar composite was still
  empty on 30 December 2026.

**Files to download.** "Guardar dados" saves what a page has. Everything is made in the browser.

- Excel (`site/js/book.js` for the content, `site/js/xlsx.js` for the file, no library). One workbook for a station: summary, charts, years,
  rain and temperature by month, months, estimated months, days, normals and notes. One for the stations of a place or of a
  search, with months and years, up to 120 stations. Also for a period, the normals, a comparison and an event.
  Totals and means are formulas. No meaning depends on a colour alone: an incomplete, doubtful or estimated value has the sign ≥, ? or ≈,
  or a text beside it. The charts have a description for screen readers and their values in a table. Excel has no dates before
  March 1900, so those are text.
- CSV (`site/js/export.js`), with semicolons and decimal comma: hours of the month (IPMA, as published), days, months, years,
  estimated months and the values of the other pages. The original files, with commas and the wind in m/s, are still linked at the end of each page.

**Search by municipality.** `site/data/places.json` has the municipality of each station (limits: CAOP 2025, DGT), so that
"Gaia" finds Porto, Serra do Pilar. It is made by hand with `scripts/build_places.py` when there are new stations.

**Hour by hour** (`site/js/hourly.js`): rain, temperature and gust estimated at the place of the chosen station, from ERA5 and
ERA5-Land since 1940, and from ICON for the last 6 days. They are never joined to the measured values. The page shows
the measured value next to the estimate for the same hours (for SNIRH rain, the 24 h until 09:00). A model gives the mean of an
area of several kilometres, so local extremes are often missed.

**Side by side** ([`#comparar`](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#comparar), `site/js/compare.js` and
`compareview.js`): up to three series, each one a station in a year. A month needs every day for rain and at most 5
missing for the other variables. The usual value is the mean of the same station in 1981-2010. It is called a
normal only with 24 of the 30 years in every month, and is not shown with fewer than 10. The page warns when a gauge
measures less rain than before 2001, or when that could not be checked.

## Storms

The page [Storms](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#tempestades) joins the
measured values of the days of a storm with links to photos of the damage, by municipality. The photos
are found with the image search of [Arquivo.pt](https://arquivo.pt/) and looked at one by one, because a
caption often belongs to another picture. Only the link, a short title, the author when known and the
place are kept. `place_from` says where the place was read: caption, text of the page or name of the file.
`doubtful` lists values that the stations nearby contradict: the page names them and leaves them out.
To add a storm, write `data/storms/<id>.json` and its line in `data/storms/index.json`.

## Warning episodes and reports

The page [`episodios.html`](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html) shows
what the archive can tell. All its files are derived and can be built again.

**Episodes** (`scripts/episodes.py`; columns in [`data/episodes/README.md`](data/episodes/README.md)).
An episode is the warning of one type in one area, followed from check to check while its
periods overlap or are at most 3 h apart.

- "First seen" is not "issued". Each event has the check that saw it and the one before,
  which did not, so a lead time is a range. Warnings present in the first check of the
  archive (2026-12-28 22:54 UTC) only have a minimum.
- A warning gone when its end also fell between the two checks counts as ended, not as withdrawn.
- Station values are the extremes at the stations of the area while the warning was in force,
  with the stations and hours present. They are not the extremes of the area.
- The waves of a sea state warning are modelled (ECMWF WAM, from Open-Meteo), at one point off
  the coast of each area. The browser reads them when the sheet is opened; nothing is stored.

**Monthly report** (`scripts/report.py`): hours under warning by area, type and level, changes,
station extremes and completeness of the archive. It is made once, when the last day is closed
(normally on the 2nd). A month that began before the archive is refused, so the first is January
2027. More hours of warning do not mean worse weather, and there is no ranking or trend. The links to this report and to
the comparison appear when each has its first result (`site/js/ready.js`).

**Event report** (`site/js/event.js`): a place and up to 31 days, chosen by the reader. The browser
reads the files of the archive and makes the report at that moment, so nothing runs on a server and
the address can be shared. It has the warnings, the rain, wind and temperature of each station, the
gusts of the aerodromes and the occurrences, and can be printed or downloaded as CSV. The archive has no gusts
before 28 December 2026, except for the days of some storms (`data/metar/past.json`): without them the report
says that the real wind may have been much stronger. It also says when an aerodrome stopped measuring. The place
can be a municipality: then it uses the stations up to 25 km from its seat, the aerodromes up to 50 km, and IPMA's
estimate for the municipality.

- Before 28 December 2026 only SNIRH stations have values, and only in mainland Portugal. The report
  says which sources did not exist yet, because no data does not mean that nothing happened.
- IPMA and SNIRH are in separate tables. A day of SNIRH rain ends at 09:00, so its columns go from
  the day after the first to the day after the last. The wind of SNIRH is a maximum, and that of
  IPMA is the highest hourly mean.
- A sum with days or hours missing is marked as a lower limit (≥). A record of the station is only
  marked when that variable has been measured for 10 years or more.

**Comparisons** (`scripts/compare.py`), for finished days:

- Rain warnings, and wind warnings in the Azores, against the criteria for 1 h and 6 h of rain and
  for mean wind. The result is "criterion reached at a station" or "not seen at the stations",
  which does not mean that it did not happen. "Not seen" needs 80 % of the station hours. The
  summary starts after 182 days, about one wet season, and is never given by district.
- ICON 1, 2 and 3 days ahead, from Open-Meteo's Previous Runs API: two requests for each finished
  day, tried again for 10 days. It verifies ICON, not IPMA. Results start after 30 days for temperature
  and mean wind. Rain is only described, after 182 days. The mean of the forecasts at the two ends
  of each hour is compared with IPMA's hourly mean, so hour 00 is left out.

## Limits

- Warnings are issued by district or island group. They record what was
  forecast, not what happened.
- A warning issued and withdrawn between two runs is not recorded.
- "Hourly" and "every 6 h" are targets. GitHub starts scheduled runs late and skips
  many, so each run starts the next one after a wait of 55 min. The wait is the timer
  of the `archive-wait` environment in the repository settings. An hourly schedule
  restarts the chain if it breaks.
  Stations recover after a gap of up to about 23 h; warnings do not recover.
- Wind at IPMA's stations is the hourly mean. The feed has no gusts: see the aerodromes above.
- Warning times are read as UTC, as on IPMA's warnings page. The
  observations are in UTC too, and each value is for the hour that ends at its time: the
  solar radiation of 2026-12-28 is centred half an hour after solar noon.
- The day of the daily summary is 00:00 to 23:00 UTC by time stamp, so its rain fell from
  23:00 of the day before to 23:00. In summer it also differs from the local day.
- Temperature is an hourly mean, so `tmin` and `tmax` are the lowest and highest
  hourly means, not the true extremes of the day.
- The observations are not documented as quality-controlled.

## Run locally

Python 3.11 or later. The scripts below need no packages. `build_history.py` needs xlrd and
`build_completed.py` numpy; the other `build_*.py`, run once by hand, name theirs in the header.

```sh
python scripts/archive.py warnings
python scripts/archive.py stations
python scripts/series.py update  # derived series
python scripts/series.py check   # error of the gap filling
python scripts/stats.py          # statistics
python scripts/episodes.py       # warning episodes; --rebuild after a change of the rules
python scripts/report.py 2027-01 # report of one month
python scripts/compare.py        # comparisons with the stations
python scripts/pressure.py pressure.gz
python scripts/radar_rain.py     # --force reads before the 6 h have passed
python scripts/keep.py fronts    # or criteria, or fire
python scripts/rain.py           # rain of 7 and 30 days
python scripts/metar.py          # reports of the aerodromes since the last run
python scripts/metar.py --past LPPT 2025-03-19T22:00 2025-03-20T06:00  # old reports, one request
python scripts/spain.py          # warnings of Spain
python scripts/burnt.py          # burnt areas
python scripts/occurrences.py    # occurrences opened and closed
python scripts/check.py          # parts of the archive that stopped; nothing when all is well
python scripts/check.py --content  # data that look wrong (on trial until 7 January 2027)
python -m unittest discover -s tests
node --test tests/*.test.mjs
python -m http.server -d site   # dashboard at http://localhost:8000
```

## Visual and writing rules

- Symbol: the bar is the warning criterion and the curve is the measurement that goes over it.
  `site/img/mark.svg` for dark backgrounds, `site/img/icon.svg` for the rest.
- The shape tells where a value comes from: solid line and full dot, measured; dashed line,
  model; hollow dot, estimated; coloured band, warned by IPMA. Yellow, orange and red are only
  for IPMA warnings.
- Logos in the footer name the origin of the data. Only the logo of IPMA is used. Copernicus is
  named in text, because its [terms](https://www.copernicus.eu/en/access-data/copyright-and-licences) limit its use beside other logos, and
  EUMETSAT too, because its logo needs written authorisation.
- Four fixed words in the page: avisado, medido, previsto, estimado.
- First what happens, then when, then the source. Missing data are named, never shown as calm weather.

## Sources and licence

Warnings, observations, criteria and fire risk: Instituto Português do Mar e da Atmosfera (IPMA),
<https://api.ipma.pt> and <https://www.ipma.pt>, under IPMA's terms of use. Residents: INE.
Notices to the population: ANEPC, SRPCBA (Azores) and SRPC, IP-RAM (Madeira): title, date and link. Radar: IPMA (images), and EUMETNET OPERA, CC BY 4.0;
`data/radar` holds values extracted from its composites. Fronts: Deutscher Wetterdienst, CC BY 4.0 (analyses, lines
extracted from the images), and NOAA Ocean Prediction Center, public domain (forecasts). Satellite: contains modified
EUMETSAT Meteosat data and Copernicus Sentinel data. Flood zones: Agência Portuguesa
do Ambiente. Warnings of Spain: © AEMET, via MeteoAlarm (CC BY 4.0); zones © AEMET, derived from BDLJE
CC BY, Instituto Geográfico Nacional. Burnt areas: EFFIS, Copernicus Emergency Management Service
(CC BY 4.0), reduced and simplified. River discharge: GloFAS, and dust: CAMS, both Copernicus,
through Open-Meteo. Open occurrences: Autoridade Nacional de Emergência e Proteção Civil (ANEPC),
no licence stated. Historical rain, temperature and wind: SNIRH, Agência
Portuguesa do Ambiente. Photos of storms: links to Arquivo.pt. Waves and tides: generated using E.U. Copernicus
Marine Service Information, through Open-Meteo. Administrative limits: CAOP 2025, Direção-Geral do Território.
Other countries: Natural Earth (public domain). Plate boundaries: Bird (2003),
doi:10.1029/2001GC000252, data by Hugo Ahlenius, Nordpil (ODC-BY 1.0). Forecast: Deutscher Wetterdienst
and [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0. Climate normals: IPMA. Aerodrome
reports: NOAA Aviation Weather Center, and [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/)
for old ones. Stations of Spain: EUMETNET, CC BY 4.0. Tide gauges: Flanders Marine Institute (VLIZ) and
Intergovernmental Oceanographic Commission (IOC), Sea level station monitoring facility,
<https://www.ioc-sealevelmonitoring.org>, doi:10.14284/482, for non-commercial use and without quality control. Open-Meteo's free service is
for non-commercial use. The MIT licence covers the
code only, not the data.
