// Series of one station beyond the last 24 h: days, months and years.
// Only values of the station itself: measured (with the hours interpolated by scripts/series.py
// marked) and, where IPMA has published it, its normal for 1991-2020.
// Loaded only when a period is chosen. The functions above "loading" are pure and tested in tests/.
import { esc, fmt, HOUR } from "./model.js";
import { get } from "./satellite.js";

const DAY = 24 * HOUR;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const PERIODS = { h24: "24 h", d7: "7 dias", d30: "30 dias", m12: "12 meses", years: "Anos" };
const VARIABLES = {
  humidity: { mean: "Humidade", unit: "%" }, radiation: { mean: "Radiação", unit: "MJ/m²" }, evaporation: { mean: "Evaporação", unit: "mm" }, et0: { mean: "Evapotranspiração", unit: "mm" },
  temp: { mean: "Temperatura média", unit: "°C" },
  rain: { mean: "Precipitação", unit: "mm" },
  wind: { mean: "Vento médio", unit: "km/h" },
  wind_max: { mean: "Vento máximo", unit: "km/h" },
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

/** What was measured, from a row of a day, month or year with `hours` hours in all. */
function measuredOf(row, variable, hours) {
  if (!row || row[variable] === null) return null;
  if (variable === "rain") return { v: row.rain, atLeast: row.n_rain < hours, n: row.n_rain, hours };
  const filled = row[`filled_${variable}`] ?? 0;
  return { v: row[variable], filled, days: row[`days_${variable}`], ...(variable === "temp" ? { lo: row.tmin, hi: row.tmax } : {}) };
}

/** One position of the chart for each day, month or year.
 *  @param data {daily, open, periods}: rows of the archive
 *  @param usual [12] monthly values, or null */
export function slots(period, variable, data, usual, now) {
  if (period === "years") {
    return data.periods.filter((r) => r.period.length === 4).map((r) => {
      const hours = (Date.UTC(+r.period + 1, 0) - Date.UTC(+r.period, 0)) / HOUR;
      return { key: r.period, label: r.period, long: r.period, measured: measuredOf(r, variable, hours),
        usual: usual && (variable === "rain" ? usual.reduce((a, b) => a + b, 0) : mean(usual)) };
    });
  }
  if (period === "m12") {
    const rows = new Map(data.periods.map((r) => [r.period, r])), current = iso(now).slice(0, 7);
    return Array.from({ length: 12 }, (_, i) => {
      const key = addMonths(current, i - 12);
      return { key, label: MONTHS[+key.slice(5) - 1], long: monthName(key), measured: measuredOf(rows.get(key), variable, daysIn(key) * 24),
        usual: usual?.[+key.slice(5) - 1] ?? null };
    });
  }
  const n = period === "d7" ? 7 : 30, today = Math.floor(now / DAY) * DAY;
  const rows = new Map([...data.open, ...data.daily].map((r) => [r.date, r])); // a closed day replaces the open one
  return Array.from({ length: n }, (_, i) => {
    const key = iso(today - (n - i) * DAY);
    return { key, label: dayName(key), long: dayName(key), measured: measuredOf(rows.get(key), variable, 24),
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
export const slotText = (s, unit, period) => `${s.long}: ${[measuredText(s.measured, unit, period),
  s.usual === null ? "" : `habitual ${fmt(s.usual)}`].filter(Boolean).join("; ")}`;

/** Mean or sum of what was measured, next to the usual value of the same months. */
export function summary(list, variable, period, usual, source) {
  const { unit } = VARIABLES[variable], got = list.filter((s) => s.measured), one = { d7: "dia", d30: "dia", m12: "mês", years: "ano" }[period];
  const count = (n) => `${n} ${n === 1 ? one : one === "mês" ? "meses" : `${one}s`}`;
  let text = "Sem valores medidos neste período. O arquivo começou a 27 de dezembro de 2026.";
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
const BLUE = "#3E9FCF", GREY = "#B4C4CC", BACK = "#182631";
const W = 380, H = 170, LEFT = 34, RIGHT = 8, TOP = 10, BASE = H - 22;
export const slotAt = (x, n) => Math.min(n - 1, Math.max(0, Math.floor(((x - LEFT) / (W - LEFT - RIGHT)) * n)));
export const slotX = (i, n, width = W) => LEFT + ((i + 0.5) * (width - LEFT - RIGHT)) / n;
export const CHART_W = W;

const mark = {
  measured: (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${BLUE}" stroke="${BACK}"/>`,
  filled: (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${BACK}" stroke="${BLUE}" stroke-width="2"/>`,
};
const HATCH = `<pattern id="atleast" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.800" height="4" fill="${BLUE}"/></pattern>`;
const USUAL = `stroke="${GREY}" stroke-width="1.5" stroke-dasharray="6 4"`;

/** `size` is the width and height of a chart larger than those of the panel. */
export function chart(list, variable, label, size = [380, 170]) {
  const [W, H] = size, BASE = H - 22;
  const n = list.length, slot = (W - LEFT - RIGHT) / n, bars = variable === "rain", { unit } = VARIABLES[variable];
  const all = list.flatMap((s) => [s.measured?.v, s.measured?.lo, s.measured?.hi, s.usual]).filter((v) => v !== null && v !== undefined);
  if (!all.length) return "";
  let lo = variable === "temp" ? Math.min(...all) : 0, hi = Math.max(...all);
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s >= (hi - lo) / 4) ?? 1000;
  lo = Math.floor(lo / step) * step; hi = Math.max(Math.ceil(hi / step) * step, lo + step * 2);
  const x = (i) => +slotX(i, n, W).toFixed(1), y = (v) => +(BASE - ((v - lo) / (hi - lo)) * (BASE - TOP)).toFixed(1), r = n > 60 ? 1.2 : n > 12 ? 2.5 : 4;
  let out = "";
  for (let v = lo; v <= hi + 1e-9; v += step) out += `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(v)}" y2="${y(v)}" stroke="#33444C"/><text x="${LEFT - 5}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const every = Math.ceil(n / (n > 12 ? (W > 500 ? 10 : 5) : 12));
  list.forEach((s, i) => { if ((n - 1 - i) % every === 0) out += `<text x="${Math.min(x(i), W - Math.max(18, s.label.length * 3.4))}" y="${H - 5}" text-anchor="middle">${s.label}</text>`; });
  /** Joined line; a missing value breaks it. */
  const line = (value) => { let d = "", pen = false; list.forEach((s, i) => { const v = value(s); if (v === null || v === undefined) pen = false; else { d += `${pen ? "L" : "M"}${x(i)} ${y(v)}`; pen = true; } }); return d; };
  let usual = "";
  list.forEach((s, i) => { if (s.usual !== null) usual += `M${(x(i) - slot / 2).toFixed(1)} ${y(s.usual)}h${slot.toFixed(1)}`; });
  // Neighbours with the same value become one stroke, so that the dashes stay even
  usual = usual.replace(/M([\d.]+) ([\d.]+)h([\d.]+)(?:M[\d.]+ \2h[\d.]+)+/g, (all, a, b) => `M${a} ${b}h${(slot * all.split("M").slice(1).length).toFixed(1)}`);
  if (bars) {
    const w = Math.max(1, Math.min(20, slot - (n > 60 ? 1 : 3)));
    list.forEach((s, i) => {
      if (s.measured?.v > 0) out += `<rect x="${(x(i) - w / 2).toFixed(1)}" width="${w.toFixed(1)}" y="${y(s.measured.v)}" height="${(BASE - y(s.measured.v)).toFixed(1)}" rx="1.5" ${s.measured.estimated ? `fill="${BACK}" stroke="${BLUE}"` : s.measured.atLeast ? `fill="url(#atleast)" stroke="${BLUE}"` : `fill="${BLUE}"`}/>`;
    });
    if (usual) out += `<path d="${usual}" fill="none" ${USUAL}/>`;
  } else {
    if (usual) out += `<path d="${usual}" fill="none" ${USUAL}/>`;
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
  } else {
    const line = `<path d="M0 6h24" stroke="${BLUE}" stroke-width="2"/>`;
    if (got.some((k) => !k.filled)) out.push(key(line + mark.measured(12, 6, 4), "Medida"));
    if (got.some((k) => k.filled)) out.push(key(line + mark.filled(12, 6, 4), "Medida, com horas estimadas"));
    if (variable === "temp" && got.length) out.push(key(`<path d="M12 1v10" stroke="${BLUE}" stroke-width="4" stroke-opacity=".4" stroke-linecap="round"/>`, period[0] === "d" ? "Mínima a máxima horária" : "Média das mínimas e das máximas"));
  }
  if (list.some((s) => s.usual !== null)) out.push(key(`<path d="M0 6h24" ${USUAL}/>`, usualName));
  return `<ul class="keys">${out.join("")}</ul>`;
}

export function table(list, variable, period) {
  const { unit } = VARIABLES[variable], has = (k) => list.some((s) => s[k] !== null), cell = (v) => `<td>${fmt(v)}</td>`;
  const said = ({ measured: k }) => !k ? "–" : `${k.atLeast ? "≥ " : ""}${fmt(k.v)}${k.atLeast ? ` (${k.n} de ${k.hours} h)` : ""}${(k.lo ?? null) !== null ? ` (${fmt(k.lo)} a ${fmt(k.hi)})` : ""}${k.filled ? `, ${k.filled} h estimadas` : ""}`;
  return `<table><thead><tr><th scope="col">${{ m12: "Mês", years: "Ano" }[period] ?? "Dia"}</th><th scope="col">Medido, ${unit}</th>${has("usual") ? '<th scope="col">Habitual</th>' : ""}</tr></thead>
    <tbody>${[...list].reverse().map((s) => `<tr><th scope="row">${s.long}</th><td>${said(s)}</td>${has("usual") ? cell(s.usual) : ""}</tr>`).join("")}</tbody></table>`;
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

const KEEP = 10 * 60e3;
// Stations of today that continue a long series of IPMA (scripts/build_history.py), with its first and last years
export const LONG = { 1200522: ["522", 1865, 2018], 1200535: ["535", 1856, 2018], 1200554: ["554", 1966, 2018], 1200562: ["562", 1901, 2018], 1200568: ["568", 1883, 2018], 1200570: ["205", 1950, 2018], 1200571: ["571", 1950, 2018],
  1200575: ["575", 1950, 2018], 1210611: ["11", 1879, 2019], 1210707: ["107", 1950, 2018], 1210734: ["132", 1955, 2018], 1210770: ["170", 1950, 2018], 1240546: ["546", 1863, 2010] };
const config = { archive: "", redraw() {} };
const loaded = new Map(); // station: {t, data} or {t, loading}
let official = null; // normals of IPMA
let period = "h24", open = false;

/** A file that does not exist yet is an empty table; any other failure is an error. */
async function rows(path) {
  try { return parseTable(await (await get(`${config.archive}series/${path}`)).text()); }
  catch (e) { if (e.status === 404) return []; throw e; }
}
/** The panel is built again, so the keyboard focus is put back. */
function redraw() {
  const f = document.activeElement, on = f?.dataset.period ? `[data-period=${period}]` : f?.matches("#series summary") ? "#series summary" : "";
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
  const [daily, openRows, periods, usual] = await Promise.allSettled([
    Promise.all(years.map((y) => rows(`daily/${y}/${s.id}.csv`))).then((x) => x.flat()), loadOpen(), rows(`periods/${s.id}.csv`),
    official ?? get("data/normals.json").then((r) => r.json())]);
  for (const x of [daily, openRows, periods, usual]) if (x.status === "rejected") console.error(x.reason);
  if (usual.value) official = usual.value;
  entry.loading = false;
  entry.archiveError = [daily, openRows, periods].some((x) => x.status === "rejected");
  if (entry.archiveError) entry.t = now - KEEP + 60e3; // tried again after 1 min
  entry.data = { daily: daily.value ?? [], open: (openRows.value ?? []).filter((r) => r.idEstacao === s.id), periods: periods.value ?? [] };
  redraw();
}

// ----------------------------------------------------------------------- page

export function setup(options) {
  Object.assign(config, options);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-period]");
    if (!b) return;
    period = b.dataset.period;
    redraw();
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
  const now = Date.now(), entry = loaded.get(s.id);
  if (!entry || (!entry.loading && now - entry.t > KEEP)) load(s);
  const data = entry?.data;
  if (!data) return '<p class="muted">A ler a série…</p>';
  const { mean: name, unit } = VARIABLES[variable], ipma = official?.stations[s.id]?.[variable], usual = ipma ?? null;
  drawn = slots(period, variable, data, usual, now);
  const label = `${name} ${variable === "rain" ? { m12: "por mês", years: "por ano" }[period] ?? "por dia" : { m12: "de cada mês", years: "de cada ano" }[period] ?? "de cada dia"}`;
  const text = summary(drawn, variable, period, usual, " (normal do IPMA)");
  const picture = chart(drawn, variable, label);
  return `<div id="series"><p class="caption"><strong>${label}</strong>, ${unit}</p>
    ${picture || '<p class="muted">Sem valores para este período.</p>'}
    ${picture ? `<p class="readout muted" data-text="${esc(text)}">${text}</p>${legend(drawn, variable, "Habitual 1991-2020 (normal do IPMA)", period)}` : ""}
    ${entry.archiveError ? '<p class="muted">Não foi possível ler o arquivo das estações.</p>' : ""}
    ${picture ? `<details${open ? " open" : ""}><summary>Ver em tabela</summary>${table(drawn, variable, period)}</details>` : ""}
    <p class="muted">Só valores desta estação. ${ipma && variable === "temp" ? "A normal é o ponto médio entre a mínima e a máxima, em geral um pouco acima da média das 24 h. " : ""}Dias em hora UTC. ${ipma ? `<a href="${esc(official.source)}">Normais do IPMA</a>. ` : ""}<a href="https://github.com/PedroMMGoncalves/pt-meteo-watch#time-series">Como são preenchidas as falhas</a></p></div>`;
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
