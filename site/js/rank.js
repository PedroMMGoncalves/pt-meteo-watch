// Place of a day, a month or a year among those of the same station. Pure functions, tested in tests/.
import { monthValue } from "./compare.js";
import { areaName, esc, fmt } from "./model.js";
import { doubtOf, link } from "./history.js";
import { periodName } from "./stats.js";

const YEARS = 10, DAYS = 25, SINCE = "2002"; // as in scripts/build_extremes.py
const MONTHS = ["janeiros", "fevereiros", "marços", "abris", "maios", "junhos", "julhos", "agostos", "setembros", "outubros", "novembros", "dezembros"];

/** First year that the rain of a station can be compared with, or "": a gauge that may measure
 *  less rain than before is only compared with its own years since then. */
export const rainSince = (s, loss) => (s.source === "IPMA" || loss?.state === "steady" ? "" : SINCE);
/** {high, low, n}: place from the highest and from the lowest, among `values` (with its own). */
export function placeIn(values, v) {
  return { high: 1 + values.filter((x) => x > v).length, low: 1 + values.filter((x) => x < v).length, n: values.length };
}
const card = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`;
/** Whichever end is nearer: "3.º de 42", "mais chuvoso". */
const words = (p, [more, less]) => (p.high <= p.low ? [`${p.high}.º de ${p.n}`, more] : [`${p.low}.º de ${p.n}`, less]);

/** Cards of one month or year of a station. `periods`: months and years; `days`: days, for a month. */
export function cardsHtml(s, periods, days, at, loss) {
  const month = at.length === 7, year = at.slice(0, 4), since = rainSince(s, loss), out = [], names = month ? MONTHS[at.slice(5) - 1] : "anos";
  const same = periods.filter((r) => r.period.length === at.length && (!month || r.period.slice(5) === at.slice(5)));
  const whole = (r, k) => (month ? monthValue(r, k) : k === "rain" ? (r.rain !== null && r.days_rain >= 365 && !doubtOf(r, "rain") ? r.rain : null) : doubtOf(r, k) ? null : r[k] ?? null);
  for (const [k, title, unit, pair] of [["rain", "Chuva", "mm", ["mais chuvoso", "mais seco"]], ["temp", "Temperatura média", "°C", ["mais quente", "mais frio"]]]) {
    const list = same.filter((r) => k !== "rain" || r.period >= since).map((r) => ({ year: r.period.slice(0, 4), v: whole(r, k) })).filter((r) => r.v !== null), own = list.find((r) => r.year === year);
    if (!own || list.length < YEARS) continue;
    const [value, word] = words(placeIn(list.map((r) => r.v), own.v), pair);
    out.push([k, card(`${title}: ${fmt(own.v)}\u00a0${unit}`, value, `${word}, ${names} completos desde ${list.map((r) => r.year).sort()[0]}`)]);
  }
  if (!month || !days) return out;
  const here = days.filter((r) => r.date.slice(5, 7) === at.slice(5));
  for (const [k, title, unit, low] of [["rain", "Dia mais chuvoso", "mm"], ["tmax", "Máxima mais alta", "°C"], ["tmin", "Mínima mais baixa", "°C", true]]) {
    const known = here.filter((r) => (r[k] ?? null) !== null && !doubtOf(r, k) && (k !== "rain" || r.date >= since)), count = new Map();
    for (const r of known) count.set(r.date.slice(0, 4), (count.get(r.date.slice(0, 4)) ?? 0) + 1);
    const years = [...count].filter(([, n]) => n >= DAYS).map(([y]) => y).sort(), own = known.filter((r) => r.date.startsWith(at));
    if (!own.length || years.length < YEARS) continue;
    const best = own.reduce((a, r) => ((low ? r[k] < a[k] : r[k] > a[k]) ? r : a));
    if (k === "rain" && !(best.rain > 0)) continue;
    const p = placeIn(known.filter((r) => years.includes(r.date.slice(0, 4)) || r.date.startsWith(at)).map((r) => r[k]), best[k]);
    out.push([k === "rain" ? "rain" : "temp", card(`${title}: ${fmt(best[k])}\u00a0${unit}`, `${low ? p.low : p.high}.º`, `dia ${+best.date.slice(8)}, entre ${fmt(p.n, 0)} dias de ${years.length} ${names}, desde ${years[0]}`)]);
  }
  return out;
}
export function sectionHtml(s, periods, days, at, loss, show = "") {
  const cards = at ? cardsHtml(s, periods, days, at, loss).filter(([k]) => !show || k === show).map(([, html]) => html) : [];
  return cards.length ? `<section><h3>Lugar no histórico da estação</h3><div class="cards">${cards.join("")}</div>
    <p class="muted">Só compara valores desta estação. 1.º é o mais extremo.${(!show || show === "rain") && rainSince(s, loss) && s.from < SINCE ? ` Na chuva, só conta desde ${SINCE}: este udómetro regista, ou pode registar, menos chuva do que antes.` : ""}</p></section>` : "";
}

const KINDS = { rain: ["Chuva", "mm"], tmax: ["Máxima mais alta", "°C"], tmin: ["Mínima mais baixa", "°C"] };
/** Rain of 1 to 3 days that is rare in any month of the year. `rows`: rare-recent.csv, or null without it. */
export function rareHtml(rows, stations) {
  if (!rows) return "";
  const by = new Map(stations.map((s) => [s.id, s])), day = (d) => `${+d.slice(8)} ${periodName(d.slice(0, 7)).slice(0, 3)}`, list = rows.filter((r) => by.has(r.id)).sort((a, b) => b.level - a.level || b.value / b.limit - a.value / a.limit);
  return `<section><h3>Chuva rara em 1, 2 ou 3 dias</h3>${list.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats"><thead><tr><th>Estação</th><th>Dias</th><th class="n">Total, mm</th><th>Hipótese em cada ano</th></tr></thead>
      <tbody>${list.map((r) => { const s = by.get(r.id); return `<tr><td><a href="${link(r.id, r.to.slice(0, 7), false, "rain")}">${esc(s.name)}</a>${s.area ? `<small>${esc(areaName(s.area))}</small>` : ""}</td><td>${r.days === 1 ? day(r.to) : `${day(r.from)} a ${day(r.to)}`}</td><td class="n"><strong>${fmt(r.value)}</strong></td><td>1 em ${r.level} ou menos (${fmt(r.limit, 0)} mm)</td></tr>`; }).join("")}</tbody></table></div>`
    : "<p>Nos últimos 30 dias, nenhuma estação atingiu um valor com probabilidade de 1 em 10, ou menos, em cada ano.</p>"}
    <p class="muted">Compara com todo o ano, e não só com o mesmo mês. Só entram estações com pelo menos 30 anos de chuva. É uma estimativa desta página.</p></section>`;
}
/** Recent days that are among the most extreme of their month. `rows`: ranks.csv. */
export function listHtml(rows, stations, last, rare = null) {
  const by = new Map(stations.map((s) => [s.id, s]));
  const table = ([k, [name, unit]]) => {
    const list = rows.filter((r) => r.variable === k && by.has(r.id)).sort((a, b) => a.rank - b.rank || b.years - a.years || b.date.localeCompare(a.date));
    return `<section><h3>${name}</h3>${list.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats"><thead><tr><th>Estação</th><th>Dia</th><th class="n">Valor, ${unit}</th><th class="n">Lugar</th><th>Anos comparados</th></tr></thead>
      <tbody>${list.map((r) => { const s = by.get(r.id); return `<tr><td><a href="${link(r.id, r.date.slice(0, 7), false, k === "rain" ? "rain" : "temp")}">${esc(s.name)}</a>${s.area ? `<small>${esc(areaName(s.area))}</small>` : ""}</td><td>${+r.date.slice(8)} ${periodName(r.date.slice(0, 7)).slice(0, 3)}</td><td class="n">${fmt(r.value)}</td><td class="n"><strong>${r.rank}.º</strong></td><td>${r.years}, desde ${r.from}</td></tr>`; }).join("")}</tbody></table></div>`
      : "<p>Nenhum valor nos últimos 30 dias.</p>"}</section>`;
  };
  return `<p class="muted">Dias dos últimos 30 que ficaram entre os 10 mais extremos do mesmo mês, em cada estação do SNIRH. Valores até ${periodName(last)}.</p>
    ${Object.entries(KINDS).map(table).join("")}
    <p class="muted">Só entram estações com pelo menos ${YEARS} anos de dados nesse mês. A chuva de um dia é a das 24 h que terminam às 09:00. Nos udómetros que passaram a registar menos chuva, só conta desde ${SINCE}. As estações do IPMA não entram: o arquivo desta página só tem os seus valores desde 28 de dezembro de 2026. Não são recordes oficiais.</p>${rareHtml(rare, stations)}`;
}
