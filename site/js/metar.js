// Gusts reported by aerodromes (METAR and SPECI), from the archive of scripts/metar.py.
// A gust is reported only when it stands out from the mean wind: no gust is not zero.
// The functions above "loading" are pure and tested in tests/.
import { toStats } from "./networks.js";
import { clock, dayClock, esc, fmt, HOUR, utc } from "./model.js";
import { get } from "./satellite.js";

const KMH = 1.852;
/** The same aerodromes as in scripts/metar.py: name, latitude and longitude. */
export const AERODROMES = {
  LPPR: ["Porto", 41.235, -8.684], LPOV: ["Ovar", 40.916, -8.646], LPMR: ["Monte Real", 39.831, -8.887],
  LPAR: ["Alverca", 38.887, -9.03], LPST: ["Sintra", 38.831, -9.34], LPPT: ["Lisboa", 38.781, -9.136],
  LPCS: ["Cascais", 38.725, -9.355], LPMT: ["Montijo", 38.704, -9.036], LPBJ: ["Beja", 38.073, -7.931],
  LPFR: ["Faro", 37.014, -7.966], LPPS: ["Porto Santo", 33.073, -16.35], LPMA: ["Madeira", 32.698, -16.774],
  LPAZ: ["Santa Maria", 36.971, -25.171], LPPD: ["Ponta Delgada", 37.741, -25.698], LPLA: ["Lajes, Terceira", 38.762, -27.091],
  LPGR: ["Graciosa", 39.092, -28.03], LPSJ: ["São Jorge", 38.666, -28.176], LPPI: ["Pico", 38.554, -28.441],
  LPHR: ["Horta, Faial", 38.521, -28.714], LPFL: ["Flores", 39.455, -31.131], LPCR: ["Corvo", 39.672, -31.114],
};

/** Other names people use for them, for the search. */
export const ALSO = { LPPR: "Francisco Sá Carneiro Pedras Rubras Maia", LPPT: "Humberto Delgado Portela", LPCS: "Tires", LPST: "Granja do Marquês",
  LPFR: "Gago Coutinho", LPMA: "Cristiano Ronaldo Funchal Santa Cruz", LPPD: "João Paulo II São Miguel" };

/** Reports by aerodrome, oldest first. A later row for the same time is a correction. */
export function parseReports(...files) {
  const out = new Map();
  for (const text of files) {
    const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
    if (head.slice(0, 6).join() !== "time,station,type,wind_dir,wind_kt,gust_kt") throw new Error("Comunicados com formato diferente");
    const num = (v) => (v ? +v * KMH : null);
    for (const [time, station, , , wind, gust] of lines) {
      if (!out.has(station)) out.set(station, new Map());
      out.get(station).set(utc(time), { t: utc(time), wind: num(wind), gust: num(gust) });
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v.values()].sort((a, b) => a.t - b.t)]));
}

/** Highest values of each day, from scripts/metar.py, in km/h. */
export function parseDays(text) {
  const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
  if (head.join() !== "date,station,wind_kt,gust_kt,gust_time,reports") throw new Error("Dias dos aeródromos com formato diferente");
  const num = (v) => (v ? +v * KMH : null);
  return lines.map(([date, station, wind, gust, at, reports]) => ({ date, station, wind: num(wind), gust: num(gust), gustAt: gust ? utc(`${date}T${at}`) : null, reports: +reports }));
}

/** Last report until t, at most `age` old, or null. */
export const reportAt = (list, t, age = 1.5 * HOUR) => list?.findLast((r) => r.t <= t && t - r.t < age) ?? null;

/** Highest gust reported in the 24 h until t, or null. */
export const highest = (list, t) => (list ?? []).filter((r) => r.gust !== null && r.t <= t && t - r.t < 24 * HOUR)
  .reduce((a, r) => (!a || r.gust > a.gust ? r : a), null);

const W = 380, H = 158, LEFT = 34, RIGHT = 8, TOP = 12, BASE = H - 24;
const xOf = (t, now) => W - RIGHT - ((now - t) / (24 * HOUR)) * (W - LEFT - RIGHT);
/** Mean wind as a line and each reported gust as a mark. The line stops where reports are missing. */
export function chart(list, now) {
  const rows = list.filter((r) => r.t <= now && now - r.t < 24 * HOUR), winds = rows.filter((r) => r.wind !== null);
  if (!winds.length) return '<p class="muted">Sem comunicados com vento nestas 24 h.</p>';
  const top = Math.max(...rows.map((r) => Math.max(r.wind ?? 0, r.gust ?? 0))), step = [10, 20, 30, 50].find((v) => v * 4 >= top) ?? 100, max = Math.max(Math.ceil(top / step), 2) * step;
  const x = (t) => xOf(t, now), y = (v) => BASE - (v / max) * (BASE - TOP);
  let grid = "", path = "", last = -Infinity;
  for (let v = 0; v <= max; v += step) grid += `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(v)}" y2="${y(v)}" stroke="#33444C"/><text x="${LEFT - 5}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  for (let t = Math.ceil((now - 24 * HOUR) / HOUR) * HOUR; t <= now; t += HOUR) if (!(+clock(t).slice(0, 2) % 6) && x(t) > LEFT + 14 && x(t) < W - 20) grid += `<text x="${x(t).toFixed(1)}" y="${H - 6}" text-anchor="middle">${clock(t)}</text>`;
  for (const r of winds) { path += `${r.t - last > 1.6 * HOUR ? "M" : "L"}${x(r.t).toFixed(1)} ${y(r.wind).toFixed(1)}`; last = r.t; }
  const gusts = rows.filter((r) => r.gust !== null).map((r) => `<circle cx="${x(r.t).toFixed(1)}" cy="${y(r.gust).toFixed(1)}" r="4" fill="#fff" stroke="#0B1216" stroke-width="1.5"/>`).join("");
  const best = highest(list, now), text = `Vento médio até ${fmt(Math.max(...winds.map((r) => r.wind)), 0)} km/h. ${best ? `Rajada mais alta: ${fmt(best.gust, 0)} km/h, ${dayClock(best.t)}` : "Nenhuma rajada comunicada"}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Vento em 24 h, em km/h. ${text}">${grid}<path d="${path}" fill="none" stroke="#8FD3E8" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${gusts}<line class="hair" y1="${TOP}" y2="${BASE}" stroke="#fff" visibility="hidden"/></svg>
    <ul class="keys"><li><svg viewBox="0 0 24 12" aria-hidden="true"><path d="M1 6H23" stroke="#8FD3E8" stroke-width="2"/></svg>Vento médio</li><li><svg viewBox="0 0 24 12" aria-hidden="true"><circle cx="12" cy="6" r="4" fill="#fff"/></svg>Rajada comunicada</li></ul>
    <p class="readout muted" data-text="${esc(text)}">${text}</p>`;
}
const say = (r) => `${dayClock(r.t)}: vento médio ${r.wind === null ? "sem dados" : `${fmt(r.wind, 0)} km/h`}, ${r.gust === null ? "sem rajada comunicada" : `rajada ${fmt(r.gust, 0)} km/h`}`;
/** Values of the report closest to the pointer. */
export function wire(el, list, now) {
  const svg = el.querySelector("svg[role=img]"), out = el.querySelector(".readout"), hair = svg?.querySelector(".hair"), rows = (list ?? []).filter((r) => r.t <= now && now - r.t < 24 * HOUR);
  if (!svg) return;
  svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect(), at = ((e.clientX - box.left) / box.width) * W, r = rows.reduce((a, b) => (Math.abs(xOf(b.t, now) - at) < Math.abs(xOf(a.t, now) - at) ? b : a));
    for (const k of ["x1", "x2"]) hair.setAttribute(k, xOf(r.t, now));
    hair.setAttribute("visibility", "visible");
    out.textContent = say(r);
  };
  svg.onpointerleave = () => { hair.setAttribute("visibility", "hidden"); out.textContent = out.dataset.text; };
}
/** Sheet of an aerodrome. `list` is undefined when it sent nothing today or yesterday. */
export function panel(id, list, now) {
  const last = list?.findLast((r) => r.t <= now);
  return `<header><h2>${AERODROMES[id][0]}, aeródromo</h2><button type="button" class="link" data-close>Voltar às estações</button></header>
    <p class="muted">Comunicados METAR, em geral de meia em meia hora. ${last ? `Último recebido: ${dayClock(last.t)}.` : ""}</p>
    ${last ? `<dl><div><dt>Vento médio</dt><dd>${last.wind === null ? "–" : `${fmt(last.wind, 0)} km/h`}</dd></div><div><dt>Rajada</dt><dd>${last.gust === null ? "Não comunicada" : `${fmt(last.gust, 0)} km/h`}</dd></div></dl>${chart(list, now)}
    <details><summary>Ver em tabela</summary><table><thead><tr><th scope="col">Hora</th><th scope="col">Médio, km/h</th><th scope="col">Rajada, km/h</th></tr></thead><tbody>${list.filter((r) => r.t <= now && now - r.t < 24 * HOUR).reverse().map((r) => `<tr><th scope="row">${dayClock(r.t)}</th><td>${fmt(r.wind, 0)}</td><td>${fmt(r.gust, 0)}</td></tr>`).join("")}</tbody></table></details>` : "<p>Sem comunicados de hoje nem de ontem no arquivo.</p>"}
    ${toStats(`episodios.html#estacao=${id}`, "Vento médio e rajadas de cada dia, desde dezembro de 2026")}
    <p class="muted">A ausência de rajada não significa ausência de vento: só é comunicada quando excede claramente o vento médio. O arquivo recebe os comunicados com uma a várias horas de atraso. <a href="https://aviationweather.gov/">Fonte: NOAA, Aviation Weather Center</a></p>`;
}

// -------------------------------------------------------------------- loading

/** Reports of today and yesterday, UTC. A day without a file yet is empty; without any file
 *  there is nothing to show. */
export async function loadReports(archive, now = Date.now()) {
  const files = await Promise.all([24, 0].map(async (h) => {
    const day = new Date(now - h * HOUR).toISOString().slice(0, 10);
    try { return await (await get(`${archive}metar/${day.slice(0, 4)}/${day}.csv`, { cache: "no-cache" })).text(); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }));
  return parseReports(...files.filter(Boolean));
}
