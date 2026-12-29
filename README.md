# Historical series of SNIRH and IPMA

Made by the workflow `history.yml`, once a day when new values of SNIRH arrive. The page
[Histórico](https://pedrommgoncalves.github.io/pt-meteo-watch/episodios.html#historico) shows these files.

| Path | Content |
|---|---|
| `stations.csv` | Series, position, period, days with values, extremes |
| `days/<id>.csv` | Days: rain (mm), temperature (°C), wind (m/s), humidity (%), radiation (MJ/m²), evaporation (mm) |
| `months/<id>.csv` | Months and years, with the number of days measured |
| `counts/<id>.csv` | Days of each year above or below fixed limits |
| `years/<area>/<year>.csv` | SNIRH: a row for each station and variable, with a value for each day of the year (`-`: no value) |
| `completed/<id>.csv` | Months with gaps estimated from other stations: 0 measured, 1 estimated |
| `completed/methods.csv` | Formula and error of each completed series |
| `drought/<id>.csv` | Standardized precipitation index (SPI) |
| `quality.csv` | Values left out, with the test |
| `snirh.json` | Last day of each SNIRH series, for the next download |

Sources: [SNIRH](https://snirh.apambiente.pt), Agência Portuguesa do Ambiente (ids `snirh-`), and
[IPMA](https://www.ipma.pt), Instituto Português do Mar e da Atmosfera (ids `ipma-`). The values were
checked and summarised by this project, which is independent of both. The long
monthly series of IPMA are closed files. The methods are in the
[main README](https://github.com/PedroMMGoncalves/pt-meteo-watch#historical-series), and the scripts are
`scripts/build_history.py` and `scripts/build_completed.py`.
