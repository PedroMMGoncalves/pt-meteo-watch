// Sea level measured by tide gauges (IOC) next to the modelled tide of the same place.
// Read only on request, about 1 MB, by the browser. The height of a gauge has an arbitrary
// zero, so only the difference to the model after removing the usual offset has a meaning.
// The functions above "loading" are pure and tested in tests/.
import { stored } from "./forecast.js";
import { clock, dayClock, esc, fmt, HOUR } from "./model.js";
import { get } from "./satellite.js";

/** `sensor`: a gauge can have several, and some do not follow the sea. `sea`: point of the model. */
export const GAUGES = {
  casc: { name: "Cascais", at: [38.693, -9.415], sea: [38.66, -9.44], sensor: "rad" },
  lgos: { name: "Lagos", at: [37.099, -8.667], sea: [37.07, -8.65], sensor: "rad" },
  pdas: { name: "Ponta Delgada", at: [37.73, -25.68], sea: [37.7, -25.68], sensor: "prs" },
};
export const NEAR_KM = 30; // from the gauge to the sea in front of the municipality
const STEP = 10 * 60e3, SPAN = 25 * HOUR; // two tides, so that the offset does not depend on their phase
const M2 = 12.42 * HOUR; // period of the main tide

/** Gauge for a municipality of the coast, or null: {id, km}. */
export function gaugeFor(town) {
  if (!town?.sea) return null;
  const [id, km] = Object.entries(GAUGES).map(([k, { at }]) => [k, 111.2 * Math.hypot(town.sea[0] - at[0], (town.sea[1] - at[1]) * Math.cos((at[0] * Math.PI) / 180))])
    .reduce((a, b) => (b[1] < a[1] ? b : a));
  return km <= NEAR_KM ? { id, km } : null;
}

const median = (list) => { const s = [...list].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** Means of 10 min of one sensor. Within each, values far from the median are left out: more
 *  than 4 times the usual spread, which includes the waves, and at least 10 cm. */
export function averages(json, sensor) {
  if (!Array.isArray(json)) throw new Error("Marégrafo com formato diferente");
  const bins = new Map();
  for (const r of json) {
    const t = Date.parse(`${r.stime?.replace(" ", "T")}Z`);
    if (r.sensor !== sensor || typeof r.slevel !== "number" || Number.isNaN(t)) continue;
    const k = Math.floor(t / STEP);
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k).push(r.slevel);
  }
  return [...bins].filter(([, v]) => v.length >= 3).sort((a, b) => a[0] - b[0]).map(([k, v]) => {
    const mid = median(v), limit = Math.max(0.1, 4 * 1.4826 * median(v.map((x) => Math.abs(x - mid))));
    return { t: (k + 0.5) * STEP, v: mean(v.filter((x) => Math.abs(x - mid) <= limit)) };
  });
}

/** Hourly values at any time, by a cubic through the four hours around it, or null. */
export function between(times, values, t) {
  const i = Math.floor((t - times[0]) / HOUR), f = (t - times[0]) / HOUR - i, [a, b, c, d] = [-1, 0, 1, 2].map((k) => values[i + k] ?? null);
  if ([a, b, c, d].includes(null)) return null;
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

/** Size and time of the main tide in a series, apart from a constant and a slow change. */
export function tideOf(rows) {
  const n = 4, t0 = rows[0].t, A = Array.from({ length: n }, () => Array(n + 1).fill(0));
  for (const { t, v } of rows) {
    const w = (2 * Math.PI * (t - t0)) / M2, x = [1, (t - t0) / SPAN, Math.cos(w), Math.sin(w), v];
    for (let i = 0; i < n; i++) for (let j = 0; j <= n; j++) A[i][j] += x[i] * x[j];
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (k !== i) { const q = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= q * A[i][j]; }
  const [c, s] = [A[2][4] / A[2][2], A[3][4] / A[3][3]];
  return { size: Math.hypot(c, s), phase: Math.atan2(s, c) };
}

/** Measured against modelled. The offset is the median of the difference in the period.
 *  A gauge whose tide has another size or time than the model is not compared: the result
 *  would be the tide again, and not a difference of the sea.
 *  state: "few" (less than one tide with data), "unlike" or "ok" */
export function compare(measured, times, values) {
  let rows = measured.map(({ t, v }) => ({ t, v, model: between(times, values, t) })).filter((r) => r.model !== null);
  if (rows.length < 75 || rows.at(-1).t - rows[0].t < M2) return { state: "few" };
  const a = tideOf(rows), b = tideOf(rows.map((r) => ({ t: r.t, v: r.model }))), ratio = a.size / b.size;
  const turn = Math.atan2(Math.sin(a.phase - b.phase), Math.cos(a.phase - b.phase)), late = ((turn / (2 * Math.PI)) * M2) / 60e3;
  if (!(ratio > 0.75 && ratio < 1.25 && Math.abs(late) < 40)) return { state: "unlike", ratio, late };
  const offset = median(rows.map((r) => r.v - r.model));
  rows = rows.map((r) => ({ t: r.t, model: r.model, v: r.v - offset, diff: r.v - offset - r.model }));
  // One mean alone, far from both neighbours, is an error of the instrument
  rows = rows.filter((r, i) => { const by = [rows[i - 1], rows[i + 1]].filter(Boolean); return !by.every((k) => Math.abs(r.diff - k.diff) > 0.3); });
  const last = rows.filter((r) => r.t > rows.at(-1).t - HOUR), diffs = rows.map((r) => r.diff);
  return { state: "ok", rows, ratio, late, t: rows.at(-1).t + STEP / 2, diff: mean(last.map((r) => r.diff)), lo: Math.min(...diffs), hi: Math.max(...diffs) };
}

const cm = (v) => `${fmt(Math.abs(Math.round(v * 100)), 0)} cm`;
export const side = (v) => (Math.abs(v) < 0.005 ? "menos de 1 cm" : `${cm(v)} ${v > 0 ? "acima" : "abaixo"} do modelo`);

// The colours and shapes of the series of the stations: a full line is measured, a dashed one is a model
const BLUE = "#3E9FCF", PINK = "#D0569B";
export function chart({ rows }, name) {
  const W = 400, H = 150, left = 34, right = 6, top = 8, base = H - 20, t1 = rows.at(-1).t, t0 = t1 - 24 * HOUR, list = rows.filter((r) => r.t >= t0);
  const all = list.flatMap((r) => [r.v, r.model]), lo = Math.floor(Math.min(...all) * 2) / 2, hi = Math.ceil(Math.max(...all) * 2) / 2, step = hi - lo > 2 ? 1 : 0.5;
  const x = (t) => (left + ((t - t0) / (t1 - t0)) * (W - left - right)).toFixed(1), y = (v) => (base - ((v - lo) / (hi - lo)) * (base - top)).toFixed(1);
  let out = "";
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out += `<line class="grid" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 5}" y="${+y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) if (+clock(t).slice(0, 2) % 6 === 0) out += `<text x="${Math.min(W - 18, Math.max(left + 12, +x(t)))}" y="${H - 4}" text-anchor="middle">${clock(t)}</text>`;
  const line = (key) => { let d = "", before = -Infinity; for (const r of list) { d += `${r.t - before > 2.5 * STEP ? "M" : "L"}${x(r.t)} ${y(r[key])}`; before = r.t; } return d; };
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Nível do mar em ${esc(name)} nas últimas 24 h, medido e do modelo">${out}
    <path d="${line("v")}" fill="none" stroke="${BLUE}" stroke-width="2.5"/><path d="${line("model")}" fill="none" stroke="${PINK}" stroke-width="1.5" stroke-dasharray="4 3"/></svg>`;
}

export function resultHtml(found, gauge) {
  const source = `<a href="https://www.ioc-sealevelmonitoring.org/station.php?code=${gauge.id}">Fonte: IOC Sea Level Station Monitoring Facility</a>, dados sem controlo de qualidade. Modelo da Météo-France, por Open-Meteo.`;
  if (found.state === "few") return `<p>O marégrafo tem menos de 13 h de dados recentes. São insuficientes para comparar.</p><p class="muted">${source}</p>`;
  if (found.state === "unlike") return `<p>Sem comparação: a maré registada tem ${fmt(found.ratio * 100, 0)} % da altura prevista pelo modelo e ${Math.abs(found.late) < 10 ? "a mesma hora" : `${fmt(Math.abs(Math.round(found.late / 5) * 5), 0)} min de ${found.late > 0 ? "atraso" : "avanço"}`}. O aparelho pode estar numa zona abrigada ou com avaria, e não representa o mar aberto.</p><p class="muted">${source}</p>`;
  return `${chart(found, gauge.name)}
    <ul class="keys"><li><svg viewBox="0 0 24 12" aria-hidden="true"><path d="M0 6h24" stroke="${BLUE}" stroke-width="2.5"/></svg>Medido</li><li><svg viewBox="0 0 24 12" aria-hidden="true"><path d="M0 6h24" stroke="${PINK}" stroke-width="1.5" stroke-dasharray="4 3"/></svg>Modelo</li></ul>
    <p><strong>Diferença estimada: ${side(found.diff)}</strong>, na hora até ${dayClock(found.t)}. Nas últimas 25 h foi de ${side(found.lo)} a ${side(found.hi)}.</p>
    <p class="muted">Alturas em metros, médias de 10 min sem os picos isolados. O zero do marégrafo é arbitrário. Foi descontada a diferença habitual das últimas 25 h: uma subida com mais de um dia não é visível. Diferenças até cerca de 10 cm podem ser erro do modelo ou da hora da maré. O modelo já inclui o efeito da pressão atmosférica: a diferença não corresponde à sobre-elevação total. ${source}</p>`;
}

// -------------------------------------------------------------------- loading

/** One request to the gauge and one to the model. The answer of the gauge has a value every
 *  5 s in Cascais and Lagos, and the service has no shorter form. */
async function load(id, now) {
  const { sea: [latitude, longitude], sensor } = GAUGES[id], minute = (t) => new Date(t).toISOString().slice(0, 16), hour = (t) => `${minute(t).slice(0, 13)}:00`;
  const [gauge, model] = await Promise.all([
    get(`https://www.ioc-sealevelmonitoring.org/service.php?${new URLSearchParams({ query: "data", code: id, timestart: minute(now - SPAN), timestop: minute(now), format: "json" })}`).then((r) => r.json()),
    stored(`gauge-${id}`, `https://marine-api.open-meteo.com/v1/marine?${new URLSearchParams({ latitude, longitude, hourly: "sea_level_height_msl", models: "meteofrance_currents",
      start_hour: hour(now - 30 * HOUR), end_hour: hour(now + 6 * HOUR), timezone: "GMT" })}`)]);
  const done = averages(gauge, sensor).filter((r) => r.t + STEP / 2 <= now); // the mean in progress is left out
  return compare(done, model.hourly.time.map((t) => Date.parse(`${t}Z`)), model.hourly.sea_level_height_msl);
}

// ----------------------------------------------------------------------- page

const loaded = new Map(); // gauge: "loading", "error" or {readAt, found}
let redraw = () => {};
export function setup(options) {
  redraw = () => {
    const focus = "gauge" in (document.activeElement?.dataset ?? {});
    options.redraw();
    if (focus) document.querySelector("[data-gauge]")?.focus({ preventScroll: true });
  };
  document.addEventListener("click", async (e) => {
    const id = e.target.closest("[data-gauge]")?.dataset.gauge;
    if (!id || loaded.get(id) === "loading") return;
    loaded.set(id, "loading");
    redraw();
    const now = Date.now();
    try { loaded.set(id, { readAt: now, found: await load(id, now) }); }
    catch (error) { console.error(error); loaded.set(id, "error"); }
    redraw();
  });
}
/** Part of the municipality panel, or nothing far from the gauges. */
export function html(town) {
  const near = gaugeFor(town);
  if (!near) return "";
  const gauge = { id: near.id, ...GAUGES[near.id] }, now = loaded.get(near.id), button = (text) => `<button type="button" class="link" data-gauge="${near.id}">${text}</button>`;
  const place = `marégrafo de ${gauge.name}, a ${fmt(near.km, 0)} km do mar em frente ao município`;
  if (!now) return `<p><strong>Nível do mar medido</strong><br>${button("Comparar a maré medida com o modelo")} (cerca de ${near.id === "pdas" ? "200 kB" : "1 MB"}), ${place}</p>`;
  if (now === "loading") return `<p><strong>Nível do mar medido</strong>, ${place}</p><p class="muted" role="status"><button type="button" class="link" data-gauge="${near.id}">A ler o marégrafo…</button></p>`;
  if (now === "error") return `<p><strong>Nível do mar medido</strong>, ${place}<br>Não foi possível ler o marégrafo. ${button("Tentar de novo")}</p>`;
  return `<div id="gauge"><p><strong>Nível do mar medido</strong>, ${place}. Lido às ${clock(now.readAt)}. ${button("Atualizar")}</p>${resultHtml(now.found, gauge)}</div>`;
}
