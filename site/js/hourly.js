// Hourly values of a model at the place of a station: ERA5 for past days, ICON for the last ones.
// They are estimates and are never joined to the measured values. Pure functions, tested in tests/.
import { fmt, HOUR } from "./model.js";
import { plus } from "./event.js";
import { periodName } from "./stats.js";

export const FIRST = "1940-01-02";
/** ERA5 is complete about 6 days later. Until then there is the model of the forecast, which keeps its past days. */
export const lastEra5 = (today) => plus(today, -6);
const KEYS = { rain: "precipitation", temp: "temperature_2m", wind: "wind_speed_10m", gust: "wind_gusts_10m" };
/** Address for the days and the one before, which has part of the rain of the first. */
export function estimateUrl(place, days, today) {
  const recent = days.at(-1) > lastEra5(today), from = plus(days[0], -1), to = days.at(-1);
  return `https://${recent ? "api.open-meteo.com/v1/forecast" : "archive-api.open-meteo.com/v1/archive"}?latitude=${place.lat.toFixed(4)}&longitude=${place.lon.toFixed(4)}&start_date=${from}&end_date=${to}&hourly=${Object.values(KEYS).join()}&models=${recent ? "icon_seamless" : "era5_seamless"}&timeformat=unixtime&timezone=GMT`;
}
/** [{t, rain, temp, wind, gust}], one for each hour. Rain and gust are of the hour that ends at t. */
export function parseEstimate(json) {
  const h = json?.hourly;
  if (!Array.isArray(h?.time)) throw new Error("Estimativas com formato diferente");
  return h.time.map((t, i) => ({ t: t * 1000, ...Object.fromEntries(Object.entries(KEYS).map(([k, name]) => [k, h[name]?.[i] ?? null])) }));
}
/** First and last hour of the value of a day: rain of SNIRH is that of the 24 h until 09:00. */
export function windowOf(m, net, day) {
  const t = Date.parse(day);
  return m === "rain" && net === "S" ? [t - 14 * HOUR, t + 9 * HOUR] : [t, t + 23 * HOUR];
}
/** The estimate for the same hours as a measured value, or null when an hour is missing. */
export function sameAs(hours, m, net, day) {
  const [a, b] = windowOf(m, net, day), key = { rain: "rain", wind_max: "wind", tmax: "temp", tmin: "temp" }[m], v = hours.filter((h) => h.t >= a && h.t <= b).map((h) => h[key]);
  if (v.length < 24 || v.includes(null)) return null;
  return m === "rain" ? v.reduce((x, y) => x + y, 0) : m === "tmin" ? Math.min(...v) : Math.max(...v);
}

// ------------------------------------------------------------------------ html

const PANELS = [["rain", "Chuva numa hora, mm"], ["temp", "Temperatura, °C"], ["gust", "Rajada, km/h"]];
const L = 40, R = 690, TOP = 24, TALL = 84, ROW = 122;
const two = (n) => String(n).padStart(2, "0"), short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
/** Hours drawn: those of the days on the page. */
export const drawn = (hours, days) => hours.filter((h) => h.t >= Date.parse(days[0]) && h.t < Date.parse(plus(days.at(-1), 1)));
export const xOf = (i, n) => L + ((R - L) * (i + 0.5)) / n;
/** Position in the list for a place across the drawing, from 0 to 1. */
export const hourAt = (part, n) => Math.min(n - 1, Math.max(0, Math.floor(((part * 700 - L) / (R - L)) * n)));
/** What the hour under the cursor has. */
export function readout(h, now = Infinity) {
  const d = new Date(h.t), f = (v, dec, unit) => (v === null ? "–" : `${fmt(v, dec)}\u00a0${unit}`);
  return `<strong>${short(d.toISOString().slice(0, 10))}, ${two(d.getUTCHours())}:00 UTC</strong>${h.t > now ? " (previsto)" : ""}: chuva ${f(h.rain, 1, "mm")}, temperatura ${f(h.temp, 1, "°C")}, rajada ${f(h.gust, 0, "km/h")}`;
}
function scale(values, zero) {
  const hi = Math.max(...values), lo = zero ? 0 : Math.min(...values), step = [0.5, 1, 2, 5, 10, 20, 40, 50].find((s) => Math.ceil(hi / s) - Math.floor(lo / s) <= 4) ?? 100, a = zero ? 0 : Math.floor(lo / step) * step;
  return { a, b: Math.max(Math.ceil(hi / step) * step, a + step), step };
}
export function hoursHtml(hours, days) {
  const n = hours.length, H = ROW * PANELS.length + 14, slot = (R - L) / n;
  const panels = PANELS.map(([key, title], p) => {
    const known = hours.map((h) => h[key]).filter((v) => v !== null), top = p * ROW + TOP;
    if (!known.length) return `<text class="name" x="${L}" y="${top - 9}">${title}: sem valores</text>`;
    const { a, b, step } = scale(known, key !== "temp"), y = (v) => top + TALL - (TALL * (v - a)) / (b - a);
    let grid = "", mark = "", broken = true;
    for (let v = a; v <= b + 1e-9; v += step) grid += `<path class="grid" d="M${L} ${y(v).toFixed(1)}H${R}"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmt(v, step < 1 ? 1 : 0)}</text>`;
    hours.forEach((h, i) => {
      const v = h[key], x = xOf(i, n);
      if (v === null) { broken = true; return; }
      if (key === "rain") { if (v > 0) mark += `M${(x - slot * 0.4).toFixed(1)} ${y(0).toFixed(1)}V${y(v).toFixed(1)}h${(slot * 0.8).toFixed(1)}V${y(0).toFixed(1)}Z`; } else mark += `${broken ? "M" : "L"}${x.toFixed(1)} ${y(v).toFixed(1)}`;
      broken = false;
    });
    return `<text class="name" x="${L}" y="${top - 9}">${title}</text>${grid}<path class="${key === "rain" ? "bars" : "line"}" d="${mark}"/>`;
  }).join("");
  const at = days.map((d, i) => `<path class="grid" d="M${(L + ((R - L) * i) / days.length).toFixed(1)} ${TOP}V${ROW * 3 - TOP + 10}"/><text x="${(L + ((R - L) * (i + 0.5)) / days.length).toFixed(1)}" y="${H - 6}" text-anchor="middle">${short(d)}</text>`).join("");
  const most = (key) => Math.max(...hours.map((h) => h[key] ?? -Infinity));
  return `<div class="scroll" tabindex="0" role="group" aria-label="Gráfico hora a hora"><svg class="hourline" viewBox="0 0 700 ${H}" role="img" aria-label="Valores estimados hora a hora, de ${short(days[0])} a ${short(days.at(-1))}. Hora com mais chuva: ${fmt(most("rain"), 1)} mm. Rajada mais forte: ${fmt(most("gust"), 0)} km/h."><g>${at}</g>${panels}<path class="cursor" id="hourcursor" d=""/></svg></div>`;
}
/** Measured and estimated value of the same hours. */
export function pairHtml(measured, estimated, [, unit, dec], day) {
  const card = (v, note) => `<div class="stat"><strong>${v === null ? "–" : `${fmt(v, dec)}\u00a0${unit}`}</strong><small>${note}</small></div>`;
  return `<div class="cards">${card(measured, `medido pela estação, ${periodName(day)}`)}${card(estimated, "estimado para as mesmas horas")}</div>`;
}
export const sourceText = (days, today) => (days.at(-1) > lastEra5(today) ? "Modelo ICON (DWD), por Open-Meteo. Dias com mais de 6 dias passam a vir da reanálise ERA5." : "Reanálise ERA5 e ERA5-Land (ECMWF, Copernicus), por Open-Meteo.");
