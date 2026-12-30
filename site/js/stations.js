// Archive page of the stations: one list for the three networks, and the sheets of the stations
// of IPMA and of the aerodromes. Those of SNIRH and of the long series are in history.js.
// The functions are pure and tested in tests/, except the two at the end.
import * as hs from "./history.js";
import { areaAt, areaName, dayClock, esc, fmt } from "./model.js";
import { AERODROMES, chart, wire } from "./metar.js";
import { icon, NETS, notSame } from "./networks.js";
import { areaOptions, periodName, placeName } from "./stats.js";

export const link = (id, at = "", show = "") => `#estacao=${id}${at ? `&em=${at}` : ""}${show ? `&ver=${show}` : ""}`;
export const listLink = (area, net = "T") => `#estacoes&area=${area}${net === "T" ? "" : `&rede=${net}`}`;
const FIRST = "2026"; // the archive began in December 2026
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Stations of the three networks in one form. A long series of IPMA that goes on in a station
 *  of today is not repeated: the row of the station has the first year of the series. */
export function join(today, old, silent = []) {
  const long = new Map(old.filter((s) => s.now).map((s) => [s.now, s])), here = new Set(today.map((s) => s.id)), off = new Set(silent.map((s) => s.id));
  const years = (n) => (n >= 365 ? `${fmt(n / 365.25, 0)} ${n < 548 ? "ano" : "anos"}` : `${fmt(n, 0)} dias`);
  return [...today.map((s) => ({ net: "I", id: s.id, name: s.name, area: s.area, lat: s.lat, lon: s.lon, href: link(s.id), from: long.get(s.id)?.from.slice(0, 4) ?? FIRST, to: "hoje", gap: long.get(s.id)?.to.slice(0, 4),
      has: off.has(s.id) ? (s.last === null ? "Nunca enviou dados" : "Deixou de enviar dados") : [["temp", "temperatura"], ["rain", "chuva"], ["wind", "vento"], ["pressure", "pressão"]].filter(([k]) => s[k] !== null).map(([, n]) => n).join(", ") })),
    ...Object.entries(AERODROMES).map(([id, [name, lat, lon]]) => ({ net: "A", id, name, area: null, lat, lon, href: link(id), from: FIRST, to: "hoje", has: "vento e rajadas" })),
    ...old.filter((s) => !here.has(s.now)).map((s) => ({ net: s.source === "IPMA" ? "I" : "S", id: s.id, name: s.name, area: s.area, lat: s.lat, lon: s.lon, href: hs.link(s.id), from: s.from.slice(0, 4), to: s.to.slice(0, 4),
      has: [["chuva", s.days_rain], ["temperatura", s.days_temp], ["vento", s.days_wind]].filter(([, n]) => n).map(([n, d]) => `${n}, ${years(d)}`).join("; ") }))];
}

/** "Vila Nova de Gaia (Porto)", or one name when both are the same or there is no municipality. */
const placeOf = (town, area) => (town && town !== area ? `${town} (${area})` : area);
/** The list of a place, with its map. */
/** Stations of a place and network, by name. An aerodrome gets the area where it is. */
export const listed = (all, { area, net }, features) => hs.inPlace(all.map((s) => ({ ...s, area: s.area || (s.net === "A" ? areaAt([s.lon, s.lat], features) : "") })), area).filter((s) => net === "T" || s.net === net).sort((a, b) => a.name.localeCompare(b.name, "pt") || a.net.localeCompare(b.net));
export function listHtml(all, { area, net }, features, townOf = () => "") {
  const here = listed(all, { area, net: "T" }, features), list = here.filter((s) => net === "T" || s.net === net), mean = all.find((s) => s.id === "ipma-PT100");
  const count = (k) => (k === "T" ? here.length : here.filter((s) => s.net === k).length);
  return `<div class="statbar"><label>Local<select id="stationarea">${areaOptions(area)}</select></label>
      <div class="kinds" role="group" aria-label="Rede">${["T", "I", "A", "S"].map((k) => `<a href="${listLink(area, k)}"${k === net ? ' aria-current="true"' : ""}>${NETS[k]}</a>`).join("")}</div>
      <label>Procurar<input id="stationfind" type="search" autocomplete="off" placeholder="Estação ou município"></label></div>
    <section><h3>${placeName(area)}: <span id="stationcount">${list.length} ${list.length === 1 ? "estação" : "estações"}</span></h3>
      ${list.length ? hs.map(list, area, features) : ""}
      <ul class="keys2">${[["I", "full", "#fff"], ["A", "open", ""], ["S", "full", "#3E9FCF"]].map(([k, look, color]) => `<li>${icon(k, look, color)} ${NETS[k]} (${count(k)})</li>`).join("")}</ul>
      ${area === "c" && mean && net !== "S" && net !== "A" ? `<p><a href="${mean.href}">Média de Portugal continental desde 1931</a> (IPMA)</p>` : ""}
      ${list.length ? `<div class="scroll tall" tabindex="0" role="group" aria-label="Tabela das estações"><table class="stats"><thead><tr><th scope="col">Estação</th><th scope="col">Período</th><th scope="col">Valores</th></tr></thead>
      <tbody>${list.map((s) => `<tr data-name="${esc(plain(`${s.name} ${townOf(s)}`))}"><td><a href="${s.href}">${esc(s.name)}</a><small>${icon(s.net, "open")} ${s.net === "A" ? "Aeródromo" : NETS[s.net]}, ${esc(placeOf(townOf(s), areaName(s.area)))}</small></td><td>${s.gap ? `${s.from} a ${s.gap} e desde ${FIRST}` : s.from === s.to ? s.from : `${s.from} a ${s.to}`}</td><td>${s.has || "–"}</td></tr>`).join("")}</tbody></table></div>` : `<p>Sem estações desta rede neste local.</p>`}
      <p class="muted">Os anos do SNIRH são a soma dos dias com valores: quase todas as séries têm falhas. O arquivo das estações do IPMA e dos aeródromos começou em dezembro de 2026.</p></section>`;
}

/** Everything kept for a station of IPMA: days, months and years. A day of rain with hours
 *  missing, and a month with days missing, are lower limits. */
export function recordOf(daily, open, periods) {
  const days = new Map([...daily, ...open].map((r) => [r.date, { ...r, period: undefined, part: r.n_rain < 24 }]));
  const rows = [...days.values()].filter((r) => [r.temp, r.rain, r.wind].some((v) => v !== null)).sort((a, b) => a.date.localeCompare(b.date));
  const known = new Map(periods.map((r) => [r.period, r])), out = new Map(), put = (key, r) => { if (!out.has(key)) out.set(key, []); out.get(key).push(r); };
  for (const r of rows) { put(r.date.slice(0, 7), r); put(r.date.slice(0, 4), r); }
  const top = (list, k) => (list.some((r) => (r[k] ?? null) !== null) ? Math.max(...list.map((r) => r[k] ?? -Infinity)) : null);
  const sums = [...out].map(([period, list]) => {
    const wet = list.filter((r) => r.rain !== null), p = known.get(period);
    return { period, rain: wet.length ? Math.round(wet.reduce((a, r) => a + r.rain, 0) * 10) / 10 : null, days_rain: list.filter((r) => r.rain !== null && !r.part).length,
      temp: p?.temp ?? null, tmin: p?.tmin ?? null, tmax: p?.tmax ?? null, wind: p?.wind ?? null, wind_max: top(list, "wind_max") };
  }).sort((a, b) => a.period.localeCompare(b.period));
  return { days: rows, periods: sums, files: new Set(daily.map((r) => r.date.slice(0, 4))) };
}
/** With fewer days than these there are no charts nor extremes, only the table. */
const FEW = 10;
/** Period to show: the one asked for, or the newest month. There is no list of years while there is only one. */
export function periodOf({ periods }, at) {
  const has = periods.map((r) => r.period);
  return has.includes(at) ? at : has.findLast((p) => p.length === 7) ?? "";
}
const best = (days, k, low) => days.filter((r) => (r[k] ?? null) !== null).reduce((a, r) => (!a || (low ? r[k] < a[k] : r[k] > a[k]) ? r : a), null);
export function ipmaHtml(s, record, at, long, silent, older = null, asked = "") {
  const { days, periods } = record, [hot, cold, wet, wind] = [best(days, "tmax"), best(days, "tmin", true), best(days, "rain"), best(days, "wind_max")], year = at.slice(0, 4), years = [...new Set(periods.map((r) => r.period.slice(0, 4)))];
  const none = [["temp", "temperatura"], ["rain", "chuva"], ["wind", "vento"]].filter(([k]) => (s[k] ?? null) === null && !days.some((r) => (r[k] ?? null) !== null)).map(([, name]) => name);
  const n = days.filter((r) => !r.part || (r.temp ?? null) !== null).length, few = n < FEW, choice = few ? { have: [], show: "" } : hs.pick(at.length === 7 ? days : periods, at, asked), { show } = choice; // a day with some hours only is not counted
  const intro = `<p><a href="#estacoes">Todas as estações</a>${at.length === 7 && !few ? ` › <a href="${link(s.id, year, show)}">${year}</a>` : ""}</p>
    <p class="muted">Estação do IPMA, ${esc(areaName(s.area))}. ${n ? `${fmt(n, 0)} ${n === 1 ? "dia" : "dias"} de dados, desde ${periodName(days[0].date)}.` : ""}${s.normals ? ` <a href="${s.normals}">Normais climatológicas</a>` : ""}</p>${long ? `<div class="tostats"><a class="cta" href="${hs.link(long.id)}">Série longa, de ${long.from.slice(0, 4)} a ${long.to.slice(0, 4)}</a></div>` : older ? `<div class="tostats"><a class="cta" href="${hs.link(older.s.id)}">Histórico de ${esc(older.s.name)}, de ${older.s.from.slice(0, 4)} a ${older.s.to.slice(0, 4)}</a><small>Estação do ${older.s.source === "IPMA" ? "IPMA" : "SNIRH"} a ${Math.max(1, Math.round(older.km))} km. ${notSame(older.s)}: os valores podem ser diferentes.</small></div>` : ""}${silent ? `<p>Esta estação está ${esc(silent)}.</p>` : n && none.length ? `<p>Sem valores desta estação no ficheiro do IPMA: ${none.join(", ")}.</p>` : ""}`;
  if (!days.length) return `${intro}<section><p>O arquivo ainda não tem dias com valores desta estação.</p></section>`;
  const card = (title, r, k, unit, digits = 1) => (r ? `<div class="stat"><span>${title}</span><strong>${fmt(r[k], digits)}\u00a0${unit}</strong><small>${periodName(r.date)}</small></div>` : "");
  const list = at.length === 7 ? days.filter((r) => r.date.startsWith(at)) : periods.filter((r) => r.period.length === 7 && r.period.startsWith(at));
  const months = periods.filter((r) => r.period.length === 7).map((r) => r.period), i = months.indexOf(at), near = at.length === 7 ? [months[i - 1], months[i + 1]] : [years[years.indexOf(year) - 1], years[years.indexOf(year) + 1]];
  const cards = { rain: card("Dia com mais chuva", wet?.rain > 0 ? wet : null, "rain", "mm"), temp: card("Mais alta", hot, "tmax", "°C") + card("Mais baixa", cold, "tmin", "°C"), wind: card("Hora com o vento médio mais forte", wind, "wind_max", "km/h", 0) }[show] ?? "";
  return `${intro}${hs.pickerHtml(choice, (g) => link(s.id, at, g))}${cards ? `<section><h3>Extremos desde ${periodName(days[0].date)}</h3><div class="cards">${cards}</div></section>` : ""}
    ${hs.periodHtml({ id: s.id, daily: 1 }, list, at, years, near, (key) => link(s.id, key, show), { show, charted: !few })}
    <p class="muted">Depois do controlo de qualidade desta página. Dias em horas UTC. As temperaturas são médias horárias: os extremos reais são mais acentuados. A média de um mês só é calculada quando faltam poucos dias.</p>`;
}

const HOURS = 24 * 3600e3;
/** Sheet of an aerodrome: the reports of one day and the highest values of every day. */
export function aerodromeHtml(id, days, day, reports, now) {
  const intro = '<p><a href="#estacoes">Todas as estações</a></p><p class="muted">Vento dos comunicados METAR e SPECI, em geral de meia em meia hora. Guardado desde 28 de dezembro de 2026.</p>';
  if (!day) return `${intro}<section><p>O arquivo ainda não tem dias deste aeródromo.</p></section>`;
  const top = best(days, "gust"), end = Math.min(Date.parse(`${day}T00:00Z`) + HOURS - 1, now), v = (n) => (n === null ? "–" : fmt(n, 0)), i = days.findIndex((r) => r.date === day), step = (r, text) => (r ? `<a class="step" href="${link(id, r.date)}">${text(periodName(r.date))}</a>` : "");
  return `${intro}<section><h3>${periodName(day)[0].toUpperCase()}${periodName(day).slice(1)}</h3>
      <div class="statbar"><label>Dia<select id="metarday">${[...days].reverse().map((r) => `<option value="${r.date}"${r.date === day ? " selected" : ""}>${periodName(r.date)}</option>`).join("")}</select></label>${step(days[i - 1], (t) => `‹ ${t}`)}${step(days[i + 1], (t) => `${t} ›`)}</div>
      <div id="metarchart" data-end="${end}">${chart(reports ?? [], end)}</div></section>
    <section><h3>Dia a dia</h3>${top ? `<p>Rajada mais alta do arquivo: <strong>${fmt(top.gust, 0)} km/h</strong>, ${periodName(top.date)}.</p>` : "<p>Nenhuma rajada comunicada até agora.</p>"}
      <div class="scroll tall" tabindex="0" role="group" aria-label="Tabela dos dias"><table class="stats"><thead><tr><th scope="col">Dia</th><th scope="col" class="n">Vento médio mais alto, km/h</th><th scope="col" class="n">Rajada mais alta, km/h</th><th scope="col" class="n">Comunicados</th></tr></thead>
      <tbody>${[...days].reverse().map((r) => `<tr><td><a href="${link(id, r.date)}">${periodName(r.date)}</a></td><td class="n">${v(r.wind)}</td><td class="n">${v(r.gust)}${r.gustAt ? `<small>${dayClock(r.gustAt).slice(4)}</small>` : ""}</td><td class="n">${r.reports}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted">Um traço indica ausência de rajada comunicada, não zero. A rajada só é comunicada quando excede claramente o vento médio. Os dias são em UTC; as horas, de Portugal continental.</p></section>`;
}

// ----------------------------------------------------------------------- page

/** Stations with all the words of a search in the name or municipality, as `filter` does with the rows. */
export const matching = (list, text, townOf) => { const words = plain(text).split(/\s+/).filter(Boolean); return list.filter((s) => words.every((w) => plain(`${s.name} ${townOf(s)}`).includes(w))); };
/** Rows with all the words in the name. */
export function filter(root, text) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  let count = 0;
  for (const row of root.querySelectorAll("tr[data-name]")) { row.hidden = !words.every((w) => row.dataset.name.includes(w)); count += !row.hidden; }
  root.querySelector("#stationcount").textContent = `${count} ${count === 1 ? "estação" : "estações"}`;
}
let shown = null;
export function wireAerodrome(root, reports = shown) {
  const el = root.querySelector("#metarchart");
  if (el && reports) wire(el, reports, +el.dataset.end);
}
export const keep = (reports) => { shown = reports; };
