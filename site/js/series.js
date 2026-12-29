// Series of one station beyond the last 24 h: days, months and years.
// Three kinds of value, drawn in different shapes: measured (with the hours filled by
// scripts/series.py marked), reanalysis (a model, ERA5) and usual (1991-2020).
// Loaded only when a period is chosen. The functions above "loading" are pure and tested in tests/.
import { stored } from "./forecast.js";
import { esc, fmt, HOUR } from "./model.js";
import { get } from "./satellite.js";

const DAY = 24 * HOUR;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const PERIODS = { h24: "24 h", d7: "7 dias", d30: "30 dias", m12: "12 meses", years: "Anos" };
const VARIABLES = {
  temp: { mean: "Temperatura média", unit: "°C" },
  rain: { mean: "Precipitação", unit: "mm" },
  wind: { mean: "Vento médio", unit: "km/h" },
};

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const dayName = (date) => `${+date.slice(8, 10)} ${MONTHS[+date.slice(5, 7) - 1]}`;
const monthName = (key) => `${MONTHS[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;
const daysIn = (key) => new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 0)).getUTCDate();
const addMonths = (key, n) => iso(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1 + n, 1)).slice(0, 7);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** Rows of a file made by scripts/series.py. Blanks are null and wind becomes km/h. */
export function parseTable(text) {
  const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
  const names = new Set(["date", "period", "idEstacao"]);
  return lines.map((cells) => Object.fromEntries(head.map((k, i) => {
    if (names.has(k)) return [k, cells[i]];
    const v = cells[i] === "" || cells[i] === undefined ? null : +cells[i];
    return [k, v !== null && (k === "wind" || k === "wind_max") ? v * 3.6 : v];
  })));
}

/** Daily values of the reanalysis by date, from the answer of Open-Meteo. */
export function parseModel(json) {
  const d = json?.daily;
  if (!d?.time?.length || !d.temperature_2m_mean) throw new Error("Reanálise incompleta");
  return new Map(d.time.map((date, i) => [date, { temp: d.temperature_2m_mean[i] ?? null, rain: d.precipitation_sum?.[i] ?? null, wind: d.wind_speed_10m_mean?.[i] ?? null }]));
}

/** Value of a whole month of the reanalysis, or null if a day is missing. */
function modelMonth(model, key, variable) {
  const v = Array.from({ length: daysIn(key) }, (_, i) => model?.get(`${key}-${String(i + 1).padStart(2, "0")}`)?.[variable] ?? null);
  if (v.includes(null)) return null;
  return variable === "rain" ? v.reduce((a, b) => a + b, 0) : mean(v);
}

/** Monthly normals from 30 years of daily values: {temp: [12], rain: [12], wind: [12]}. */
export function normals(model) {
  const sums = Object.fromEntries(Object.keys(VARIABLES).map((k) => [k, Array.from({ length: 12 }, () => [0, 0])]));
  const months = new Set();
  for (const [date, day] of model) {
    months.add(date.slice(0, 7));
    for (const k in sums) if (day[k] !== null) { const s = sums[k][+date.slice(5, 7) - 1]; s[0] += day[k]; s[1]++; }
  }
  const years = months.size / 12;
  if (years < 30) throw new Error("Faltam anos para o valor habitual");
  return Object.fromEntries(Object.entries(sums).map(([k, list]) => [k, list.map(([sum, n]) => Math.round((k === "rain" ? sum / years : sum / n) * 10) / 10)]));
}

/** What was measured, from a row of a day, month or year with `hours` hours in all. */
function measuredOf(row, variable, hours) {
  if (!row || row[variable] === null) return null;
  if (variable === "rain") return { v: row.rain, atLeast: row.n_rain < hours, n: row.n_rain, hours };
  const filled = row[`filled_${variable}`] ?? 0;
  return { v: row[variable], filled, days: row[`days_${variable}`], ...(variable === "temp" ? { lo: row.tmin, hi: row.tmax } : {}) };
}

/** One position of the chart for each day, month or year.
 *  @param data {daily, open, periods, model}: rows of the archive, and the reanalysis by date
 *  @param usual [12] monthly values, or null */
export function slots(period, variable, data, usual, now) {
  if (period === "years") {
    return data.periods.filter((r) => r.period.length === 4).map((r) => {
      const hours = (Date.UTC(+r.period + 1, 0) - Date.UTC(+r.period, 0)) / HOUR;
      return { key: r.period, label: r.period, long: r.period, measured: measuredOf(r, variable, hours), model: null,
        usual: usual && (variable === "rain" ? usual.reduce((a, b) => a + b, 0) : mean(usual)) };
    });
  }
  if (period === "m12") {
    const rows = new Map(data.periods.map((r) => [r.period, r])), current = iso(now).slice(0, 7);
    return Array.from({ length: 12 }, (_, i) => {
      const key = addMonths(current, i - 12);
      return { key, label: MONTHS[+key.slice(5) - 1], long: monthName(key), measured: measuredOf(rows.get(key), variable, daysIn(key) * 24),
        model: modelMonth(data.model, key, variable), usual: usual?.[+key.slice(5) - 1] ?? null };
    });
  }
  const n = period === "d7" ? 7 : 30, today = Math.floor(now / DAY) * DAY;
  const rows = new Map([...data.open, ...data.daily].map((r) => [r.date, r])); // a closed day replaces the open one
  return Array.from({ length: n }, (_, i) => {
    const key = iso(today - (n - i) * DAY);
    return { key, label: dayName(key), long: dayName(key), measured: measuredOf(rows.get(key), variable, 24),
      model: data.model?.get(key)?.[variable] ?? null,
      usual: variable === "rain" ? null : usual?.[+key.slice(5, 7) - 1] ?? null }; // rain has no usual value for one day
  });
}

/** One value in words. */
export function measuredText(k, unit, period) {
  if (!k) return "sem valor medido";
  if (k.hours) return k.atLeast ? `pelo menos ${fmt(k.v)} ${unit} medidos (${k.n} de ${k.hours} h)` : `${fmt(k.v)} ${unit} medidos`;
  const range = k.lo !== undefined && k.lo !== null ? `, de ${fmt(k.lo)} a ${fmt(k.hi)}` : "";
  return `${fmt(k.v)} ${unit} medidos${range}${k.filled ? `, com ${k.filled} h estimadas` : ""}${period === "m12" ? ` (${k.days} dias)` : ""}`;
}
export const slotText = (s, unit, period) => `${s.long}: ${[measuredText(s.measured, unit, period), s.model === null ? "" : `modelo ${fmt(s.model)}`,
  s.usual === null ? "" : `habitual ${fmt(s.usual)}`].filter(Boolean).join("; ")}`;

/** Mean or sum of what was measured, next to the usual value of the same months. */
export function summary(list, variable, period, usual, source) {
  const { unit } = VARIABLES[variable], got = list.filter((s) => s.measured), one = { d7: "dia", d30: "dia", m12: "mês", years: "ano" }[period];
  const count = (n) => `${n} ${n === 1 ? one : one === "mês" ? "meses" : `${one}s`}`;
  let text = "Sem valores medidos neste período. O arquivo começou em 27 de dezembro de 2026.";
  if (got.length && variable === "rain") {
    const part = got.some((s) => s.measured.atLeast);
    text = `Medidos ${part ? "pelo menos " : ""}${fmt(got.reduce((a, s) => a + s.measured.v, 0))} mm em ${count(got.length)}${part ? ", com horas em falta" : ""}.`;
  } else if (got.length) text = `Média medida em ${count(got.length)}: ${fmt(mean(got.map((s) => s.measured.v)))} ${unit}.`;
  if (usual) {
    if (variable === "rain" && period[0] === "d") {
      const months = [...new Set(list.map((s) => +s.key.slice(5, 7) - 1))];
      text += ` Habitual no mês inteiro: ${months.map((i) => `${fmt(usual[i], 0)} mm em ${MONTHS[i]}`).join(", ")}${source}.`;
    } else {
      const of = (got.length ? got : list).map((s) => s.usual), many = period === "years" ? "por ano" : got.length ? "nas mesmas datas" : "neste período";
      text += variable === "rain" && period === "m12" ? ` Habitual ${many}: ${fmt(of.reduce((a, b) => a + b, 0), 0)} mm${source}.`
        : ` Habitual ${many}: ${fmt(mean(of), variable === "rain" ? 0 : 1)} ${unit}${source}.`;
    }
  }
  return text;
}

// Colours checked for colour blindness on the background of the panel; shapes also differ.
const BLUE = "#3E9FCF", PINK = "#D0569B", GREY = "#B4C4CC", BACK = "#182631";
const W = 380, H = 170, LEFT = 34, RIGHT = 8, TOP = 10, BASE = H - 22;
export const slotAt = (x, n) => Math.min(n - 1, Math.max(0, Math.floor(((x - LEFT) / (W - LEFT - RIGHT)) * n)));
export const slotX = (i, n) => LEFT + ((i + 0.5) * (W - LEFT - RIGHT)) / n;
export const CHART_W = W;

const mark = {
  measured: (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${BLUE}" stroke="${BACK}"/>`,
  filled: (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${BACK}" stroke="${BLUE}" stroke-width="2"/>`,
  model: (x, y, r) => `<rect x="${(x - r).toFixed(1)}" y="${(y - r).toFixed(1)}" width="${2 * r}" height="${2 * r}" fill="${BACK}" stroke="${PINK}" stroke-width="1.5"/>`,
};
const HATCH = `<pattern id="atleast" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.800" height="4" fill="${BLUE}"/></pattern>`;
const USUAL = `stroke="${GREY}" stroke-width="1.5" stroke-dasharray="6 4"`, MODEL = `fill="none" stroke="${PINK}" stroke-width="1.5" stroke-dasharray="2 3"`;

export function chart(list, variable, label) {
  const n = list.length, slot = (W - LEFT - RIGHT) / n, bars = variable === "rain", { unit } = VARIABLES[variable];
  const all = list.flatMap((s) => [s.measured?.v, s.measured?.lo, s.measured?.hi, s.model, s.usual]).filter((v) => v !== null && v !== undefined);
  if (!all.length) return "";
  let lo = variable === "temp" ? Math.min(...all) : 0, hi = Math.max(...all);
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s >= (hi - lo) / 4) ?? 1000;
  lo = Math.floor(lo / step) * step; hi = Math.max(Math.ceil(hi / step) * step, lo + step * 2);
  const x = (i) => +slotX(i, n).toFixed(1), y = (v) => +(BASE - ((v - lo) / (hi - lo)) * (BASE - TOP)).toFixed(1), r = n > 12 ? 2.5 : 4;
  let out = "";
  for (let v = lo; v <= hi + 1e-9; v += step) out += `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(v)}" y2="${y(v)}" stroke="#33444C"/><text x="${LEFT - 5}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const every = Math.ceil(n / (n > 12 ? 5 : 12));
  list.forEach((s, i) => { if ((n - 1 - i) % every === 0) out += `<text x="${Math.min(x(i), W - 18)}" y="${H - 5}" text-anchor="middle">${s.label}</text>`; });
  /** Joined line; a missing value breaks it. */
  const line = (value) => { let d = "", pen = false; list.forEach((s, i) => { const v = value(s); if (v === null || v === undefined) pen = false; else { d += `${pen ? "L" : "M"}${x(i)} ${y(v)}`; pen = true; } }); return d; };
  let usual = "";
  list.forEach((s, i) => { if (s.usual !== null) usual += `M${(x(i) - slot / 2).toFixed(1)} ${y(s.usual)}h${slot.toFixed(1)}`; });
  // Neighbours with the same value become one stroke, so that the dashes stay even
  usual = usual.replace(/M([\d.]+) ([\d.]+)h([\d.]+)(?:M[\d.]+ \2h[\d.]+)+/g, (all, a, b) => `M${a} ${b}h${(slot * all.split("M").slice(1).length).toFixed(1)}`);
  if (bars) {
    const both = list.some((s) => s.measured) && list.some((s) => s.model !== null), w = Math.min(20, (slot - 2) / (both ? 2 : 1) - 1);
    list.forEach((s, i) => {
      const at = (side) => (both ? x(i) + (side ? 1 : -w - 1) : x(i) - w / 2).toFixed(1);
      if (s.measured?.v > 0) out += `<rect x="${at(0)}" width="${w.toFixed(1)}" y="${y(s.measured.v)}" height="${(BASE - y(s.measured.v)).toFixed(1)}" rx="1.5" ${s.measured.atLeast ? `fill="url(#atleast)" stroke="${BLUE}"` : `fill="${BLUE}"`}/>`;
      if (s.model >= 0.05) out += `<rect x="${at(1)}" width="${w.toFixed(1)}" y="${y(s.model)}" height="${(BASE - y(s.model)).toFixed(1)}" rx="1.5" fill="none" stroke="${PINK}" stroke-width="1.5" stroke-dasharray="2 2"/>`;
    });
    if (usual) out += `<path d="${usual}" fill="none" ${USUAL}/>`;
  } else {
    if (usual) out += `<path d="${usual}" fill="none" ${USUAL}/>`;
    out += `<path d="${line((s) => s.model)}" ${MODEL}/>`;
    list.forEach((s, i) => { if (s.model !== null) out += mark.model(x(i), y(s.model), r - 0.5); });
    list.forEach((s, i) => { const k = s.measured; if (k && (k.lo ?? null) !== null) out += `<line x1="${x(i)}" x2="${x(i)}" y1="${y(k.lo)}" y2="${y(k.hi)}" stroke="${BLUE}" stroke-width="${n > 12 ? 2 : 4}" stroke-opacity=".4" stroke-linecap="round"/>`; });
    out += `<path d="${line((s) => s.measured?.v)}" fill="none" stroke="${BLUE}" stroke-width="2" stroke-linejoin="round"/>`;
    list.forEach((s, i) => { if (s.measured) out += mark[s.measured.filled ? "filled" : "measured"](x(i), y(s.measured.v), r); });
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}, ${unit}. Os valores estão na tabela."><defs>${HATCH}</defs>${out}<line class="hair" y1="${TOP}" y2="${BASE}" stroke="#fff" visibility="hidden"/></svg>`;
}

/** Only what is in the chart. */
export function legend(list, variable, usualName, period) {
  const key = (body, text) => `<li><svg viewBox="0 0 24 12" aria-hidden="true">${body}</svg>${text}</li>`, out = [], got = list.map((s) => s.measured).filter(Boolean);
  if (variable === "rain") {
    if (got.some((k) => !k.atLeast)) out.push(key(`<rect x="7" y="1" width="10" height="11" fill="${BLUE}"/>`, "Medida, todas as horas"));
    if (got.some((k) => k.atLeast)) out.push(key(`<rect x="7" y="1" width="10" height="11" fill="url(#atleast)" stroke="${BLUE}"/>`, "Medida, faltam horas"));
    if (list.some((s) => s.model !== null)) out.push(key(`<rect x="7" y="1" width="10" height="11" fill="none" stroke="${PINK}" stroke-width="1.5" stroke-dasharray="2 2"/>`, "Reanálise (modelo)"));
  } else {
    const line = `<path d="M0 6h24" stroke="${BLUE}" stroke-width="2"/>`;
    if (got.some((k) => !k.filled)) out.push(key(line + mark.measured(12, 6, 4), "Medida"));
    if (got.some((k) => k.filled)) out.push(key(line + mark.filled(12, 6, 4), "Medida, com horas estimadas"));
    if (variable === "temp" && got.length) out.push(key(`<path d="M12 1v10" stroke="${BLUE}" stroke-width="4" stroke-opacity=".4" stroke-linecap="round"/>`, period[0] === "d" ? "Mínima a máxima horária" : "Média das mínimas e das máximas"));
    if (list.some((s) => s.model !== null)) out.push(key(`<path d="M0 6h24" ${MODEL}/>${mark.model(12, 6, 3.5)}`, "Reanálise (modelo)"));
  }
  if (list.some((s) => s.usual !== null)) out.push(key(`<path d="M0 6h24" ${USUAL}/>`, usualName));
  return `<ul class="keys">${out.join("")}</ul>`;
}

export function table(list, variable, period) {
  const { unit } = VARIABLES[variable], has = (k) => list.some((s) => s[k] !== null), cell = (v) => `<td>${fmt(v)}</td>`;
  const said = ({ measured: k }) => !k ? "–" : `${k.atLeast ? "≥ " : ""}${fmt(k.v)}${k.atLeast ? ` (${k.n} de ${k.hours} h)` : ""}${(k.lo ?? null) !== null ? ` (${fmt(k.lo)} a ${fmt(k.hi)})` : ""}${k.filled ? `, ${k.filled} h estimadas` : ""}`;
  return `<table><thead><tr><th scope="col">${{ m12: "Mês", years: "Ano" }[period] ?? "Dia"}</th><th scope="col">Medido, ${unit}</th>${has("model") ? '<th scope="col">Modelo</th>' : ""}${has("usual") ? '<th scope="col">Habitual</th>' : ""}</tr></thead>
    <tbody>${[...list].reverse().map((s) => `<tr><th scope="row">${s.long}</th><td>${said(s)}</td>${has("model") ? cell(s.model) : ""}${has("usual") ? cell(s.usual) : ""}</tr>`).join("")}</tbody></table>`;
}

/** Closest station to a point: {station, km}. */
export function nearest([lat, lon], stations) {
  let best = null;
  for (const s of stations) {
    const km = 111.2 * Math.hypot(s.lat - lat, (s.lon - lon) * Math.cos((lat * Math.PI) / 180));
    if (!best || km < best.km) best = { station: s, km };
  }
  return best;
}

// -------------------------------------------------------------------- loading

const API = "https://archive-api.open-meteo.com/v1/archive";
const KEEP = 10 * 60e3;
const config = { archive: "", redraw() {} };
const loaded = new Map(); // station: {t, data} or {t, loading}
const usualModel = new Map(); // station: normals of the reanalysis, "loading" or "error"
let official = null; // normals of IPMA
let period = "h24", open = false;

const modelQuery = (s, from, to) => `${API}?${new URLSearchParams({ latitude: s.lat, longitude: s.lon, start_date: from, end_date: to,
  daily: "temperature_2m_mean,precipitation_sum,wind_speed_10m_mean", timezone: "GMT", models: "era5_seamless" })}`;

/** A file that does not exist yet is an empty table; any other failure is an error. */
async function rows(path) {
  try { return parseTable(await (await get(`${config.archive}series/${path}`)).text()); }
  catch (e) { if (e.status === 404) return []; throw e; }
}
/** The panel is built again, so the keyboard focus is put back. */
function redraw() {
  const f = document.activeElement, on = f?.dataset.period ? `[data-period=${period}]` : f && "usual" in f.dataset ? "[data-usual],[data-period][aria-pressed=true]" : f?.matches("#series summary") ? "#series summary" : "";
  config.redraw();
  if (on) document.querySelector(on)?.focus({ preventScroll: true });
}
let openDays = { t: 0, rows: [] };
async function loadOpen() {
  if (Date.now() - openDays.t > KEEP) openDays = { t: Date.now(), rows: await rows("open.csv") };
  return openDays.rows;
}

async function load(s) {
  const now = Date.now(), entry = { t: now, loading: true };
  loaded.set(s.id, entry);
  const years = [...new Set([iso(now - 31 * DAY).slice(0, 4), iso(now).slice(0, 4)])];
  const from = `${addMonths(iso(now).slice(0, 7), -12)}-01`;
  const [daily, openRows, periods, model, usual] = await Promise.allSettled([
    Promise.all(years.map((y) => rows(`daily/${y}/${s.id}.csv`))).then((x) => x.flat()), loadOpen(), rows(`periods/${s.id}.csv`),
    stored(`era5-${s.id}-${iso(now)}`, modelQuery(s, from, iso(now - DAY))).then(parseModel),
    official ?? get("data/normals.json").then((r) => r.json())]);
  for (const x of [daily, openRows, periods, model, usual]) if (x.status === "rejected") console.error(x.reason);
  if (usual.value) official = usual.value;
  entry.loading = false;
  entry.archiveError = [daily, openRows, periods].some((x) => x.status === "rejected");
  entry.modelError = model.status === "rejected";
  if (entry.archiveError || entry.modelError) entry.t = now - KEEP + 60e3; // tried again after 1 min
  entry.data = { daily: daily.value ?? [], open: (openRows.value ?? []).filter((r) => r.idEstacao === s.id), periods: periods.value ?? [], model: model.value ?? null };
  redraw();
}

/** 30 years of the reanalysis: 60 kB and about 235 of the 5000 calls per hour of Open-Meteo,
 *  so only on request, and the 36 values that matter are kept in the browser. */
async function loadUsual(s) {
  usualModel.set(s.id, "loading");
  redraw();
  try {
    const found = normals(parseModel(await (await get(modelQuery(s, "1991-01-01", "2020-12-31"))).json()));
    usualModel.set(s.id, found);
    try { localStorage.setItem(`usual-${s.id}`, JSON.stringify(found)); } catch { /* kept for this visit only */ }
  } catch (e) { console.error(e); usualModel.set(s.id, "error"); }
  redraw();
}
function savedUsual(id) {
  if (!usualModel.has(id)) try { const v = JSON.parse(localStorage.getItem(`usual-${id}`)); if (v?.temp?.length === 12) usualModel.set(id, v); } catch { /* nothing saved */ }
  return usualModel.get(id);
}

// ----------------------------------------------------------------------- page

let shownStation = null;
export function setup(options) {
  Object.assign(config, options);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-period],[data-usual]");
    if (!b) return;
    if (b.dataset.period) { period = b.dataset.period; redraw(); }
    else if (shownStation) loadUsual(shownStation);
  });
}
/** True when a series replaces the chart of the last 24 h. */
export const active = () => period !== "h24";

export function tabs(id) {
  const years = loaded.get(id)?.data?.periods.some((r) => r.period.length === 4);
  if (period === "years" && !years) period = "m12";
  return `<div class="tabs" role="group" aria-label="Período do gráfico">${Object.entries(PERIODS).filter(([k]) => k !== "years" || years)
    .map(([k, name]) => `<button type="button" data-period="${k}" aria-pressed="${k === period}">${name}</button>`).join("")}</div>`;
}

let drawn = []; // slots in the chart, for the pointer
export function html(s, variable) {
  shownStation = s;
  const now = Date.now(), entry = loaded.get(s.id);
  if (!entry || (!entry.loading && now - entry.t > KEEP)) load(s);
  const data = entry?.data;
  if (!data) return '<p class="muted">A ler a série…</p>';
  const { mean: name, unit } = VARIABLES[variable], ipma = official?.stations[s.id]?.[variable], model = savedUsual(s.id);
  const usual = ipma ?? (typeof model === "object" ? model[variable] : null);
  drawn = slots(period, variable, data, usual, now);
  const label = `${name} ${variable === "rain" ? { m12: "por mês", years: "por ano" }[period] ?? "por dia" : { m12: "de cada mês", years: "de cada ano" }[period] ?? "de cada dia"}`;
  const text = summary(drawn, variable, period, usual, ipma ? " (normal do IPMA)" : " (modelo)"), last = [...(data.model ?? [])].filter(([, v]) => v.temp !== null).at(-1)?.[0];
  const picture = chart(drawn, variable, label);
  const ask = usual || period === "years" ? "" : model === "loading" ? '<p class="muted" role="status">A calcular o valor habitual…</p>'
    : `<p>${model === "error" ? "Não foi possível calcular. " : ""}<button type="button" class="link" data-usual>Comparar com 1991-2020, pelo modelo</button></p>`;
  return `<div id="series"><p class="caption"><strong>${label}</strong>, ${unit}</p>
    ${picture || '<p class="muted">Sem valores para este período.</p>'}
    ${picture ? `<p class="readout muted" data-text="${esc(text)}">${text}</p>${legend(drawn, variable, ipma ? "Habitual 1991-2020 (normal do IPMA)" : "Habitual 1991-2020 (modelo)", period)}` : ""}
    ${ask}
    ${entry.archiveError ? '<p class="muted">Não foi possível ler o arquivo das estações.</p>' : ""}${entry.modelError ? '<p class="muted">Não foi possível ler a reanálise.</p>' : ""}
    ${picture ? `<details${open ? " open" : ""}><summary>Ver em tabela</summary>${table(drawn, variable, period)}</details>` : ""}
    <p class="muted">${last ? `A reanálise ERA5 é um modelo para uma zona de 10 a 25 km, não uma medição, e vai até ${dayName(last)}. ` : ""}${usual && !ipma ? "Compare o valor habitual do modelo com a reanálise, não com a estação. " : ""}${ipma && variable === "temp" ? "A normal é o meio entre a mínima e a máxima, em geral um pouco acima da média das 24 h. " : ""}Dias em hora UTC. ${last ? '<a href="https://open-meteo.com/" lang="en">Weather data by Open-Meteo.com</a>, com dados ERA5 do Copernicus. ' : ""}${ipma ? `<a href="${esc(official.source)}">Normais do IPMA</a>. ` : ""}<a href="https://github.com/PedroMMGoncalves/pt-meteo-watch#time-series">Como se tapam as falhas</a></p></div>`;
}

/** Pointer over the chart, and the table that stays open when the panel is drawn again. */
export function wire(el, variable) {
  const svg = el.querySelector("#series > svg"), details = el.querySelector("#series details");
  if (details) details.ontoggle = () => { open = details.open; };
  if (!svg) return;
  const out = el.querySelector(".readout"), hair = svg.querySelector(".hair"), list = drawn, p = period;
  svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect(), i = slotAt(((e.clientX - box.left) / box.width) * W, list.length);
    for (const k of ["x1", "x2"]) hair.setAttribute(k, slotX(i, list.length));
    hair.setAttribute("visibility", "visible");
    out.textContent = slotText(list[i], VARIABLES[variable].unit, p);
  };
  svg.onpointerleave = () => { hair.setAttribute("visibility", "hidden"); out.textContent = out.dataset.text; };
}
