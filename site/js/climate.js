// Page of the climate normals: the ones that IPMA published for 1991-2020, and those calculated by
// scripts/build_climate.py for the long series and the stations of SNIRH. Pure functions, tested in tests/.
import { chartHtml } from "./compare.js";
import { parseCsv } from "./episodes.js";
import { inPlace, link as historyLink, map } from "./history.js";
import { areaAt, areaName, esc, fmt, fmtColumn } from "./model.js";
import { icon, NETS } from "./networks.js";
import { areaOptions, placeName } from "./stats.js";

export const PERIODS = ["1991-2020", "1981-2010", "1971-2000", "1961-1990"];
/** name, unit, decimals of the year, its name in a table */
export const MEASURES = { rain: ["Chuva", "mm", 0, "Ano, total"], temp: ["Média", "°C", 1, "Ano, média"], tmin: ["Mínima", "°C", 1, "Ano, média"], tmax: ["Máxima", "°C", 1, "Ano, média"] };
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SHORT = MONTHS.map((n) => n.slice(0, 3));
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const link = (id, period = PERIODS[0]) => `#normais=${id}${period === PERIODS[0] ? "" : `&periodo=${period}`}`;
export const listLink = ({ area = "c", period = PERIODS[0], measure = "rain" } = {}) => `#normais${area === "c" ? "" : `&area=${area}`}${period === PERIODS[0] ? "" : `&periodo=${period}`}${measure === "rain" ? "" : `&ver=${measure}`}`;
export const parseNormals = (text) => parseCsv(text).map((r) => ({ id: r.id, period: r.period, measure: r.measure, years: +r.years, doubt: r.doubt, months: SHORT.map((_, i) => +r[`m${i + 1}`]), year: +r.year }));

/** One entry for each station, with its normals by period and measure. The normals of IPMA take the
 *  place of those calculated for the same station and period. `long` has the stations of the branch
 *  history, `today` those of IPMA. A long series that goes on today is the same station. */
export function join(official, rows, long, today) {
  const out = new Map(), old = new Map(long.map((s) => [s.id, s])), now = new Map(today.map((s) => [s.id, s]));
  const entry = (id, make) => { if (!out.has(id)) out.set(id, { id, normals: {}, ...make() }); return out.get(id); };
  const put = (e, period, measure, value) => { (e.normals[period] ??= {})[measure] ??= value; };
  const ofToday = (id, name) => { const s = now.get(id); return { net: "I", name: s?.name ?? name, area: s?.area ?? "", lat: s?.lat ?? null, lon: s?.lon ?? null, sheet: `#estacao=${id}` }; };
  for (const [id, s] of Object.entries(official?.stations ?? {})) {
    const e = entry(id, () => ofToday(id, s.name));
    for (const k of Object.keys(MEASURES)) put(e, official.period, k, { months: s[k], year: s[k].reduce((a, b) => a + b, 0) / (k === "rain" ? 1 : 12), official: true });
  }
  for (const r of rows) {
    const s = old.get(r.id);
    if (!s) continue;
    const e = s.now && (out.has(s.now) || now.has(s.now)) ? entry(s.now, () => ofToday(s.now, s.name)) : entry(s.id, () => ({ net: s.source === "IPMA" ? "I" : "S", name: s.name, area: s.area, lat: s.lat, lon: s.lon, sheet: historyLink(s.id) }));
    e.long = s.id;
    put(e, r.period, r.measure, r);
  }
  return [...out.values()];
}
const source = (v) => (v.official ? "normal do IPMA" : v.years === 30 ? "calculada, 30 anos" : `calculada, ${v.years} dos 30 anos`);
const mark = (v) => (v?.doubt ? " ?" : "");
const DOUBT = "O sinal ? indica um udómetro que regista, ou pode registar, menos chuva desde 2001: a normal pode ser demasiado baixa.";
const HOW = "Uma normal é a média de cada mês em 30 anos. As do IPMA são as que o instituto publicou para 1991-2020. As outras são calculadas por esta página, com pelo menos 24 dos 30 anos em todos os meses, e não são oficiais. Não estão corrigidas de mudanças de local ou de instrumento.";

/** Stations of a place with a normal of this period and measure, by name. */
export const listed = (all, { area, period, measure }, features) => inPlace(all.map((s) => ({ ...s, area: s.area || (s.lat === null ? "" : areaAt([s.lon, s.lat], features)) })), area).filter((s) => s.normals[period]?.[measure]).sort((a, b) => a.name.localeCompare(b.name, "pt"));
export function listHtml(all, { area, period, measure }, features, townOf = () => "") {
  const [name, unit, dec, sum] = MEASURES[measure], has = (s) => s.normals[period]?.[measure], to = (more) => listLink({ area, period, measure, ...more });
  const list = listed(all, { area, period, measure }, features).map((s) => ({ ...s, href: link(s.id, period) }));
  const mean = area === "c" ? all.find((s) => s.id === "ipma-PT100" && has(s)) : null, count = (net) => list.filter((s) => s.net === net).length;
  const row = (s, note) => { const v = has(s); return `<tr data-name="${esc(plain(`${s.name} ${townOf(s)}`))}"><td><a href="${link(s.id, period)}">${esc(s.name)}</a><small>${note}${source(v)}</small></td><td class="n"><strong>${fmtColumn(v.year, dec)}${mark(v)}</strong></td>${v.months.map((x) => `<td class="n">${fmtColumn(x)}</td>`).join("")}</tr>`; };
  const where = (s) => { const t = townOf(s), a = areaName(s.area); return `${icon(s.net, "open")} ${NETS[s.net]}, ${esc(t && t !== a ? `${t} (${a})` : a)}; `; };
  return `<div class="statbar"><label>Local<select id="normalarea">${areaOptions(area)}</select></label>
      <label>Período<select id="normalperiod">${PERIODS.map((p) => `<option${p === period ? " selected" : ""}>${p}</option>`).join("")}</select></label>
      <div class="kinds" role="group" aria-label="Medida">${Object.entries(MEASURES).map(([k, [n]]) => `<a href="${to({ measure: k })}"${k === measure ? ' aria-current="true"' : ""}>${n}</a>`).join("")}</div>
      <label>Procurar<input id="stationfind" type="search" autocomplete="off" placeholder="Estação ou município"></label></div>
    <section><h3>${measure === "rain" ? "Chuva" : `Temperatura ${name.toLowerCase()}`}, ${unit}, ${period}. ${placeName(area)}: <span id="stationcount">${list.length} ${list.length === 1 ? "estação" : "estações"}</span></h3>
      ${list.length ? `${map(list, area, features)}<ul class="keys2">${count("I") ? `<li>${icon("I", "full", "#fff")} IPMA (${count("I")})</li>` : ""}${count("S") ? `<li>${icon("S", "full", "#3E9FCF")} SNIRH (${count("S")})</li>` : ""}</ul>
      <div class="scroll tall" tabindex="0" role="group" aria-label="Tabela das normais"><table class="stats normals"><thead><tr><th scope="col">Estação</th><th scope="col" class="n">${sum}</th>${SHORT.map((n) => `<th scope="col" class="n">${n}</th>`).join("")}</tr></thead>
      <tbody>${mean ? row(mean, "") : ""}${list.map((s) => row(s, where(s))).join("")}</tbody></table></div>`
    : `<p>Sem estações com esta normal neste local.</p>`}
      ${list.some((s) => has(s).doubt) ? `<p class="muted">${DOUBT}</p>` : ""}<p class="muted">${HOW}</p></section>`;
}

const best = (v, low) => { const top = (low ? Math.min : Math.max)(...v.months); return [top, MONTHS[v.months.indexOf(top)]]; };
export function stationHtml(s, asked) {
  const has = PERIODS.filter((p) => s.normals[p]), period = has.includes(asked) ? asked : has[0], n = s.normals[period], temps = ["tmin", "temp", "tmax"].filter((k) => n[k]);
  const card = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`;
  const cards = [n.rain && card("Chuva num ano", `${fmt(n.rain.year, 0)}\u00a0mm${mark(n.rain)}`, source(n.rain)), n.rain && card("Mês com mais chuva", `${fmt(best(n.rain)[0])}\u00a0mm`, best(n.rain)[1]), n.rain && card("Mês com menos chuva", `${fmt(best(n.rain, true)[0])}\u00a0mm`, best(n.rain, true)[1]),
    n.temp && card("Temperatura média do ano", `${fmt(n.temp.year)}\u00a0°C`, source(n.temp)), n.tmax && card("Máximas mais altas", `${fmt(best(n.tmax)[0])}\u00a0°C`, `média de ${best(n.tmax)[1]}`), n.tmin && card("Mínimas mais baixas", `${fmt(best(n.tmin, true)[0])}\u00a0°C`, `média de ${best(n.tmin, true)[1]}`)].filter(Boolean).join("");
  const line = (title, v, dec) => `<tr><td>${title}</td>${v.months.map((x) => `<td class="n">${fmtColumn(x)}</td>`).join("")}<td class="n"><strong>${fmtColumn(v.year, dec)}${mark(v)}</strong></td></tr>`;
  const cell = (p, k) => { const v = s.normals[p][k]; return `<td class="n">${v ? `${fmtColumn(v.year, MEASURES[k][2])}${mark(v)}` : "–"}</td>`; }, kinds = Object.keys(MEASURES).filter((k) => has.some((p) => s.normals[p][k]));
  const all = has.flatMap((p) => Object.values(s.normals[p]));
  return `<p><a href="${listLink()}">Todas as normais</a></p>
    <p class="muted">${s.net === "S" ? "Estação do SNIRH" : s.id === "ipma-PT100" ? "Série do IPMA" : "Estação do IPMA"}${s.area ? `, ${esc(areaName(s.area))}` : ""}.</p>
    <div class="tostats"><a class="cta" href="${s.sheet}">Estatísticas desta estação</a>${s.long && s.sheet !== historyLink(s.long) ? `<a href="${historyLink(s.long)}">Série longa</a>` : ""}</div>
    <div class="statbar"><div class="kinds periods" role="group" aria-label="Período">${has.map((p) => `<a href="${link(s.id, p)}"${p === period ? ' aria-current="true"' : ""}>${p}</a>`).join("")}</div></div>
    <section><h3>${period}</h3><div class="cards">${cards}</div></section>
    ${n.rain ? `<section><h3>Chuva de cada mês, mm</h3>${chartHtml([{ name: s.name, year: period, values: n.rain.months }], "rain", false)}</section>` : ""}
    ${temps.length ? `<section><h3>Temperatura de cada mês, °C</h3>${chartHtml(temps.map((k) => ({ name: MEASURES[k][0], year: period, values: n[k].months })), "temp", false)}</section>` : ""}
    <section><h3>Valores, ${period}</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela dos meses"><table class="stats"><thead><tr><th scope="col">Medida</th>${SHORT.map((x) => `<th scope="col" class="n">${x}</th>`).join("")}<th scope="col" class="n">Ano</th></tr></thead>
      <tbody>${n.rain ? line("Chuva, mm", n.rain, 0) : ""}${temps.map((k) => line(`${MEASURES[k][0]}, °C`, n[k], 1)).join("")}</tbody></table></div></section>
    ${has.length > 1 ? `<section><h3>O ano em cada período</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela dos períodos"><table class="stats narrow"><thead><tr><th scope="col">Período</th>${kinds.map((k) => `<th scope="col" class="n">${MEASURES[k][0]}, ${MEASURES[k][1]}</th>`).join("")}</tr></thead>
      <tbody>${[...has].reverse().map((p) => `<tr><td>${p}</td>${kinds.map((k) => cell(p, k)).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted">Os períodos têm anos em comum. ${all.some((v) => v.official) && all.some((v) => !v.official) ? "O de 1991-2020 é do IPMA e os outros são calculados: pequenas diferenças podem vir do método." : "Uma diferença também pode vir de mudanças na estação."}</p></section>` : ""}
    ${all.some((v) => v.doubt) ? `<p class="muted method">${DOUBT}</p>` : ""}<p class="muted method">${HOW}${temps.length ? " Na maioria das séries do IPMA, a temperatura média é o ponto médio entre a mínima e a máxima." : ""}</p>`;
}
