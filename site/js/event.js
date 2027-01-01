// Report of an event: a place and some days, made in the browser from the files of the archive.
// Nothing is estimated: what was not measured or not stored is said. Pure functions, tested in tests/.
import { AREAS, areaName, areaAt, esc, fmt, fmtColumn, HOUR, LEVEL_NAME, LEVELS, local, regionOf, typeName } from "./model.js";
import { parseCsv, when } from "./episodes.js";
import { areaOptions, periodName, REGIONS } from "./stats.js";
import { KINDS } from "./occurrences.js";
import { AERODROMES, parseReports } from "./metar.js";
import { toCsv } from "./export.js";

export const MOST_DAYS = 31, FIRST = "2026-12-28"; // first whole day of the archive of IPMA
const DAY = 24 * HOUR, KMH = 3.6, TOP = 10;
export const link = (area, from, to) => `#evento&area=${area}&de=${from}&a=${to}`;
export const plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
export function daysOf(from, to) {
  const out = [];
  for (let d = from; d <= to; d = plus(d, 1)) out.push(d);
  return out;
}
/** Midnight of a day in the time of mainland Portugal. */
export const midnight = (day) => [0, -HOUR, HOUR].map((h) => Date.parse(day) + h).find((t) => { const l = local(t); return l.date === day && l.time === "00:00"; }) ?? Date.parse(day);
const upper = (s) => s[0].toUpperCase() + s.slice(1);
/** "27 a 29 de janeiro de 2026" */
export function spanName(from, to) {
  if (from === to) return periodName(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${+from.slice(8)} ${plus(from, 1) === to ? "e" : "a"} ${periodName(to)}`;
  return `${from.slice(0, 4) === to.slice(0, 4) ? periodName(from).replace(/ de \d{4}$/, "") : periodName(from)} a ${periodName(to)}`;
}
/** Stations of a municipality: those up to this distance from its seat, and aerodromes a little further. */
export const NEAR = 25, NEAR_AERODROME = 50;
export const isTown = (area) => /^\d{4}$/.test(area);
export const kmTo = (at, lat, lon) => 111.2 * Math.hypot(at[0] - lat, (at[1] - lon) * Math.cos((at[0] * Math.PI) / 180));
export const areasOf = (area) => (area in REGIONS ? Object.keys(AREAS).filter((a) => regionOf(a) === area) : [area]);

/** What is wrong with the choice, or "". */
export function problem({ area, from, to }, now) {
  const n = from && to ? daysOf(from, to > plus(from, 400) ? plus(from, 400) : to).length : 0;
  if (!area || !n) return "Escolha o local e os dois dias.";
  if (from > local(now).date) return "O período ainda não começou.";
  return n > MOST_DAYS ? `O período tem de ter no máximo ${MOST_DAYS} dias.` : "";
}

// -------------------------------------------------------------------- SNIRH

/** Rows of a file years/<area>/<year>.csv: [{id, variable, year, values, doubt}], with wind in km/h.
 *  A "?" after a value says that the stations nearby contradict it. */
export const parseYear = (text, year) => parseCsv(text).map((r) => ({ id: r.id, variable: r.variable, year,
  values: r.values.split(" ").map((v) => (v === "-" ? null : parseFloat(v) * (r.variable === "wind_max" ? KMH : 1))), doubt: r.values.includes("?") ? r.values.split(" ").map((v) => v.endsWith("?")) : null }));
/** SNIRH dates the rain by the reading at 09:00, so the rain of a day is mostly in the row of the next. */
export const SHIFT = { rain: 1, wind_max: 0, tmin: 0, tmax: 0 };
/** {variable: [{id, values: one for each day, sum, max, min, day of the extreme, n}]} */
export function fromYears(rows, from, to) {
  const out = {};
  for (const variable of Object.keys(SHIFT)) {
    const days = daysOf(plus(from, SHIFT[variable]), plus(to, SHIFT[variable])), by = new Map(), doubt = new Set();
    for (const r of rows) {
      if (r.variable !== variable) continue;
      if (!by.has(r.id)) by.set(r.id, days.map(() => null));
      days.forEach((d, i) => { if (+d.slice(0, 4) === r.year) { const k = Math.round((Date.parse(d) - Date.UTC(r.year, 0)) / DAY); by.get(r.id)[i] = r.values[k] ?? null; if (r.doubt?.[k]) doubt.add(r.id); } });
    }
    out[variable] = [...by].map(([id, values]) => { const r = row(id, values, days, variable); return r && doubt.has(id) ? { ...r, doubt: true } : r; }).filter(Boolean);
  }
  return out;
}
function row(id, values, days, variable, whole = values.map((v) => v !== null)) {
  const known = values.filter((v) => v !== null);
  if (!known.length) return null;
  const best = variable === "tmin" ? Math.min(...known) : Math.max(...known);
  return { id, values, best, day: days[values.indexOf(best)], sum: known.reduce((a, b) => a + b, 0), n: known.length, whole: whole.every(Boolean) };
}

// --------------------------------------------------------------------- IPMA

/** The same from the daily files of data/stats/days: [{day, rows or null}], days of 0 to 23 h UTC. */
export function fromDays(files, wanted) {
  const out = {}, days = files.map((f) => f.day);
  for (const [variable, column] of [["rain", "rain"], ["wind_max", "wind_max"], ["tmin", "tmin"], ["tmax", "tmax"]]) {
    const by = new Map();
    files.forEach(({ rows }, i) => {
      for (const r of rows ?? []) {
        if (!wanted.has(r.idEstacao)) continue;
        if (!by.has(r.idEstacao)) by.set(r.idEstacao, { values: days.map(() => null), whole: days.map(() => false) });
        const k = by.get(r.idEstacao);
        k.values[i] = r[column];
        k.whole[i] = r[column] !== null && (variable !== "rain" || r.rain_hours >= 24);
      }
    });
    out[variable] = [...by].map(([id, k]) => row(id, k.values, days, variable, k.whole)).filter(Boolean);
  }
  return out;
}
/** From the most extreme. The doubtful ones come last. */
export const sorted = (list, variable) => [...list].sort((a, b) => !!a.doubt - !!b.doubt || (variable === "rain" ? b.sum - a.sum : variable === "tmin" ? a.best - b.best : b.best - a.best));

// ----------------------------------------------------------- warnings and other files

/** Warnings with a part of their last known period in these days. */
export function warningsOf(episodes, areas, from, to) {
  const a = midnight(from), b = midnight(plus(to, 1));
  return episodes.filter((e) => areas.includes(e.area) && e.outcome !== "merged" && Math.min(e.start_first, e.start_last) < b && e.end_last > a)
    .sort((x, y) => LEVELS[y.level_max] - LEVELS[x.level_max] || x.start_last - y.start_last);
}
/** Occurrences that started in these days, one row each, with its municipality and kind. */
export function occurrencesOf(rows, towns, areas, from, to) {
  const place = new Map(towns.filter((t) => t.code < "19").map((t) => [t.name, t.areas])), by = new Map();
  for (const r of rows) by.set(r.number, { ...(by.get(r.number) ?? {}), ...r, closed: r.event === "closed" ? r.seen_at : by.get(r.number)?.closed ?? null });
  const kind = (code) => Object.entries(KINDS).find(([, [, , codes]]) => code in codes)?.[1][0] ?? "Outras";
  return [...by.values()].map((r) => ({ kind: kind(r.code), type: r.type, town: r.municipality, start: Date.parse(r.started_at), closed: r.closed && Date.parse(r.closed) }))
    .filter((o) => { const d = local(o.start).date; return d >= from && d <= to && place.get(o.town)?.some((x) => areas.includes(x)); }).sort((a, b) => a.start - b.start);
}
/** Aerodromes of the areas, or those near a municipality: the closest one when none is near. */
export function aerodromesOf(areas, features, at = null) {
  const all = Object.entries(AERODROMES).map(([id, [name, lat, lon]]) => ({ id, name, area: areaAt([lon, lat], features), km: at && kmTo(at, lat, lon) }));
  if (!at) return all.filter((a) => areas.includes(a.area));
  const same = all.filter((a) => regionOf(a.area) === regionOf(areas[0])).sort((a, b) => a.km - b.km);
  return same.filter((a, i) => i === 0 || a.km <= NEAR_AERODROME);
}
/** Highest gust reported by each aerodrome, and when it stopped to measure the wind. */
export function gustsOf(texts, aerodromes, from, to) {
  const a = midnight(from), b = midnight(plus(to, 1)), reports = parseReports(...texts);
  return aerodromes.map(({ id, name, km }) => {
    const list = (reports.get(id) ?? []).filter((r) => r.t >= a && r.t < b), top = list.filter((r) => r.gust !== null).reduce((x, r) => (!x || r.gust > x.gust ? r : x), null);
    const last = list.filter((r) => r.wind !== null).at(-1), stopped = last && list.at(-1).t - last.t >= 3 * HOUR ? last.t : null;
    return { name, km, reports: list.length, gust: top?.gust ?? null, t: top?.t ?? null, stopped };
  }).filter((r) => r.reports).sort((x, y) => (y.gust ?? 0) - (x.gust ?? 0));
}

// ------------------------------------------------------------------------ html

const short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
const UNIT = { rain: "mm", wind_max: "km/h", tmin: "°C", tmax: "°C" };
const digits = (v) => (v === "wind_max" ? 0 : 1);

/** Municipalities of a district or region, to choose one. */
export const townOptions = (area, chosen, towns) => `<option value="">Todos</option>${towns.filter((t) => area && t.areas.some((a) => areasOf(area).includes(a))).sort((a, b) => a.name.localeCompare(b.name, "pt")).map((t) => `<option value="${t.code}"${t.code === chosen ? " selected" : ""}>${esc(t.name)}</option>`).join("")}`;
export function formHtml({ area, from, to }, today, message, towns) {
  const town = towns.find((t) => t.code === area), wide = town ? town.areas[0] : area;
  const date = (id, name, value) => `<label>${name}<input type="date" id="${id}" value="${value}" min="1900-01-01" max="${today}" required></label>`;
  return `<form id="eventform" class="statbar"><label>Local<select id="evarea" required><option value="">Escolher</option>${areaOptions(wide)}</select></label>
    <label>Município<select id="evtown">${townOptions(wide, area, towns)}</select></label>
    ${date("evfrom", "Primeiro dia", from)}${date("evto", "Último dia", to)}<button type="submit" class="create">Criar relatório</button><p id="everror" role="alert">${message}</p></form>`;
}
export const introHtml = () => `<section><h3>O que tem o relatório</h3><p>Escolha um local e até ${MOST_DAYS} dias. Num município, são incluídas as estações a menos de ${NEAR} km da sede. O relatório é criado no seu navegador com os dados do arquivo.</p>
    <ul><li><strong>Dados antigos, só do continente:</strong> chuva, vento máximo e temperatura por dia, das estações do SNIRH. As séries de chuva mais antigas começam no início do século XX, mas a maioria começa depois de 1930. O vento máximo e a maior parte da temperatura só existem em anos recentes.</li>
    <li><strong>Desde 28 de dezembro de 2026:</strong> avisos e estações do IPMA, rajadas dos aeródromos e, no continente, ocorrências da ANEPC. As rajadas também existem para os dias das tempestades Gong, Leslie, Elsa, Fabien e Kristin.</li>
    <li><strong>Desde 9 de dezembro de 2026, por município do continente:</strong> chuva e temperatura estimadas pelo IPMA.</li></ul>
    <p>Exemplos: <a href="${link("LRA", "2026-01-27", "2026-01-29")}">Leiria, 27 a 29 de janeiro de 2026</a>, <a href="${link("1010", "2026-01-27", "2026-01-29")}">Marinha Grande, nos mesmos dias</a>, <a href="${link("LSB", "1967-11-25", "1967-11-26")}">Lisboa, 25 e 26 de novembro de 1967</a>.</p></section>`;

/** The rarest rain of 1, 2 or 3 days in a row, and the shortest of these: {n, sum, level, limit}. */
export function rarest({ best, values = [] }, rare) {
  const sums = (n) => values.map((_, i) => values.slice(i, i + n)).filter((w) => w.length === n && w.every((v) => (v ?? null) !== null)).map((w) => w.reduce((a, b) => a + b, 0));
  for (const level of [50, 10]) for (const n of [1, 2, 3]) {
    const limit = rare[`${n === 1 ? "" : `d${n}_`}p${level}`] ?? null, sum = n === 1 ? best : Math.max(...sums(n));
    if (limit !== null && Math.round(sum * 10) / 10 >= limit) return { n, sum, level, limit };
  }
  return null;
}
/** One table of stations: the first ones, and the others behind a button. */
/** What is known about a gauge in these days: rare rain, less rain than before, dates one day off. */
export function notesOf(r, days, marks) {
  const own = (k) => marks?.[k]?.filter((m) => m.id === r.id) ?? [], [rare] = own("rare"), [loss] = own("loss"), out = [];
  const passed = !r.doubt && rare && rarest(r, rare);
  if (passed) out.push(passed.n === 1 ? `dia raro: atinge ${fmt(passed.limit, 0)} mm, valor com probabilidade de 1 em ${passed.level} por ano` : `chuva rara em ${passed.n} dias seguidos: ${fmt(passed.sum)} mm. O valor de ${fmt(passed.limit, 0)} mm tem probabilidade de 1 em ${passed.level} por ano`);
  if (loss?.state === "less" && days.at(-1) >= "2002") out.push(`regista cerca de ${-loss.change} % menos chuva do que antes de 2001`);
  const shift = own("shift").find((m) => m.from <= days.at(-1) && m.to >= days[0]);
  if (shift) out.push(`a chuva parece estar registada um dia ${shift.days > 0 ? "depois" : "antes"}`);
  return out;
}
function tableHtml(list, variable, days, names, records, marks) {
  const rain = variable === "rain", many = days.length > 7, unit = UNIT[variable], f = (v) => (v === null ? "–" : fmtColumn(v, digits(variable)));
  const line = (r) => {
    const s = names.get(r.id), old = records?.get(r.id), record = old && old.day === r.day && old.years >= 10;
    return `<tr><td>${s?.href ? `<a href="${s.href}">${esc(s.name)}</a>` : esc(s?.name ?? r.id)}${s?.area ? `<small>${esc(areaName(s.area))}</small>` : ""}${r.doubt ? "<small>Valor duvidoso: incompatível com as estações vizinhas</small>" : ""}${record ? `<small>${variable === "tmin" ? "o mais baixo" : "o mais alto"} da série, desde ${old.since}</small>` : ""}${rain ? notesOf(r, days, marks).map((n) => `<small>${n}</small>`).join("") : ""}${s?.km === undefined ? "" : `<small>a ${fmt(s.km, 0)} km</small>`}</td>
      ${rain ? `<td class="n"><strong>${r.whole ? "" : "≥ "}${f(r.sum)}${r.doubt ? " ?" : ""}</strong></td>` : ""}${many ? `<td class="n">${rain ? f(r.best) : `<strong>${f(r.best)}</strong>`}</td><td>${short(r.day)}</td>` : r.values.map((v) => `<td class="n">${!rain && v === r.best ? `<strong>${f(v)}</strong>` : f(v)}</td>`).join("")}</tr>`;
  };
  const head = `<thead><tr><th>Estação</th>${rain ? `<th class="n">Total, ${unit}</th>` : ""}${many ? `<th class="n">${rain ? "Dia com mais" : { tmin: "Mais baixa", tmax: "Mais alta" }[variable] ?? "Mais alto"}, ${unit}</th><th>Dia</th>` : days.map((d) => `<th class="n">${short(d)}</th>`).join("")}</tr></thead>`;
  const table = (rows) => `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats">${head}<tbody>${rows.map(line).join("")}</tbody></table></div>`;
  return table(list.slice(0, TOP)) + (list.length > TOP ? `<details><summary>Mais ${list.length - TOP} ${list.length === TOP + 1 ? "estação" : "estações"}</summary>${table(list.slice(TOP))}</details>` : "");
}

/** Stations of the two networks for one variable. They are never joined: their days and their wind are different. */
export function variableHtml(variable, d) {
  const say = { rain: ["Chuva", "chuva"], wind_max: ["Vento", "vento"], tmax: ["Temperatura mais alta", "temperatura"], tmin: ["Temperatura mais baixa", "temperatura"] }[variable];
  const part = (source, note) => {
    const list = sorted(d[source]?.[variable] ?? [], variable);
    if (!list.length) return "";
    const days = daysOf(plus(d.from, source === "snirh" ? SHIFT[variable] : 0), plus(d.to, source === "snirh" ? SHIFT[variable] : 0));
    return `<h4>${source === "snirh" ? "SNIRH" : "IPMA"}, ${UNIT[variable]}: ${list.length} ${list.length === 1 ? "estação" : "estações"}</h4>${tableHtml(list, variable, days, d.names, source === "snirh" ? d.records[variable] : null, source === "snirh" ? d.marks : null)}<p class="muted">${note}</p>`;
  };
  const html = part("ipma", { rain: "Dias das 00 às 23 h UTC.", wind_max: "Hora com o vento médio mais forte. O IPMA não publica as rajadas das estações.", tmax: "Médias horárias: o extremo real é mais acentuado.", tmin: "Médias horárias: o extremo real é mais acentuado." }[variable])
    + part("snirh", { rain: `Cada data corresponde às 24 h que terminam às 09:00 desse dia. Por isso, são usados os valores desde o dia seguinte ao primeiro até ao dia seguinte ao último. As estações com valores duvidosos ficam no fim da lista.${d.to >= "2001" ? " Desde 2001, muitos udómetros do SNIRH medem menos chuva do que antes: o total real pode ter sido maior. As estações em que isso se confirmou estão assinaladas." : ""}`, wind_max: "Vento máximo registado pela estação numa hora do dia. Numa tempestade, uma estação pode falhar antes do período mais intenso. Um traço indica ausência de valor.", tmax: "Valores do dia.", tmin: "Valores do dia." }[variable]);
  const gusts = variable === "wind_max" && d.gusts?.length ? `<h4>Rajadas comunicadas pelos aeródromos</h4><ul>${d.gusts.map((g) => `<li>${g.name}: ${g.gust === null ? "nenhuma comunicada" : `<strong>${fmt(g.gust, 0)} km/h</strong>, ${when(g.t)}`}${g.km ? `, a ${fmt(g.km, 0)} km` : ""}${g.stopped ? `. Deixou de medir o vento depois de ${when(g.stopped)}: pode ter havido rajadas mais fortes` : ""}</li>`).join("")}</ul>` : "";
  return `<section><h3>${say[0]}</h3>${variable === "rain" ? d.map ?? "" : ""}${html + gusts || `<p>Sem medições de ${say[1]} neste local e período.</p>`}</section>`;
}

const best = (d, variable) => ["snirh", "ipma"].flatMap((s) => (d[s]?.[variable] ?? []).filter((r) => !r.doubt).map((r) => ({ ...r, source: s }))).reduce((a, r) => (!a || (variable === "tmin" ? r.best < a.best : r.best > a.best) ? r : a), null);
/** Without the gusts of the aerodromes the strongest wind of a storm is not known. */
const noGusts = (d) => !d.gusts?.some((g) => g.reports);
export function summaryHtml(d) {
  const card = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`;
  const extreme = (variable, title) => { const r = best(d, variable); return r ? card(title, `${fmt(r.best, digits(variable))}\u00a0${UNIT[variable]}`, `${esc(d.names.get(r.id)?.name ?? r.id)}, ${short(r.day)} (${r.source.toUpperCase()})`) : ""; };
  const gust = (d.gusts ?? []).reduce((a, g) => (g.gust !== null && (!a || g.gust > a.gust) ? g : a), null);
  const top = d.warnings?.find((e) => !(e.outcome === "withdrawn" && e.outcome_seen <= e.start_last)), n = d.occurrences?.length;
  const people = d.people && card("Residentes", fmt(d.people.count, 0), `INE, estimativa no fim de ${d.people.year}`);
  return `<div class="cards">${people || ""}${d.warnings === null ? "" : card("Aviso mais alto", top ? upper(LEVEL_NAME[top.level_max]) : "Nenhum", top ? `${esc(typeName(top.type))}, ${esc(areaName(top.area))}` : "no arquivo")}
    ${extreme("rain", "Dia com mais chuva")}${gust ? card("Rajada mais forte nos aeródromos", `${fmt(gust.gust, 0)}\u00a0km/h`, `${esc(gust.name)}, ${when(gust.t)}${gust.km ? `, a ${fmt(gust.km, 0)} km` : ""}`) : ""}${extreme("wind_max", "Vento mais forte nas estações")}${extreme("tmax", "Temperatura mais alta")}${extreme("tmin", "Temperatura mais baixa")}${d.occurrences === null ? "" : card("Ocorrências", fmt(n, 0), "começadas nestes dias")}</div>${noGusts(d) && best(d, "wind_max") ? "<p><strong>O vento real pode ter sido muito mais forte.</strong> Não há dados de rajadas dos aeródromos. Numa tempestade, uma estação pode falhar antes do período mais intenso.</p>" : ""}`;
}

export function warningsHtml(d, stateOf) {
  if (d.warnings === null) return `<section><h3>Avisos do IPMA</h3><p>O arquivo de avisos começou a 28 de dezembro de 2026 e não abrange este período. Pode ter havido avisos.</p></section>`;
  return `<section><h3>Avisos do IPMA</h3>${d.warnings.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Fenómeno e área</th><th>Nível mais alto</th><th>Período</th><th>Estado</th></tr></thead>
    <tbody>${d.warnings.map((e) => `<tr><td><a href="#episodio=${esc(e.id)}">${esc(typeName(e.type))}, ${esc(areaName(e.area))}</a></td><td><span class="chip on ${e.level_max}">${LEVEL_NAME[e.level_max]}</span></td><td>${when(e.start_last)} a ${when(e.end_last)}</td><td>${stateOf(e).text}</td></tr>`).join("")}</tbody></table></div>`
    : "<p>Sem avisos no arquivo para este local e período.</p>"}${d.hours ?? ""}${d.partialWarnings ? '<p class="muted">O arquivo de avisos começou às 22:54 de 28 de dezembro de 2026: não inclui os que terminaram antes.</p>' : ""}</section>`;
}

export function occurrencesHtml(d) {
  if (d.missed?.includes("ocorrências")) return "<section><h3>Ocorrências da proteção civil</h3><p>Não foi possível ler as ocorrências.</p></section>";
  if (d.occurrences === null) return `<section><h3>Ocorrências da proteção civil</h3><p>${d.mainland ? "O arquivo de ocorrências começou a 29 de dezembro de 2026 e não abrange este período. Pode ter havido ocorrências." : "A fonte só tem ocorrências do continente."}</p></section>`;
  const kinds = new Map();
  for (const o of d.occurrences) kinds.set(o.kind, [...(kinds.get(o.kind) ?? []), o]);
  return `<section><h3>Ocorrências da proteção civil</h3>${kinds.size ? `<ul>${[...kinds].sort((a, b) => b[1].length - a[1].length).map(([k, l]) => `<li><strong>${k}: ${l.length}</strong>, em ${[...new Set(l.map((o) => o.town))].sort((a, b) => a.localeCompare(b, "pt")).map(esc).join(", ")}</li>`).join("")}</ul>
    <details><summary>Lista das ${d.occurrences.length} ocorrências</summary><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Início</th><th>Tipo</th><th>Município</th></tr></thead><tbody>${d.occurrences.map((o) => `<tr><td>${when(o.start)}</td><td>${esc(o.type)}</td><td>${esc(o.town)}</td></tr>`).join("")}</tbody></table></div></details>`
    : "<p>Nenhuma no arquivo para este local e período.</p>"}<p class="muted">Só perigos naturais. A leitura é feita cerca de uma vez por hora: podem faltar ocorrências curtas. Uma ocorrência é um pedido de socorro, nem sempre com causa meteorológica. Fonte: ANEPC.${d.partialOccurrences ? " O arquivo começou às 14:53 de 29 de dezembro de 2026: das anteriores, só inclui as que ainda estavam abertas." : ""}</p></section>`;
}

/** Residents of some municipalities. Null when one is missing: a sum with gaps would mislead. */
export function peopleOf(rows, codes) {
  const by = new Map((rows ?? []).map((r) => [r.code, r])), list = codes.map((c) => by.get(c));
  return list.length && list.every(Boolean) ? { count: list.reduce((a, r) => a + +r.residents, 0), year: list[0].year } : null;
}

/** IPMA's values for the municipality. A rate that cannot happen gives away a broken gauge nearby. */
export const RATE_LIMIT = 300, FIRST_MUNICIPAL = "2026-12-09";
export const parseMunicipal = (text) => parseCsv(text).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "date" || k === "code" ? v : v === "" ? null : +v])));
export function municipalHtml(rows, name) {
  if (!rows?.length) return "";
  const f = (v) => fmtColumn(v), bad = rows.some((r) => r.rate_max > RATE_LIMIT);
  return `<section><h3>Estimativa do IPMA para o município</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats"><thead><tr><th>Dia</th><th class="n">Chuva média, mm</th><th class="n">Chuva máxima num ponto, mm</th><th class="n">Mínima, °C</th><th class="n">Média, °C</th><th class="n">Máxima, °C</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${short(r.date)}</td>${[r.rain, r.rain_max].map((v) => `<td class="n">${f(v)}${r.rate_max > RATE_LIMIT ? " ?" : ""}</td>`).join("")}${[r.tmin, r.tmean, r.tmax].map((v) => `<td class="n">${f(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    ${bad ? "<p><strong>A chuva marcada com ? é duvidosa.</strong> O IPMA indica uma intensidade impossível, provavelmente por avaria de uma estação próxima.</p>" : ""}<p class="muted">Não é uma medição em ${esc(name)}: o IPMA calcula estes valores a partir das estações próximas. Uma chuva forte e localizada entre estações não aparece.</p></section>`;
}

/** The values of the tables: network, station, variable, unit, day, value and doubt. */
export function valuesOf(d) {
  const out = [];
  for (const source of ["ipma", "snirh"]) for (const variable of Object.keys(SHIFT)) {
    const from = plus(d.from, source === "snirh" ? SHIFT[variable] : 0), name = { rain: "chuva", wind_max: source === "ipma" ? "vento medio, hora mais forte" : "vento maximo", tmin: "temperatura minima", tmax: "temperatura maxima" }[variable];
    for (const r of d[source]?.[variable] ?? []) r.values.forEach((v, i) => { if (v !== null) out.push([source.toUpperCase(), d.names.get(r.id)?.name ?? r.id, name, UNIT[variable], plus(from, i), +v.toFixed(1), r.doubt ? "sim" : ""]); });
  }
  return out;
}
export const csvOf = (d) => toCsv(["rede", "estacao", "variavel", "unidade", "data", "valor", "duvidoso"].map((n, i) => [n, (r) => r[i]]), valuesOf(d));
