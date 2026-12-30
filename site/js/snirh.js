// Stations of SNIRH on the main map: the last day of each one, from the file "recent.csv" of
// scripts/build_history.py in the branch "history". They are daily values received once a day,
// so each one is shown with its date. The functions above "loading" are pure and tested in tests/.
import { toStats } from "./networks.js";
import { esc, fmt, HOUR } from "./model.js";
import { get } from "./satellite.js";

export const HISTORY = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/history/";
export const FIELDS = { snirh_rain: "rain", snirh_wind: "wind_max", snirh_temp: "temp" };
const DAY = 24 * HOUR, FRESH = 3, MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const dayName = (d) => `${+d.slice(8)} ${MONTHS[d.slice(5, 7) - 1]}`;

export function parseRecent(text) {
  const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
  if (head.join() !== "id,name,lat,lon,from,to,rain,rain_day,wind_max,wind_max_day,temp,tmin,tmax,temp_day") throw new Error("Estações do SNIRH com formato diferente");
  const num = (v) => (v === "" ? null : +v);
  return new Map(lines.map(([id, name, lat, lon, from, to, rain, rainDay, wind, windDay, temp, tmin, tmax, tempDay]) => [id, { id, name, lat: +lat, lon: +lon, from, to,
    rain: num(rain), rain_day: rainDay, wind_max: wind === "" ? null : wind * 3.6, wind_max_day: windDay, temp: num(temp), tmin: num(tmin), tmax: num(tmax), temp_day: tempDay }]));
}

/** "full" for a value of the last days, "ring" for an older one, "none" without a value. */
export function lookOf(s, field, now) {
  const k = FIELDS[field];
  return s[k] === null ? "none" : now - Date.parse(s[`${k}_day`]) < (FRESH + 1) * DAY ? "full" : "ring";
}

const VALUE = {
  rain: (s) => `chuva: ${fmt(s.rain)} mm nas 24 h até às 09:00 de ${dayName(s.rain_day)}`,
  wind_max: (s) => `vento máximo: ${fmt(s.wind_max, 0)} km/h em ${dayName(s.wind_max_day)}`,
  temp: (s) => `temperatura média: ${fmt(s.temp)} °C${s.tmin === null || s.tmax === null ? "" : `, de ${fmt(s.tmin)} a ${fmt(s.tmax)} °C`}, em ${dayName(s.temp_day)}`,
};
export const tip = (s, field) => `<strong>${esc(s.name)}, SNIRH</strong><br>${s[FIELDS[field]] === null ? "sem valor nos últimos 30 dias" : VALUE[FIELDS[field]](s)}`;

/** Days of the recent values, newest first, with the number of stations: the dates differ. */
export function datesOf(list, field) {
  const count = new Map(), k = FIELDS[field];
  for (const s of list) if (s[k] !== null) count.set(s[`${k}_day`], (count.get(s[`${k}_day`]) ?? 0) + 1);
  return [...count].sort((a, b) => b[0].localeCompare(a[0]));
}

export function panel(s) {
  const has = Object.keys(VALUE).filter((k) => s[k] !== null);
  return `<header><h2>${esc(s.name)}</h2><button type="button" class="link" data-close>Voltar às estações</button></header>
    <p class="muted">Estação do SNIRH, com valores de ${s.from} a ${s.to}</p>
    ${has.length ? `<ul>${has.map((k) => `<li>${VALUE[k](s).replace(/^./, (c) => c.toUpperCase())}</li>`).join("")}</ul>` : "<p>Sem valores nos últimos 30 dias.</p>"}
    ${toStats(`episodios.html#historico=${s.id}`, `Médias, extremos e valores por dia, mês e ano, de ${s.from} a ${s.to}. Pode guardá-los em Excel ou CSV`)}
    <p class="muted">Dados recebidos uma vez por dia: não mostram a situação atual. Fonte: SNIRH, Agência Portuguesa do Ambiente.</p>`;
}

// -------------------------------------------------------------------- loading

export const loadRecent = async () => parseRecent(await (await get(`${HISTORY}recent.csv`, { cache: "no-cache" })).text());
