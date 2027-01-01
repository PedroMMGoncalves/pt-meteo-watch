// Reservoirs: volume measured by SNIRH against the highest and the usual volume of each one.
// Pure functions, tested in tests/. hazardmap.js draws the map layer.
import { parseRows } from "./history.js";
import { areaName, esc, fmt } from "./model.js";

const DAY = 864e5, OLD = 30; // days after which a value is not shown as recent
export const STATE = { above: ["▲", "acima do habitual"], usual: ["●", "dentro do habitual"], below: ["▼", "abaixo do habitual"] };
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** From 1000 m³ to hm³ */
export const hm3 = (v) => fmt(v / 1000, Math.abs(v) >= 1e5 ? 0 : Math.abs(v) >= 1e4 ? 1 : 2);
const change = (r) => (r.change === null ? "–" : `${hm3(r.change) === hm3(0) ? "" : r.change > 0 ? "+" : "−"}${hm3(Math.abs(r.change))}`);
export const short = (day) => `${+day.slice(8)}/${+day.slice(5, 7)}`;

/** List of site/data/reservoirs.json with the last value of each one, or null when there is none in 30 days. */
export function join(list, csv, now) {
  const last = new Map(parseRows(csv).map((r) => [String(r.uid), r]));
  return list.map((r) => {
    const v = last.get(r.uid), age = v ? (now - Date.parse(v.date)) / DAY : Infinity;
    if (!v || v.volume === null || !(age <= OLD)) return { ...r, volume: null };
    const usual = r.usual?.[+v.date.slice(5, 7) - 1] ?? null, doubt = v.volume <= 0 || v.volume > 1.1 * r.max;
    return { ...r, date: v.date, volume: v.volume, doubt, pct: doubt ? null : (100 * v.volume) / r.max, usual,
      state: doubt || !usual ? null : v.volume > usual[2] ? "above" : v.volume < usual[0] ? "below" : "usual",
      change: doubt || v.before === null ? null : v.volume - v.before, days: v.before === null || !v.before_date ? null : Math.round((Date.parse(v.date) - Date.parse(v.before_date)) / DAY) };
  });
}
export const load = async (get, archive, now) => {
  const [list, csv] = await Promise.all([get("data/reservoirs.json").then((r) => r.json()), get(`${archive}snirh/reservoirs/latest.csv`, { cache: "no-cache" }).then((r) => r.text())]);
  return join(list, csv, now);
};

/** Those that fit on the map without covering a larger one. `place` gives the pixels of a reservoir. */
export function apart(rows, place, width = 62, height = 24) {
  const out = [];
  for (const r of [...rows].sort((a, b) => b.max - a.max)) {
    const { x, y } = place(r);
    if (out.every((o) => Math.abs(o.x - x) >= width || Math.abs(o.y - y) >= height)) out.push({ r, x, y });
  }
  return out.map((o) => o.r);
}
/** Words for one reservoir: value, and note under it. */
export function words(r) {
  if (r.volume === null) return ["–", "Sem valor nos últimos 30 dias"];
  if (r.doubt) return [`${hm3(r.volume)}\u00a0hm³`, `Valor a confirmar, de ${short(r.date)}`];
  return [`${fmt(r.pct, 0)}\u00a0%`, `${hm3(r.volume)}\u00a0hm³ em ${short(r.date)}${r.change === null ? "" : `, ${change(r)}\u00a0hm³ em ${r.days} dias`}${r.state ? `. ${STATE[r.state][1].replace(/^./, (c) => c.toUpperCase())}` : ""}`];
}
export function tip(r) {
  const [value, note] = words(r);
  return `<strong>${esc(r.name)}</strong>, ${esc(r.river)}<br>${r.pct === null || r.pct === undefined ? value : `${value} do volume máximo registado`}<br>${note}${r.state ? `<br>Habitual em ${MONTHS[+r.date.slice(5, 7) - 1]}: ${hm3(r.usual[0])} a ${hm3(r.usual[2])}\u00a0hm³` : ""}`;
}

export const METHOD = `Percentagem do volume mais alto registado em cada albufeira, que pode ser diferente da capacidade oficial. Habitual: metade central dos anos desde 1990, para o mesmo mês.`;
/** Table of all reservoirs. */
export function listHtml(rows) {
  const list = rows.filter((r) => r.volume !== null).sort((a, b) => b.max - a.max), known = list.filter((r) => r.state), count = (k) => known.filter((r) => r.state === k).length;
  if (!list.length) return "<section><p>Sem valores nos últimos 30 dias.</p></section>";
  const missing = rows.length - list.length;
  return `<p class="muted">Volume de água medido em cada albufeira, o último valor recebido. Umas têm um valor por dia, outras um por semana.</p>
    <section><h3>${count("above")} acima do habitual, ${count("usual")} dentro e ${count("below")} abaixo</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats seasons dams"><thead><tr><th>Albufeira</th><th class="n">% do máximo</th><th class="n">Volume, hm³</th><th class="n">Variação, hm³</th><th class="n">Habitual no mês, hm³</th></tr></thead>
      <tbody>${list.map((r) => `<tr><td>${esc(r.name)}<small>${esc(r.river)}${r.area ? `, ${esc(areaName(r.area))}` : ""}. ${short(r.date)}</small>${r.doubt ? "<small>Valor a confirmar</small>" : ""}</td><td class="n">${r.pct === null ? "–" : fmt(r.pct, 0)}</td><td class="n">${hm3(r.volume)}</td><td class="n">${change(r)}${r.change === null ? "" : `<small>${r.days} dias</small>`}</td><td class="n">${r.usual ? `${hm3(r.usual[0])} a ${hm3(r.usual[2])}${r.state ? `<small>${STATE[r.state][0]} ${STATE[r.state][1].split(" ")[0]}</small>` : ""}` : "–"}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">${METHOD} –: menos de 10 anos de dados, ou sem valor anterior.${missing ? ` ${missing === 1 ? "Uma albufeira não tem" : `${missing} albufeiras não têm`} valor nos últimos 30 dias.` : ""} Não é um aviso de cheia, e não indica as descargas.</p></section>`;
}
