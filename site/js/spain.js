// Stations of Spain near the border, from EUMETNET (E-SOH). They are only drawn on the map:
// they never enter the extremes, the criteria or the archive, which are of IPMA's stations.
// The functions above "loading" are pure and tested in tests/.
import { HOUR } from "./model.js";
import { get } from "./satellite.js";

const API = "https://api.meteogate.eu/eu-eumetnet-surface-observations/collections/observations/area";
/** West, south, east and north: up to about 100 km from the border. */
export const BOX = [-9.6, 36.9, -6, 42.8];
/** The source writes the names in capitals and cuts them. */
const NAMES = { "08039": "Padrón", "08044": "Pontevedra", "08045": "Vigo", "08047": "O Carballiño", "08048": "Ourense", "08050": "Xinzo de Limia",
  "08051": "A Pobra de Trives", "08053": "Ponferrada", "08123": "Lagunas de Somoza", "08125": "Villardeciervos", "08129": "Vitigudino",
  "08195": "Saelices el Chico", "08251": "Coria", "08260": "Valencia de Alcántara", "08261": "Cáceres", "08330": "Badajoz", "08331": "Mérida",
  "08336": "Llerena", "08337": "Jerez de los Caballeros", "08380": "Alájar", "08381": "Ayamonte", "08383": "Huelva", "08384": "El Arenosillo" };
/** Temperature at 1.5 m, rain in the hour before, and the mean wind of 10 min, in m/s. */
const PARAMETERS = { "air_temperature:1.5:point:PT0S": "temp", "precipitation_amount:1.5:sum:PT1H": "rain", "wind_speed:10.0:point:PT10M": "wind" };
export const FIELDS = Object.values(PARAMETERS);

/** Stations with their hours, oldest first. The answer has a separate part for each set of
 *  variables with the same times, so the parts of a station are joined. */
export function parseSpain(json) {
  if (!Array.isArray(json?.coverages)) throw new Error("Estações de Espanha com formato diferente");
  const out = new Map();
  for (const c of json.coverages) {
    const { x, y, t } = c.domain.axes, id = c["metocean:wigosId"].split("-").at(-1);
    if (!out.has(id)) out.set(id, { id, name: NAMES[id] ?? `Estação ${id}`, lon: x.values[0], lat: y.values[0], hours: new Map() });
    const { hours } = out.get(id);
    t.values.forEach((time, i) => {
      const at = Date.parse(time), row = hours.get(at) ?? { t: at, temp: null, rain: null, wind: null };
      for (const [name, field] of Object.entries(PARAMETERS)) {
        const v = c.ranges[name]?.values[i];
        if (typeof v === "number") row[field] = field === "wind" ? v * 3.6 : v;
      }
      hours.set(at, row);
    });
  }
  return [...out.values()].map((s) => ({ ...s, hours: [...s.hours.values()].sort((a, b) => a.t - b.t) }));
}

/** Newest value of a field until t, at most `age` old, or null. */
export const valueAt = (station, field, t, age) => station.hours.findLast((r) => r.t <= t && t - r.t < age && r[field] !== null) ?? null;

// -------------------------------------------------------------------- loading

/** One request of about 100 kB for the last 7 h. */
export async function loadSpain(now = Date.now()) {
  const [w, s, e, n] = BOX, from = new Date(Math.floor(now / HOUR) * HOUR - 7 * HOUR).toISOString().slice(0, 16);
  return parseSpain(await (await get(`${API}?${new URLSearchParams({ coords: `POLYGON((${w} ${s},${e} ${s},${e} ${n},${w} ${n},${w} ${s}))`,
    "parameter-name": Object.keys(PARAMETERS).join(), datetime: `${from}Z/..` })}`)).json());
}
