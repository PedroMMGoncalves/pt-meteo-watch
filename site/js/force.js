// Hours under warning in each area, by month or year. Pure functions, tested in tests/.
import { AREAS, areaName, esc, fmt, LEVEL_NAME, typeName } from "./model.js";
import { parseCsv } from "./episodes.js";
import { toCsv } from "./export.js";

const LEVELS = ["yellow", "orange", "red"];
export const link = (period, type = "") => `#horas=${period}${type ? `&fenomeno=${encodeURIComponent(type)}` : ""}`;
/** Rows of data/episodes/hours/<month>.csv. A blank type is the highest level of all the warnings. */
export const parseHours = (text) => parseCsv(text).map((r) => ({ ...r, ...Object.fromEntries([...LEVELS, "unconfirmed"].map((k) => [k, +r[k]])) }));
/** One row for each area, from the one with more hours. */
export function byArea(rows, type = "") {
  const by = new Map();
  for (const r of rows) {
    if (r.type !== type || !(r.area in AREAS)) continue;
    const a = by.get(r.area) ?? by.set(r.area, { area: r.area, yellow: 0, orange: 0, red: 0, unconfirmed: 0, total: 0, days: 0 }).get(r.area);
    for (const k of [...LEVELS, "unconfirmed"]) a[k] += r[k];
    a.total += r.yellow + r.orange + r.red;
    a.days += 1;
  }
  const order = Object.keys(AREAS);
  return [...by.values()].filter((a) => a.total > 0).sort((a, b) => b.total - a.total || order.indexOf(a.area) - order.indexOf(b.area));
}
export const typesOf = (rows) => [...new Set(rows.map((r) => r.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
const hours = (v) => (v === 0 ? "–" : v < 1 ? "&lt; 1" : fmt(v, 0));
export function tableHtml(list) {
  const top = Math.max(...list.map((a) => a.total)), rest = Object.keys(AREAS).filter((k) => !list.some((a) => a.area === k));
  return `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats force"><thead><tr><th>Local</th><th class="n">Total, h</th><th class="n">Amarelo, h</th><th class="n">Laranja, h</th><th class="n">Vermelho, h</th><th class="n days">Dias</th><th class="share" aria-hidden="true"></th></tr></thead>
    <tbody>${list.map((a) => `<tr><td>${esc(areaName(a.area))}</td><td class="n"><strong>${hours(a.total)}</strong></td>${LEVELS.map((k) => `<td class="n">${hours(a[k])}</td>`).join("")}<td class="n days">${a.days}</td>
      <td class="share" aria-hidden="true"><span class="hoursbar">${LEVELS.map((k) => (a[k] ? `<i class="${k}" style="width:${((100 * a[k]) / top).toFixed(1)}%"></i>` : "")).join("")}</span></td></tr>`).join("")}</tbody></table></div>
    ${rest.length ? `<p>Sem horas de aviso: ${rest.map((k) => esc(areaName(k))).join("; ")}.</p>` : ""}`;
}
export const notesHtml = (list) => {
  const blind = list.reduce((s, a) => s + a.unconfirmed, 0);
  return `${blind >= 1 ? `<p>${fmt(blind, 0)} destas horas são posteriores em mais de 3 h à última verificação: os avisos podem ter mudado.</p>` : ""}
    <p class="muted">Horas em vigor até à última verificação do arquivo, em dias UTC. Em "Todos", cada hora conta uma vez, no nível mais alto. Mais horas de aviso não significam pior tempo: os critérios variam com o local e o fenómeno.</p>`;
};
/** For the report of an event: the same table for some days and areas. */
export function eventHtml(rows, areas, from, to) {
  const list = byArea(rows.filter((r) => r.date >= from && r.date <= to && areas.includes(r.area)));
  return list.length ? `<h4>Horas em vigor, por local</h4><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats"><thead><tr><th>Local</th>${LEVELS.map((k) => `<th class="n">${LEVEL_NAME[k][0].toUpperCase()}${LEVEL_NAME[k].slice(1)}, h</th>`).join("")}</tr></thead>
    <tbody>${list.map((a) => `<tr><td>${esc(areaName(a.area))}</td>${LEVELS.map((k) => `<td class="n">${hours(a[k])}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="muted">Cada hora conta uma vez, no nível mais alto. Dias em horas UTC.</p>` : "";
}
export const csvOf = (list, type) => toCsv([["local", (a) => areaName(a.area)], ["fenomeno", () => (type ? typeName(type) : "todos")], ["amarelo_h", (a) => a.yellow, 1], ["laranja_h", (a) => a.orange, 1], ["vermelho_h", (a) => a.red, 1], ["total_h", (a) => a.total, 1], ["dias", (a) => a.days], ["por_confirmar_h", (a) => a.unconfirmed, 1]], list);
