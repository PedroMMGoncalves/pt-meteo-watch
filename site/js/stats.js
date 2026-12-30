// Statistics by day, month and year, and the state of the stations, from the files of
// scripts/stats.py. The functions above "loading" are pure and tested in tests/.
import { AREAS, areaName, colorOf, esc, fmt, fmtColumn, HOUR, local, regionOf, SCALES } from "./model.js";
import { parseCsv } from "./episodes.js";
import { get } from "./satellite.js";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const REGIONS = { c: "Continente", a: "Açores", m: "Madeira" };
const TEXT = new Set(["idEstacao", "name", "area", "period", "time", "variable", "test", "action", "tmin_day", "tmax_day", "rain_max_day", "wind_max_day",
  "tmin_station", "tmax_station", "rain_station", "wind_station"]);
/** Rows with numbers, null where blank, and wind in km/h. */
export const parseRows = (text) => parseCsv(text).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) =>
  [k, TEXT.has(k) ? v : v === "" ? null : k === "wind" || k === "wind_max" ? +v * 3.6 : +v])));

export const kindOf = (period) => ({ 4: "year", 7: "month", 10: "day" })[period.length];
export function periodName(p) {
  const [y, mo, d] = p.split("-");
  return d ? `${+d} de ${MONTHS[mo - 1]} de ${y}` : mo ? `${MONTHS[mo - 1]} de ${y}` : `ano de ${y}`;
}
export const placeName = (area) => REGIONS[area] ?? areaName(area);

/** What can be shown on the map and in the table: name, unit and colours. */
export const COLUMNS = {
  temp: ["Temperatura média", "°C"], tmin: ["Mínima", "°C"], tmax: ["Máxima", "°C"],
  rain: ["Chuva", "mm"], wind: ["Vento médio", "km/h"], wind_max: ["Vento, hora mais forte", "km/h"],
};
const YEAR_RAIN = { ...SCALES.rain30, from: [10, 200, 500, 800, 1200, 2000] };
export const scaleOf = (column, kind) => (column === "rain" ? { day: SCALES.rain24, month: SCALES.rain30, year: YEAR_RAIN }[kind] : column.startsWith("wind") ? SCALES.wind : SCALES.temp);

/** Hours that a finished period should have, or that have passed when it is still open. */
export function hoursOf(period, days) {
  return days.filter((d) => d.startsWith(period)).length * 24;
}
/** Days of a period in the calendar. */
export function daysIn(period) {
  const [y, mo, d] = period.split("-").map(Number);
  return d ? 1 : mo ? new Date(Date.UTC(y, mo, 0)).getUTCDate() : (Date.UTC(y + 1, 0) - Date.UTC(y, 0)) / (24 * HOUR);
}
/** A sum of rain is a total only without missing hours. */
export const isWhole = (row, hours) => row.rain_hours >= hours;

/** Difference of a month from IPMA's usual value for 1991-2020, as IPMA calculates its mean:
 *  the middle of the mean minimum and the mean maximum. Null without a normal or enough days. */
export function anomaly(row, period, normals) {
  const n = normals?.stations[row.idEstacao];
  if (!n || kindOf(period) !== "month" || row.tmin_mean === null || row.tmax_mean === null) return null;
  return (row.tmin_mean + row.tmax_mean) / 2 - n.temp[+period.slice(5) - 1];
}

/** Stations of a place, sorted by a column; those without a value go last. */
export function ranked(rows, stations, area, column, up) {
  const inside = (id) => { const a = stations.get(id)?.area; return a && (a === area || (area in REGIONS && regionOf(a) === area)); };
  return rows.filter((r) => inside(r.idEstacao)).sort((a, b) => (a[column] === null) - (b[column] === null) || (up ? 1 : -1) * (a[column] - b[column]));
}

/** Steps of a chart, in the shape that series.js draws. */
export function steps(rows, period, days) {
  const list = kindOf(period) === "month" ? days.filter((d) => d.startsWith(period)) : [...new Set(rows.map((r) => r.period))].filter((p) => p.length === 7).sort();
  return list.map((p) => {
    const r = rows.find((x) => x.period === p), v = (k) => r?.[k] ?? null;
    return { key: p, long: periodName(p), label: p.length === 10 ? String(+p.slice(8)) : MONTHS[p.slice(5) - 1].slice(0, 3), temp: v("temp"), tmin: v("tmin"), tmax: v("tmax"), rain: v("rain"), wind: v("wind") };
  });
}
export const slots = (list, column) => list.map((s) => ({ ...s, measured: s[column] === null ? null : { v: s[column], ...(column === "temp" ? { lo: s.tmin, hi: s.tmax } : {}), hours: column === "rain" ? 1 : undefined, n: 1 }, usual: null }));

// ------------------------------------------------------------- state of stations

/** Rows of stations.csv: {id, name, area, lat, lon, last (ms or null), temp, rain, wind, pressure}. */
export function parseStations(text) {
  const at = (v) => (v ? Date.parse(`${v}Z`) : null);
  return parseCsv(text).filter((r) => r.listed === "1").map((r) => ({ id: r.idEstacao, name: r.name, area: r.area, lat: +r.lat, lon: +r.lon,
    last: at(r.any), temp: at(r.temp), rain: at(r.rain), wind: at(r.wind), pressure: at(r.pressure) }));
}
const newest = (list, k = "last") => Math.max(...list.map((s) => s[k] ?? 0));
/** Stations without any data for more than 24 h before the newest hour of the archive. */
export const silent = (list) => list.filter((s) => s.last === null || newest(list) - s.last > 24 * HOUR);
/** Stations that report, but without one of the variables for more than 24 h. */
export const partial = (list, key) => { const gone = new Set(silent(list)); return list.filter((s) => !gone.has(s) && (s[key] === null || newest(list) - s[key] > 24 * HOUR)); };
export const since = (last) => (last === null ? "sem dados desde o início do arquivo, 27 de dezembro de 2026" : `sem dados desde ${+local(last).date.slice(8)} de ${MONTHS[local(last).date.slice(5, 7) - 1]}, ${local(last).time}`);

export const TESTS = {
  range: "Valor impossível em Portugal", spike: "Variação brusca numa hora", stuck: "Mesmo valor 12 h ou mais, com as vizinhas a variar", spatial: "Muito diferente das vizinhas",
  calm: "Vento zero todo o dia, com vento nas vizinhas", dry: "Sem chuva todo o dia, com 10 mm ou mais nas vizinhas", alone: "20 mm ou mais numa hora, sem chuva nas vizinhas",
};
export const FIELD = { temp: ["Temperatura", "°C"], rain: ["Chuva", "mm"], wind: ["Vento médio", "km/h"] };
/** Hours in a row of the same station and test become one line, newest first. */
export function joinFlags(rows) {
  const out = [];
  for (const r of [...rows].sort((a, b) => a.idEstacao.localeCompare(b.idEstacao) || a.variable.localeCompare(b.variable) || a.test.localeCompare(b.test) || a.time.localeCompare(b.time))) {
    const t = Date.parse(`${r.time}Z`), last = out.at(-1), k = r.variable === "wind" ? 3.6 : 1, v = r.value * k;
    if (last && last.id === r.idEstacao && last.variable === r.variable && last.test === r.test && last.action === r.action && t - last.to <= HOUR) { last.to = t; last.lo = Math.min(last.lo, v); last.hi = Math.max(last.hi, v); }
    else out.push({ id: r.idEstacao, variable: r.variable, test: r.test, action: r.action, from: t, to: t, lo: v, hi: v });
  }
  return out.sort((a, b) => b.to - a.to);
}

// ------------------------------------------------------------------------ html

const mm = (row, hours) => (row.rain === null ? "–" : `${isWhole(row, hours) ? "" : "≥ "}${fmtColumn(row.rain)}`);
const signed = (v) => (v === null ? "–" : `${v > 0 ? "+" : ""}${fmtColumn(v)}`);
const card = (title, value, unit, note) => `<div class="stat"><span>${title}</span><strong>${value === null ? "–" : `${fmt(value)}\u00a0${unit}`}</strong><small>${note}</small></div>`;

export function cards(row, stations, wholeNote) {
  const name = (id) => esc(stations.get(id)?.name ?? ""), n = (k, what = "estações") => (k ? `média de ${k} ${k === 1 ? what.replace(/ões$/, "ão").replace(/s$/, "") : what}` : wholeNote);
  return `<div class="cards">${card("Temperatura média", row.temp, "°C", n(row.n_temp))}${card("Mais baixa", row.tmin, "°C", name(row.tmin_station))}${card("Mais alta", row.tmax, "°C", name(row.tmax_station))}
    ${card("Chuva, média", row.rain, "mm", n(row.n_rain))}${card("Chuva máxima numa estação", row.rain_max, "mm", row.rain_max > 0 ? name(row.rain_station) : row.rain_max === 0 ? "sem chuva medida" : "")}
    ${card("Vento médio", row.wind, "km/h", n(row.n_wind))}${card("Vento, hora mais forte", row.wind_max, "km/h", name(row.wind_station))}</div>`;
}

export function table(rows, { period, column, up, hours, normals }) {
  const month = rows.some((r) => anomaly(r, period, normals) !== null), keys = Object.keys(COLUMNS);
  const head = (k) => `<th class="n" aria-sort="${k === column ? (up ? "ascending" : "descending") : "none"}"><button type="button" data-sort="${k}">${COLUMNS[k][0]}<small>${COLUMNS[k][1]}</small></button></th>`;
  return `<div class="scroll tall" tabindex="0" role="group" aria-label="Tabela das estações"><table class="stats"><thead><tr><th>Estação</th>${keys.map(head).join("")}${month ? '<th class="n">Diferença do habitual<small>°C</small></th>' : ""}</tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${esc(r.name)}<small>${esc(areaName(r.area))}</small></td>${keys.map((k) => `<td class="n">${k === "rain" ? mm(r, hours) : fmtColumn(r[k])}</td>`).join("")}${month ? `<td class="n">${signed(anomaly(r, period, normals))}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

const BOX = { c: [-9.6, 36.9, -6.1, 42.2], m: [-17.35, 32.35, -16.2, 33.15], a: [-31.4, 36.85, -24.9, 39.8] };
/** Map of the stations over the limits of the areas. */
export function map(rows, area, column, kind, features) {
  const region = area in REGIONS ? area : regionOf(area), scale = scaleOf(column, kind);
  let [w, s, e, n] = BOX[region];
  const mine = features.filter((f) => regionOf(f.properties.code) === region), rings = (f) => (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates]).map((p) => p[0]);
  if (!(area in REGIONS)) {
    const all = mine.filter((f) => f.properties.code === area).flatMap(rings).flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), pad = 0.08;
    [w, s, e, n] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  }
  const k = Math.cos((((s + n) / 2) * Math.PI) / 180), W = 400, H = Math.round((W * (n - s)) / ((e - w) * k)), x = (lon) => (((lon - w) / (e - w)) * W).toFixed(1), y = (lat) => (((n - lat) / (n - s)) * H).toFixed(1);
  const outline = mine.map((f) => `<path class="${f.properties.code === area ? "mine" : ""}" d="${rings(f).map((r) => `M${r.filter((_, i) => i % 2 === 0 || r.length < 40).map(([a, b]) => `${x(a)} ${y(b)}`).join("L")}Z`).join("")}"/>`).join("");
  const dots = rows.map((r) => `<circle cx="${x(r.lon)}" cy="${y(r.lat)}" r="${r[column] === null ? 3 : 6}" fill="${colorOf(scale, r[column]) ?? "none"}" class="${r[column] === null ? "none" : ""}"><title>${esc(r.name)}: ${r[column] === null ? "sem valor" : `${fmt(r[column])} ${COLUMNS[column][1]}`}</title></circle>`).join("");
  const ramp = `<div class="ramp" aria-hidden="true">${scale.colors.map((c, i) => `<span><i style="background:${c}"></i>${i ? fmt(scale.from[i - 1]) : `&lt;${fmt(scale.from[0])}`}</span>`).join("")}</div>`;
  return `<svg class="stationmap ${H > W ? "upright" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa das estações: ${COLUMNS[column][0].toLowerCase()}. Os valores estão na tabela.">${outline}${dots}</svg>${ramp}`;
}

export const areaOptions = (chosen) => `<optgroup label="Regiões">${Object.entries(REGIONS).map(([k, n]) => `<option value="${k}"${k === chosen ? " selected" : ""}>${n}</option>`).join("")}</optgroup>
  <optgroup label="Distritos e ilhas">${Object.entries(AREAS).map(([k, n]) => `<option value="${k}"${k === chosen ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>`;

// -------------------------------------------------------------------- loading

export const loadStations = async (archive) => parseStations(await (await get(`${archive}stats/stations.csv`, { cache: "no-cache" })).text());
