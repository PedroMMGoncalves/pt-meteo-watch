// Archive page: list of warning episodes, one sheet for each, monthly report and comparisons.
// It only reads files made in the archive runs. The waves of a sea state warning come from
// Open-Meteo when its sheet is opened.
import * as x from "./episodes.js";
import * as st from "./stats.js";
import * as hs from "./history.js";
import * as ev from "./event.js";
import * as sr from "./storms.js";
import * as sx from "./stations.js";
import * as mt from "./metar.js";
import * as dv from "./dayview.js";
import * as cv from "./compareview.js";
import * as cl from "./climate.js";
import * as csv from "./export.js";
import * as fo from "./force.js";
import * as rk from "./rank.js";
import * as se from "./season.js";
import * as rv from "./reservoirs.js";
import { longRecord, NETS, towns as townNames } from "./networks.js";
import { chart, parseTable } from "./series.js";
import { AREAS, areaName, clock, esc, fmt, fmtColumn, HOUR, LEVEL_NAME, LEVELS, local, regionOf, typeName } from "./model.js";
import { get } from "./satellite.js";
import { ready } from "./ready.js";
import { keepLettering } from "./lettering.js";
import { areasOf, clean } from "./place.js";

const ARCHIVE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/main/data/";
const HISTORY = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/history/";
const ICON = { "agitação marítima": "sea", "precipitação": "rain", "vento": "wind", "trovoada": "storm", "neve": "snow", "nevoeiro": "fog", "tempo quente": "hot", "tempo frio": "cold" };
const SEA = "agitação marítima";
const view = document.getElementById("view"), nav = [...document.querySelectorAll("nav a")], sub = document.getElementById("sub");
const kept = new Map();
let turn = 0; // a slow answer must not replace a newer view

/** A file of the archive, read again after 10 min; null when it does not exist yet. */
function read(path, parse, from = ARCHIVE) {
  if (!(Date.now() - kept.get(path)?.at < 600e3)) {
    kept.set(path, { at: Date.now(), answer: get(from + path, { cache: "no-cache" }).then(async (r) => parse(await r.text()))
      .catch((e) => { if (e.status === 404) return null; kept.delete(path); throw e; }) });
  }
  return kept.get(path).answer;
}
const table = (path) => read(`episodes/${path}.csv`, x.parseTable).then((r) => r ?? []);
const json = (path) => read(path, JSON.parse);
const link = (path, text) => `<a href="${ARCHIVE}${path}">${text}</a>`;
const chip = (level, on = true) => `<span class="chip ${level}${on ? " on" : ""}">${LEVEL_NAME[level]}</span>`;
const glyph = (type, level, key) => `<span class="glyph ${ICON[type.toLowerCase()] ?? "other"} ${level} ${key}" aria-hidden="true"></span>`;
const heading = (text) => `<h2 id="h-view" tabindex="-1">${text}</h2>`;
const upper = (s) => s[0].toUpperCase() + s.slice(1);
const months = (list, chosen, label) => `<div class="pickmonth"><label for="month">${label}</label>
  <select id="month">${list.map((m) => `<option value="${m}"${m === chosen ? " selected" : ""}>${upper(x.monthName(m))}</option>`).join("")}</select></div>`;

// ----------------------------------------------------------------------- list

async function list(index, { month }, now) {
  const all = Object.keys(index.months).sort().reverse(), current = new Date(now).toISOString().slice(0, 7);
  const options = [...new Set([...all, ...x.monthsSince(index, now)])].sort().reverse();
  // The newest month that has already begun, so that the page does not open in the future
  const chosen = options.includes(month) ? month : all.find((m) => m <= current) ?? current;
  const [episodes, versions] = await Promise.all([table(chosen), table(`versions/${chosen}`)]);
  const checked = Date.parse(index.last_check);
  const groups = x.groupEpisodes(episodes).map((g) => {
    const rows = g.episodes.map((e) => ({ e, s: x.stateOf(e, x.versionsOf(versions, e.id), now, checked) }));
    const key = ["on", "future"].find((k) => rows.some((r) => r.s.key === k)) ?? "past";
    return `<section><div class="grouphead">${glyph(g.type, g.level, key === "future" ? "future" : "")}
      <h3>${esc(typeName(g.type))}, a partir de ${x.dayOf(g.start)}</h3></div>
      <ul class="eps">${rows.map(({ e, s }) => `<li><a href="#episodio=${esc(e.id)}"><span>${esc(areaName(e.area))}</span>${chip(e.level_max, s.key === "on")}
        <span class="period">${x.span(e.start_last, e.end_last)}</span><span class="state">${s.text}</span></a></li>`).join("")}</ul></section>`;
  });
  return `${heading("Episódios de aviso")}
    <p class="muted">Um episódio reúne os avisos de um fenómeno numa área, desde a primeira deteção pelo arquivo. A cor indica o nível mais alto publicado, mesmo que não tenha chegado a entrar em vigor.</p>
    ${months(options, chosen, "Início do aviso em")}
    ${groups.join("") || `<section><p>Sem avisos com início previsto em ${x.monthName(chosen)}, até à última verificação do arquivo.</p></section>`}
    ${episodes.length ? `<p class="caption">Dados: ${link(`episodes/${chosen}.csv`, "episódios")}, ${link(`episodes/versions/${chosen}.csv`, "versões")} e ${link(`episodes/measured/${chosen}.csv`, "estações")} (CSV).</p>` : ""}`;
}

// ---------------------------------------------------------------------- sheet

function track(segments, a, b, now) {
  const at = (t) => (100 * (Math.min(b, Math.max(a, t)) - a)) / (b - a);
  return `<div class="track" aria-hidden="true">${segments.map((s) => `<i class="${s.level}" style="left:${at(s.start)}%;width:${at(s.end) - at(s.start)}%"></i>`).join("")}
    ${midnights(a, b).map((t) => `<u style="left:${at(t)}%"></u>`).join("")}${now > a && now < b ? `<u class="now" style="left:${at(now)}%"></u>` : ""}</div>`;
}
function midnights(a, b) {
  const out = [];
  for (let t = Math.ceil(a / HOUR) * HOUR; t < b; t += HOUR) if (clock(t) === "00:00") out.push(t);
  return out;
}

function versionsHtml(versions, e, now) {
  const all = versions.flatMap((v) => v.segments);
  const a = Math.min(...all.map((s) => s.start)), b = Math.max(...all.map((s) => s.end)), at = (t) => (100 * (t - a)) / (b - a);
  let days = midnights(a, b);
  const step = Math.ceil(days.length / 4);
  days = days.filter((t, i) => i % step === 0 && at(t) < 85);
  const item = (v, i) => {
    const seen = v.before ? `Vista ${x.when(v.seen)}; não estava na verificação de ${x.when(v.before)}` : `Já publicada na primeira verificação do arquivo, ${x.when(v.seen)}`;
    const texts = [...new Map(v.segments.map((s) => [s.text, s])).values()].filter((s) => s.text);
    if (!v.segments.length) return `<li><strong>Retirado.</strong> <span class="muted">Já não estava publicado ${x.when(v.seen)}${v.before ? `; ainda estava ${x.when(v.before)}` : ""}.</span></li>`;
    return `<li><strong>${i ? x.changeText(v.change) : "Primeira versão"}.</strong> <span class="muted">${seen}.</span>
      <ul class="segs">${v.segments.map((s) => `<li>${chip(s.level)} ${x.span(s.start, s.end)}</li>`).join("")}</ul>${track(v.segments, a, b, now)}
      ${texts.length ? `<details><summary>Texto do IPMA</summary>${texts.map((s) => `<p>${texts.length > 1 ? `<strong>${upper(LEVEL_NAME[s.level])}:</strong> ` : ""}${esc(s.text)}</p>`).join("")}</details>` : ""}</li>`;
  };
  return `<ol class="versions">${versions.map(item).join("")}</ol>
    <div class="axisline" aria-hidden="true">${days.map((t) => `<span style="left:${at(t)}%">${x.dayOf(t)}</span>`).join("")}</div>
    ${now > a && now < b ? '<p class="caption muted">Traço vertical mais grosso: agora.</p>' : ""}`;
}

function measuredHtml(rows, e, state, now) {
  const { list: values, note, verdict } = x.measuredOf(rows, e);
  if (e.outcome === "withdrawn" && state.text === "Retirado antes de começar") return "<p>O aviso foi retirado antes de começar, por isso não há período para comparar.</p>";
  if (state.key === "future") return `<p>O aviso ainda não começou. Os valores das estações aparecem aqui depois do início.</p>${note ? `<p class="muted">${note}</p>` : ""}`;
  if (!values.length) return `<p>${ICON[e.type.toLowerCase()] === "fog" ? note : state.key === "on" ? "Ainda não há observações deste período no arquivo. São lidas de 6 em 6 horas." : "Sem observações deste período no arquivo."}</p>`;
  const through = Math.max(...values.map((r) => r.through));
  const partial = through < e.end_last - HOUR && e.outcome !== "withdrawn" ? ` Valores até ${x.when(through)}.` : "";
  return `${verdict ? `<p><strong>${verdict.text}${verdict.key === "none" && state.key === "on" ? ", até agora" : ""}.</strong>${verdict.key === "none" ? " Pode ter ocorrido entre estações, onde não há medições." : ""}</p>` : ""}
    <div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Máximo ou mínimo numa estação</th><th>Valor</th><th>Onde e quando</th><th>Dados</th></tr></thead>
    <tbody>${values.map((r) => `<tr><td>${r.name}</td><td>${r.value === null ? "sem valores" : `<strong>${fmt(r.value)}\u00a0${r.unit}</strong>`}</td>
      <td>${r.value === null ? "" : `${esc(r.station)}, hora até ${x.when(r.time)}`}</td><td>${r.expected ? x.coverage(r) : "sem estações"}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">${partial} O máximo de uma estação pode ser inferior ao máximo da área. Só é considerado o período em que o aviso esteve em vigor. ${note}</p>`;
}

function wavesChart({ rows, max }, a, b, now, width) {
  const W = Math.max(280, Math.min(width, 900)), H = 190, L = 34, B = 24, top = Math.ceil(max.height + 1);
  const from = rows[0].t, to = rows.at(-1).t, X = (t) => L + ((W - L - 8) * (t - from)) / (to - from), Y = (v) => H - B - ((H - B - 8) * v) / top;
  const path = (part) => part.map((r, i) => `${i ? "L" : "M"}${X(r.t).toFixed(1)} ${Y(r.height).toFixed(1)}`).join("");
  const past = rows.filter((r) => r.t <= now), later = rows.filter((r) => r.t >= now - HOUR);
  const step = top > 8 ? 4 : 2, ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const days = midnights(from, to).filter((t) => X(t) < W - 60);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Altura significativa das ondas no modelo, de ${x.when(from)} a ${x.when(to)}. Máximo ${fmt(max.height)} metros, ${x.when(max.t)}.">
    <rect class="during" x="${X(Math.max(a, from))}" y="8" width="${X(Math.min(b, to)) - X(Math.max(a, from))}" height="${H - B - 8}"/>
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - 8}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 5}" y="${Y(v) + 4}" text-anchor="end">${v}${v ? "" : " m"}</text>`).join("")}
    ${days.map((t) => `<line class="grid" x1="${X(t)}" x2="${X(t)}" y1="8" y2="${H - B + 6}"/><text x="${X(t) + 4}" y="${H - 6}">${x.dayOf(t)}</text>`).join("")}
    ${past.length > 1 ? `<path class="line" d="${path(past)}"/>` : ""}${later.length > 1 ? `<path class="line later" d="${path(later)}"/>` : ""}
    ${now > from && now < to ? `<line class="hair" x1="${X(now)}" x2="${X(now)}" y1="8" y2="${H - B}"/>` : ""}</svg>`;
}

async function waves(e, mine) {
  const a = Math.min(e.start_first, e.start_last), b = e.end_last, now = Date.now();
  const [lat, lon] = x.SEA[e.area], place = `${fmt(lat, 2)} °N, ${fmt(-lon, 2)} °O`;
  let html;
  try {
    const data = x.parseWaves(await (await get(x.wavesUrl(e.area, a, b))).json(), a, b);
    if (mine !== turn) return;
    const box = document.getElementById("waves"), future = data.max.t > now;
    html = `<p>Máximo no período do aviso: <strong>${fmt(data.max.height)} m</strong> de altura significativa${data.max.period ? `, período de pico de ${fmt(data.max.period, 0)} s` : ""}, ${x.when(data.max.t)}${future ? " (previsto)" : ""}.</p>
      ${wavesChart(data, a, b, now, box.clientWidth)}
      <p class="muted">${now < a ? "Tudo previsão. " : now < data.rows.at(-1).t ? "Linha contínua: horas já passadas. Tracejado: previsão. " : ""}Fundo sombreado: período do aviso.</p>
      <details><summary>Valores de 3 em 3 horas</summary><table><thead><tr><th>Hora</th><th class="n">Altura (m)</th><th class="n">Período de pico (s)</th></tr></thead>
      <tbody>${data.rows.filter((r) => (r.t / HOUR) % 3 === 0).map((r) => `<tr><td>${x.when(r.t)}</td><td class="n">${fmt(r.height)}</td><td class="n">${fmt(r.period, 0)}</td></tr>`).join("")}</tbody></table></details>`;
  } catch (error) {
    console.error(error);
    html = "<p>Não foi possível ler as ondas do modelo para este período.</p>";
  }
  if (mine !== turn) return;
  document.getElementById("waves").innerHTML = `${html}<p class="muted">Modelo ECMWF WAM. Não é uma medição nem um produto do IPMA. Valores de um ponto ao largo (${place}), numa grelha de 0,25°: na costa as ondas são diferentes.</p>`;
}

async function sheet(index, { id, month }, now, mine) {
  const [episodes, versionRows, measured] = await Promise.all([table(month), table(`versions/${month}`), table(`measured/${month}`)]);
  const e = episodes.find((k) => k.id === id);
  if (!e) return `${heading("Episódio não encontrado")}<p>Este endereço não corresponde a um episódio do arquivo. <a href="#mes=${month}">Ver os episódios de ${x.monthName(month)}</a>.</p>`;
  const versions = x.versionsOf(versionRows, id), state = x.stateOf(e, versions, now, Date.parse(index.last_check));
  const sea = e.type.toLowerCase() === SEA && x.SEA[e.area];
  // A warning of the same event can start in the month before or after
  const near = Object.keys(index.months).filter((m) => m !== month && (x.nextMonth(m) === month || x.nextMonth(month) === m));
  const all = [episodes, ...(await Promise.all(near.map((m) => table(m).catch(() => []))))].flat();
  const others = all.filter((k) => k !== e && k.type === e.type && k.start_first < e.end_last && k.end_last > e.start_first).sort((a, b) => x.areaOrder(a.area, b.area));
  const lead = e.level_max !== e.level_first ? `<dt>Nível ${LEVEL_NAME[e.level_max]}</dt><dd>Detetado pela primeira vez ${x.when(e.max_seen)}. ${x.leadText(e.max_lead_min_h, e.max_lead_max_h).replace("do início", `do início previsto para esse nível`)}</dd>` : "";
  const held = Object.keys(LEVELS).filter((l) => +e[`hours_${l}`] > 0).map((l) => `${fmt(+e[`hours_${l}`])} h em ${LEVEL_NAME[l]}`).join(", ");
  if (sea) setTimeout(() => mine === turn && waves(e, mine));
  return `<div class="grouphead">${glyph(e.type, e.level_max, state.key === "future" ? "future" : "")}<div>${heading(`${esc(typeName(e.type))}, ${esc(areaName(e.area))}`)}</div></div>
    <p>${x.span(e.start_last, e.end_last)} (${[...new Set([e.start_last, e.end_last].map((t) => local(t).date.slice(0, 4)))].join("/")}). <strong>${state.text}.</strong> ${state.note}
    ${e.merged_into ? `<a href="#episodio=${esc(e.merged_into)}">Ver o episódio em que continua</a>.` : ""}</p>
    <section><h3>Resumo</h3><dl class="facts">
      <dt>Nível mais alto publicado</dt><dd>${chip(e.level_max)}</dd>
      <dt>Primeira deteção</dt><dd>${x.when(e.first_seen)}. ${x.leadText(e.lead_min_h, e.lead_max_h)}</dd>${lead}
      ${held ? `<dt>Tempo em vigor</dt><dd>${held}</dd>` : ""}</dl>
      <p class="muted">O arquivo verifica os avisos cerca de uma vez por hora, com falhas ocasionais. A hora de emissão pelo IPMA não é conhecida.</p></section>
    <section><h3>Versões do aviso</h3>${versionsHtml(versions, e, now)}</section>
    <section><h3>Medido nas estações</h3>${measuredHtml(measured, e, state, now)}</section>
    ${sea ? '<section><h3>Ondas no modelo</h3><div id="waves"><p class="muted">A ler o modelo…</p></div></section>' : ""}
    ${others.length ? `<section class="others-box"><h3>Outras áreas com o mesmo fenómeno neste período</h3><ul class="others">${others.map((k) => `<li><a href="#episodio=${esc(k.id)}">${esc(areaName(k.area))}, ${LEVEL_NAME[k.level_max]}</a></li>`).join("")}</ul></section>` : ""}
    <p class="caption"><button type="button" class="print">Imprimir esta ficha</button> <a href="${ev.link(e.area, local(e.start_last).date, local(e.end_last - 1).date)}">Relatório do evento, com todas as medições</a></p>`;
}

// -------------------------------------------------------- hours under warning

async function hoursView(index, { period, type }, now) {
  const all = x.monthsSince(index, now), years = [...new Set(all.map((m) => m.slice(0, 4)))], chosen = all.includes(period) || years.includes(period) ? period : all[0];
  const rows = (await readAll(all.filter((m) => m.startsWith(chosen)).map((m) => `episodes/hours/${m}.csv`), fo.parseHours)).flatMap((r) => r ?? []);
  const types = fo.typesOf(rows), kind = types.includes(type) ? type : "", list = fo.byArea(rows, kind), name = (p) => (p.length === 4 ? `Ano de ${p}` : upper(x.monthName(p))), first = Date.parse(index.first_check);
  return `${heading("Horas sob aviso")}<p class="muted">Tempo em que cada local esteve sob aviso do IPMA.</p>
    <div class="statbar"><label>Período<select id="hoursperiod">${[...all, ...years].map((p) => `<option value="${p}"${p === chosen ? " selected" : ""}>${name(p)}</option>`).join("")}</select></label>
      <label>Fenómeno<select id="hourstype"><option value="">Todos</option>${types.map((t) => `<option value="${esc(t)}"${t === kind ? " selected" : ""}>${esc(typeName(t))}</option>`).join("")}</select></label></div>
    <section><h3>${name(chosen)}${kind ? `, ${esc(typeName(kind)).toLowerCase()}` : ""}</h3>${new Date(first).toISOString().startsWith(chosen) ? `<p><strong>Incompleto.</strong> O arquivo de avisos começou a ${x.longDay(first)}.</p>` : ""}
      ${list.length ? `${csv.box([{ label: "Horas sob aviso", name: csv.fileName("horas-sob-aviso", chosen, kind), make: () => fo.csvOf(list, kind) }])}${fo.tableHtml(list)}${fo.notesHtml(list)}` : "<p>Sem horas de aviso neste período.</p>"}</section>`;
}

// --------------------------------------------------------------------- report

async function report(index, { month }, now) {
  const made = (await json("reports/index.json"))?.months ?? [], options = x.monthsSince(index, now);
  const chosen = month ?? made.at(-1) ?? options[0], head = `${heading("Relatório mensal")}${months([...new Set([chosen, ...options])].sort().reverse(), chosen, "Mês")}`;
  const r = made.includes(chosen) ? await json(`reports/${chosen}.json`) : null;
  if (!r) return `${head}<section><p>${x.noReport(chosen, index, now)}</p>${made.length ? "" : `<p class="muted">Só há relatórios dos meses acompanhados desde o primeiro dia.</p>`}</section>`;
  const k = r.archive, rows = r.warnings.sort((a, b) => a.type.localeCompare(b.type) || x.areaOrder(a.area, b.area));
  const n = (v) => `<td class="n">${v ? fmt(v) : "–"}</td>`;
  const kinds = [...new Set(r.extremes.map((e) => e.metric))];
  return `${head}
    <section><h3>Cobertura do arquivo neste mês</h3><dl class="facts">
      <dt>Avisos</dt><dd>${k.checks} verificações. ${fmt((100 * k.hours_confirmed) / k.hours, 0)} % das ${k.hours} horas têm uma verificação nas 3 h anteriores. Maior intervalo sem verificação: ${fmt(k.longest_gap_h)} h, a partir de ${x.when(Date.parse(k.longest_gap_from))}.</dd>
      <dt>Estações</dt><dd>${k.stations} estações. Valores horários presentes: temperatura ${fmt(k.temp_pct, 0)} %, chuva ${fmt(k.rain_pct, 0)} %, vento ${fmt(k.wind_pct, 0)} %. Horas sem qualquer estação: ${k.hours_without_data}.</dd></dl></section>
    <section><h3>Horas sob aviso e alterações</h3>${rows.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table>
      <thead><tr><th>Fenómeno e área</th><th class="n">Amarelo (h)</th><th class="n">Laranja (h)</th><th class="n">Vermelho (h)</th><th class="n">Episódios</th><th class="n">Subidas</th><th class="n">Descidas</th><th class="n">Período alterado</th><th class="n">Retirados</th></tr></thead>
      <tbody>${rows.map((w) => `<tr><td>${esc(typeName(w.type))}, ${esc(areaName(w.area))}</td>${[w.hours_yellow, w.hours_orange, w.hours_red, w.episodes, w.raised, w.lowered, w.period_changes, w.withdrawn].map(n).join("")}</tr>`).join("")}</tbody></table></div>
      ${rows.some((w) => w.hours_unconfirmed) ? `<p>${fmt(rows.reduce((s, w) => s + w.hours_unconfirmed, 0))} destas horas são posteriores em mais de 3 h à última verificação: os avisos podem ter mudado.</p>` : ""}` : "<p>Sem avisos em vigor neste mês.</p>"}
      <p class="muted">Áreas de norte para sul, seguidas das ilhas. Mais horas de aviso não significam pior tempo: os critérios variam com a área e o fenómeno.</p></section>
    <section><h3>Extremos nas estações</h3>${kinds.length ? kinds.map((m) => `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="best"><caption>${x.METRIC[m]}</caption><thead class="vh"><tr><th>Valor</th><th>Estação</th><th>Quando</th></tr></thead><tbody>${r.extremes.filter((e) => e.metric === m).map((e) =>
    `<tr><td><strong>${fmt(e.value)} ${e.unit}</strong></td><td>${esc(e.station)}${e.area ? ` (${esc(areaName(e.area))})` : ""}</td><td>${m === "rain_day" ? x.dayOf(Date.parse(e.time)) : `hora até ${x.when(Date.parse(e.time))}`}</td></tr>`).join("")}</tbody></table></div>`).join("") : "<p>Sem observações neste mês.</p>"}
      <p class="muted">Valores sem controlo de qualidade documentado. Temperatura e vento são médias horárias. São indicadas as cinco estações com os valores mais extremos.</p></section>
    <p class="caption">Mês em horas UTC. Dados: ${link(`reports/${chosen}-warnings.csv`, "avisos")}, ${link(`reports/${chosen}-extremes.csv`, "extremos")} e ${link(`reports/${chosen}-archive.csv`, "arquivo")} (CSV).</p>
    <p class="caption"><button type="button" class="print">Imprimir este relatório</button></p>`;
}

// ---------------------------------------------------------------- comparisons

const VARIABLE = { temp: ["Temperatura", "°C"], wind: ["Vento médio", "km/h"], rain: ["Chuva em 24 h", "mm"] };
const signed = (v) => (v > 0 ? "+" : "") + fmt(v);
function modelHtml(k, name) {
  const [title, unit] = VARIABLE[name], rain = name === "rain";
  if (!k?.results) return `<h3>${title}</h3><p>${x.missingDays(k ?? { days: 0, days_needed: rain ? 182 : 30 })}</p>`;
  return `<h3>${title}</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Previsão feita</th>${rain ? '<th class="n">Média medida</th><th class="n">Média prevista</th>' : '<th class="n">Erro médio absoluto</th><th class="n">Desvio médio</th>'}<th class="n">${rain ? "Dias por estação" : "Horas por estação"}</th></tr></thead>
    <tbody>${k.results.map((r) => `<tr><td>${r.lead_days} ${r.lead_days === 1 ? "dia" : "dias"} antes</td>${rain ? `<td class="n">${fmt(r.mean_measured)} ${unit}</td><td class="n">${fmt(r.mean_measured + r.bias)} ${unit}</td>` : `<td class="n">${fmt(r.mae)} ${unit}</td><td class="n">${signed(r.bias)} ${unit}</td>`}<td class="n">${fmt(r.n, 0)}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">${k.days} dias, de ${x.longDay(Date.parse(k.first))} a ${x.longDay(Date.parse(k.last))}.${rain ? " Resumo descritivo: a média não mostra os erros de local nem de hora." : " Desvio positivo: o modelo prevê mais do que foi medido."}</p>`;
}
const RESULT = [["red", "Critério vermelho atingido numa estação"], ["orange", "Critério laranja atingido numa estação"], ["yellow", "Critério amarelo atingido numa estação"],
  ["none", "Não observado nas estações"], ["insufficient", "Dados insuficientes"]];
function warningsHtml(k, name, title) {
  const r = k.results[name], used = Object.keys(LEVELS).filter((l) => l !== "green" && Object.values(r.episodes[l]).some(Boolean)), w = r.area_days_without_warning;
  return `<h3>${title}</h3>${used.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Episódios, por área</th>${used.map((l) => `<th class="n">Aviso ${LEVEL_NAME[l]}</th>`).join("")}</tr></thead>
    <tbody>${RESULT.map(([key, text]) => `<tr><td>${text}</td>${used.map((l) => `<td class="n">${r.episodes[l][key] || "–"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p>Estes episódios pertencem a ${r.situations} ${r.situations === 1 ? "período" : "períodos"} de avisos sem interrupção. Áreas vizinhas com o mesmo tempo não são casos independentes.</p>` : "<p>Ainda sem episódios terminados.</p>"}
    <p>Critério atingido numa estação sem aviso em vigor, em dias por área: amarelo ${w.yellow}, laranja ${w.orange}, vermelho ${w.red}.</p>`;
}

async function compare() {
  const s = await json("comparison/summary.json");
  return `${heading("Avisos, previsão e estações")}
    <section><h3>Avisos de chuva (nos Açores, também de vento) e valores medidos</h3>
      ${s?.warnings.results ? `${warningsHtml(s.warnings, "precipitacao", "Chuva (1 h e 6 h)")}${warningsHtml(s.warnings, "vento", "Vento médio nos Açores")}
        <p class="muted">${s.warnings.days} dias com avisos verificados e estações.</p>` : `<p>${x.missingDays(s?.warnings ?? { days: 0, days_needed: 182 })}</p><p class="muted">O resumo só estará disponível no fim de uma época de chuva. Até lá, a ficha de cada episódio de chuva terminado inclui a comparação.</p>`}
      <p class="muted">Uma estação é um ponto: chuva intensa entre estações não é medida. "Não observado nas estações" não significa que não tenha ocorrido. No continente e na Madeira, o vento não é comparado, porque o critério usa rajadas.</p></section>
    <section>${["temp", "wind", "rain"].map((v) => modelHtml(s?.model[v], v)).join("")}
      <p class="muted">Compara o modelo ICON, do Deutscher Wetterdienst, com as estações do IPMA. Não avalia as previsões nem os avisos do IPMA. O modelo dá um valor por célula de 6 a 13 km; a estação mede num ponto.</p></section>
    <p class="caption">Dados: ${link("comparison/days.csv", "dias")} e ${link("comparison/summary.json", "resumo")}.</p>`;
}

// ----------------------------------------------------------------- statistics

const KINDS = { day: "Dia", month: "Mês", year: "Ano" }, WHERE = { day: "days", month: "months", year: "years" };
const ORDER = Object.keys(AREAS);
const sort = { column: "temp", up: false };
const local$ = (path) => { if (!kept.has(path)) kept.set(path, get(path).then((r) => r.json()).catch((e) => { kept.delete(path); throw e; })); return kept.get(path); };
const statsLink = (period, area) => `#estatisticas=${period}&area=${area}`;

async function stats(_, { period, area }) {
  const index = await json("stats/index.json");
  if (!index?.days.length) return `${heading("Estatísticas")}<section><p>Ainda não há dias completos no arquivo.</p></section>`;
  const has = { day: index.days, month: index.months, year: index.years };
  let chosen = period ?? index.days.at(-1), note = "";
  const kind = st.kindOf(chosen);
  if (!has[kind].includes(chosen)) { note = `<p>Sem dados de ${st.periodName(chosen)}. Aparece o período mais próximo.</p>`; chosen = has[kind].findLast((p) => p <= chosen) ?? has[kind][0]; }
  const file = `${WHERE[kind]}/${kind === "day" ? `${chosen.slice(0, 4)}/` : ""}${chosen}`, areasFile = `areas/${kind === "day" ? chosen.slice(0, 7) : chosen.slice(0, 4)}`;
  const [rows, areas, list, features, normals, inside] = await Promise.all([read(`stats/${file}.csv`, st.parseRows), read(`stats/${areasFile}.csv`, st.parseRows), read("stats/stations.csv", st.parseStations),
    local$("data/areas.json"), local$("data/normals.json"), kind === "month" ? read(`stats/areas/${chosen}.csv`, st.parseRows) : null]);
  const stations = new Map(list.map((s) => [s.id, s])), kept = st.hoursOf(chosen, index.days) / 24, open = index.open.includes(chosen), all = st.daysIn(chosen), hours = (open ? kept : all) * 24;
  const row = areas?.find((r) => r.period === chosen && r.area === area), some = st.ranked(rows ?? [], stations, area, sort.column, sort.up).map((r) => ({ ...stations.get(r.idEstacao), ...r }));
  const near = { day: chosen, month: chosen.slice(0, 7), year: chosen.slice(0, 4) }, to = (k) => (has[k].includes(near[k]) ? near[k] : has[k].findLast((p) => p.startsWith(near[k])) ?? has[k].at(-1));
  const steps = kind === "day" ? [] : st.steps((kind === "month" ? inside : areas)?.filter((r) => r.area === area) ?? [], chosen, index.days);
  const evolution = ["temp", "rain", "wind"].map((c) => [c, st.slots(steps, c)]).filter(([, l]) => l.filter((s) => s.measured).length > 1);
  const others = (areas ?? []).filter((r) => r.period === chosen && r.area.length === 3 && (!(area in st.REGIONS) || regionOf(r.area) === area)).sort((a, b) => ORDER.indexOf(a.area) - ORDER.indexOf(b.area));
  const v = (n) => (n === null ? "–" : fmtColumn(n));
  return `${heading("Estatísticas por dia, mês ou ano")}
    <p class="muted">Médias, extremos e chuva medidos pelas estações do IPMA, depois do controlo de qualidade desta página. Dias em horas UTC, desde 28 de dezembro de 2026.</p>
    <div class="statbar"><div class="kinds" role="group" aria-label="Período">${Object.entries(KINDS).map(([k, n]) => `<a href="${statsLink(to(k), area)}"${k === kind ? ' aria-current="true"' : ""}>${n}</a>`).join("")}</div>
      <label>${{ day: "Dia", month: "Mês", year: "Ano" }[kind]}<select id="period">${[...has[kind]].reverse().map((p) => `<option value="${p}"${p === chosen ? " selected" : ""}>${upper(st.periodName(p))}</option>`).join("")}</select></label>
      <label>Local<select id="statarea">${st.areaOptions(area)}</select></label></div>${note}
    <section><h3>${st.placeName(area)}, ${st.periodName(chosen)}</h3>
      ${open ? `<p><strong>Provisório.</strong> ${kind === "day" ? "Os valores deste dia ainda podem ser completados ou alterados." : `Conta ${kept} ${kept === 1 ? "dia" : "dias"} com dados até agora.`}</p>` : kept < all ? `<p><strong>Incompleto.</strong> Só há dados de ${kept} dos ${all} dias. A chuva e os extremos referem-se só a esses dias.</p>` : ""}
      ${row ? st.cards(row, stations, kind === "day" ? "horas insuficientes" : "dias insuficientes para uma média") : "<p>Sem estações com dados neste local e período.</p>"}
      <p class="muted">É a média das estações, não do território: a distribuição das estações não é uniforme. A mínima e a máxima resultam de médias horárias: os extremos reais são mais acentuados.</p></section>
    ${evolution.length ? `<section><h3>Evolução</h3><div class="duo">${evolution.map(([c, l]) => `<div><h4>${st.COLUMNS[c][0]}, ${st.COLUMNS[c][1]}</h4>${chart(l, c, st.COLUMNS[c][0])}</div>`).join("")}</div></section>` : ""}
    <section><h3>Estações</h3>${some.length ? csv.box([excel(`${st.placeName(area)}, ${st.periodName(chosen)}`, csv.bookName("ipma", st.placeName(area), chosen), async (book) => book.periodBook({ title: `${st.placeName(area)}, ${st.periodName(chosen)}`, rows: some, townOf: await townOf(), url: location.href })), { label: `${st.placeName(area)}, ${st.periodName(chosen)}`, name: csv.fileName("ipma", st.placeName(area), chosen), make: async () => csv.periodCsv(some, chosen, await townOf(), areaName) }]) : ""}<div class="statbar"><label>Mostrar no mapa<select id="column">${Object.entries(st.COLUMNS).map(([k, [n]]) => `<option value="${k}"${k === sort.column ? " selected" : ""}>${n}</option>`).join("")}</select></label></div>
      ${some.length ? `${st.map(some, area, sort.column, kind, features.features)}${st.table(some, { period: chosen, ...sort, hours, normals })}
      <p class="muted">Selecione o nome de uma coluna para ordenar. O sinal ≥ indica horas em falta: o valor é um mínimo.${some.some((r) => st.anomaly(r, chosen, normals) !== null) ? " Valor habitual: normais do IPMA de 1991-2020, disponíveis para 24 estações." : ""}</p>` : "<p>Sem estações com dados.</p>"}</section>
    ${others.length > 1 ? `<section><h3>Por distrito e ilha</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Local</th><th class="n">Média, °C</th><th class="n">Mínima, °C</th><th class="n">Máxima, °C</th><th class="n">Chuva média, mm</th><th class="n">Vento médio, km/h</th><th class="n">Estações</th></tr></thead>
      <tbody>${others.map((r) => `<tr><td><a href="${statsLink(chosen, r.area)}">${esc(areaName(r.area))}</a></td>${[r.temp, r.tmin, r.tmax, r.rain, r.wind].map((n) => `<td class="n">${v(n)}</td>`).join("")}<td class="n">${fmt(r.stations, 0)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
    <p class="caption">Dados: ${link(`stats/${file}.csv`, "estações")} e ${link(`stats/${areasFile}.csv`, "locais")} (CSV). Nestes ficheiros o vento está em m/s.</p>`;
}

/** Municipality of each station. The lists work without it. */
const townOf = () => Promise.all([local$("data/places.json"), local$("data/towns.json")]).then((a) => townNames(...a)).catch((e) => { console.error(e); return () => ""; });
async function stationsView(_, { area, net }) {
  const [town, today, old, features] = await Promise.all([townOf(), read("stats/stations.csv", st.parseStations), read("stations.csv", hs.parseRows, HISTORY).catch((e) => { console.error(e); return null; }), local$("data/areas.json")]);
  const all = sx.join(today ?? [], old ?? [], st.silent(today ?? [])), place = st.placeName(area);
  // What is in the list when the button is pressed, also after a search
  const text = () => view.querySelector("#stationfind")?.value.trim() ?? "", now$ = () => sx.matching(sx.listed(all, { area, net }, features.features), text(), town);
  const titleNow = () => { const names = new Set(now$().map(town)); return !text() ? place : names.size === 1 && !names.has("") ? [...names][0] : `${place}, "${text()}"`; };
  return `${heading("Estatísticas por estação")}<p class="muted">Escolha uma estação no mapa, na lista ou pelo nome. A ficha tem médias, extremos e valores por dia, mês e ano, e permite guardá-los em Excel ou CSV.</p>
    ${csv.box([excel("Meses e anos das estações da lista", () => csv.bookName("estacoes", net === "T" ? "" : NETS[net], titleNow()), (book) => placeFile(book, now$(), old ?? [], town, titleNow())),
    { label: "Lista de estações", name: () => csv.fileName("estacoes", net === "T" ? "" : NETS[net], titleNow()), make: () => csv.stationsCsv(now$(), town, (a) => (a ? areaName(a) : "")) }], `Os ficheiros têm as estações da lista em baixo, com o local, a rede e a procura escolhidos. O Excel leva ${MOST} estações, no máximo. Os valores diários estão na ficha de cada estação.`)}
    ${sx.listHtml(all, { area, net }, features.features, town)}
    ${old ? "" : "<p>Não foi possível ler a lista do SNIRH e das séries longas.</p>"}
    <p class="caption">Listas: ${link("stats/stations.csv", "IPMA")} e <a href="${HISTORY}stations.csv">SNIRH e séries longas</a> (CSV). Fontes: IPMA; <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>; <a href="https://aviationweather.gov/">NOAA, Aviation Weather Center</a>.</p>`;
}
const calculated = () => read("normals.csv", cl.parseNormals, HISTORY).catch((e) => { console.error(e); return null; });
/** Address of the normals of a station, for its sheet; "" when it has none. */
const normalsOf = async (...ids) => {
  const [official, rows] = await Promise.all([local$("data/normals.json").catch(() => null), calculated()]);
  return ids.some((id) => official?.stations[id] || rows?.some((r) => r.id === id)) ? cl.link(ids[0]) : "";
};
/** Climate normals: the list, or one station. */
async function climateView(_, { id, ...to }) {
  const [town, official, rows, long, today, features] = await Promise.all([townOf(), local$("data/normals.json"), calculated(), read("stations.csv", hs.parseRows, HISTORY).catch(() => null), read("stats/stations.csv", st.parseStations).catch(() => null), local$("data/areas.json")]);
  const all = cl.join(official, rows ?? [], long ?? [], today ?? []), s = id && all.find((x) => x.id === id || x.long === id);
  if (id && !s) return `${heading("Sem normais")}<p>${rows && long ? "Esta estação não tem 24 dos 30 anos em nenhum dos períodos." : "Não foi possível ler as normais calculadas. Tente de novo mais tarde."} <a href="#normais">Ver todas as normais</a></p>`;
  const files = s ? { label: "Normais desta estação", name: csv.fileName("normais", s.name), make: () => csv.normalsCsv([s], cl.PERIODS, Object.keys(cl.MEASURES)) }
    : { label: `${st.placeName(to.area)}, ${to.period}, chuva e temperatura`, name: csv.fileName("normais", st.placeName(to.area), to.period), make: () => csv.normalsCsv(inList(), [to.period], Object.keys(cl.MEASURES)) };
  const inList = () => [...new Map(Object.keys(cl.MEASURES).flatMap((measure) => cl.listed(all, { ...to, measure }, features.features)).map((o) => [o.id, o])).values()];
  const whole = s ? null : excel(`${st.placeName(to.area)}, ${to.period}`, csv.bookName("normais", st.placeName(to.area), to.period), (book) => book.normalsBook({ title: `Normais, ${st.placeName(to.area)}, ${to.period}`, list: inList(), period: to.period, url: location.href }));
  return `${heading(s ? `Normais climatológicas, ${esc(s.name)}` : "Normais climatológicas")}${csv.box(whole && inList().length ? [whole, files] : [files], s ? "O ficheiro Excel com tudo está na página da estação." : "")}${s ? cl.stationHtml(s, to.period) : cl.listHtml(all, to, features.features, town)}
    ${rows && long ? "" : "<p>Não foi possível ler as normais calculadas. Só aparecem as do IPMA.</p>"}
    <p class="caption">Dados: <a href="${official.source}">normais do IPMA, 1991-2020</a> e <a href="${HISTORY}normals.csv">normais calculadas</a> (CSV). Fontes: IPMA; <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>.</p>`;
}
/** The hours of a month of IPMA are in one file for each day, with every station. */
async function hoursOf(month) {
  const days = [], today = new Date().toISOString().slice(0, 10);
  for (let d = `${month}-01`; d.startsWith(month) && d <= today; d = ev.plus(d, 1)) if (d >= "2026-12-27") days.push(d);
  const file = async (path) => { try { return await get(ARCHIVE + path); } catch (e) { if (e.status === 404) return null; throw e; } };
  const one = async (d) => {
    const done = await file(`stations/${d.slice(0, 4)}/${d}.csv.gz`);
    if (done) return new Response((await done.blob()).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return (await (await file(`stations/open/${d}.csv`))?.text()) ?? "";
  };
  const out = [];
  while (days.length) out.push(...await Promise.all(days.splice(0, 6).map(one)));
  return out.filter(Boolean);
}
const page$ = (hash) => new URL(hash, location.href).href;
const excel = (label, name, make) => ({ label, excel: true, name, make: async () => make(await import("./book.js")) });
/** Every normal, by station, for the workbooks. They are made without them when the files cannot be read. */
const allNormals = () => Promise.all([local$("data/normals.json"), calculated(), read("stations.csv", hs.parseRows, HISTORY), read("stats/stations.csv", st.parseStations)]).then(([a, b, c, d]) => cl.join(a, b ?? [], c ?? [], d ?? [])).catch((e) => { console.error(e); return []; });
const normalFor = (all, id) => all.find((s) => s.id === id || s.long === id) ?? null;
/** All that is kept of a station of IPMA. */
async function ipmaRecord(id) {
  const years = (await json("stats/index.json"))?.years ?? [], [periods, open, ...daily] = await Promise.all([read(`series/periods/${id}.csv`, parseTable), read("series/open.csv", parseTable), ...years.map((y) => read(`series/daily/${y}/${id}.csv`, parseTable))]);
  return { periods, record: sx.recordOf(daily.flatMap((d) => d ?? []), (open ?? []).filter((r) => r.idEstacao === id), periods ?? []) };
}
const top$ = (days, k, low) => days.filter((r) => (r[k] ?? null) !== null).reduce((a, r) => (!a || (low ? r[k] < a[k] : r[k] > a[k]) ? r : a), null);
const recordsOf = (days) => [["Dia com mais chuva", "rain", "mm"], ["Temperatura mais alta", "tmax", "°C"], ["Temperatura mais baixa", "tmin", "°C", true], ["Vento médio mais forte numa hora", "wind_max", "km/h"]].map(([name, k, unit, low]) => { const r = top$(days, k, low); return [name, r?.[k] ?? null, unit, r?.date]; });
const MOST = 120;
/** Months and years of the stations of the list, in one workbook. The long series of a station of IPMA is an entry of its own. */
async function placeFile(book, list, old, townOf, title) {
  if (!list.length) throw Object.assign(new Error("empty"), { say: "Nenhuma estação na lista." });
  if (list.length > MOST) throw Object.assign(new Error("too many"), { say: `São ${list.length} estações e cada ficheiro leva ${MOST}, no máximo. Escolha um distrito ou uma ilha, ou procure um município.` });
  const normals = await allNormals(), known = new Map(old.map((s) => [s.id, s])), out = [];
  const jobs = list.flatMap((s) => { const long = s.net === "I" && old.find((o) => o.now === s.id); return [{ s }, ...(long ? [{ s: { ...s, id: long.id, name: `${s.name}, série longa`, from: long.from.slice(0, 4), to: long.to.slice(0, 4), has: "" } }] : [])]; });
  const one = async ({ s }) => {
    const past = known.get(s.id), periods = s.net === "A" ? [] : past ? (await read(`months/${s.id}.csv`, hs.parseRows, HISTORY)) ?? [] : (await ipmaRecord(s.id)).record.periods;
    const has = s.has || ["rain", "temp"].filter((k) => past?.[`days_${k}`]).map((k) => ({ rain: "chuva", temp: "temperatura" })[k]).join(", ");
    return { s: { ...s, town: townOf(s), altitude: past?.altitude ?? null, desde: s.from, ate: s.to, has }, periods, normals: s.name.endsWith(", série longa") ? null : normalFor(normals, s.id) };
  };
  while (jobs.length) out.push(...await Promise.all(jobs.splice(0, 8).map(one)));
  return book.placeBook({ title, list: out, url: location.href });
}
const spans = (rows) => [["Meses", "mes", rows.filter((r) => r.period.length === 7)], ["Anos", "ano", rows.filter((r) => r.period.length === 4)]].filter(([, , l]) => l.length);
/** Sheet of a station of IPMA, or of an aerodrome, with everything kept since December 2026. */
async function stationView(index, { id, at, show }, now) {
  if (id in mt.AERODROMES) {
    const days = (await read("metar/days.csv", mt.parseDays))?.filter((r) => r.station === id) ?? [], day = days.some((r) => r.date === at) ? at : days.at(-1)?.date;
    const reports = day && mt.parseReports(...(await Promise.all([ev.plus(day, -1), day].map((d) => read(`metar/${d.slice(0, 4)}/${d}.csv`, (t) => t)))).filter(Boolean)).get(id);
    return `${heading(`${mt.AERODROMES[id][0]}, aeródromo`)}${days.length ? csv.box([excel("Tudo deste aeródromo", csv.bookName("aerodromo", mt.AERODROMES[id][0]), async (book) => book.stationBook({ s: { net: "A", id, name: mt.AERODROMES[id][0], town: (await townOf())({ id }), lat: mt.AERODROMES[id][1], lon: mt.AERODROMES[id][2], from: days[0].date, to: days.at(-1).date, records: [["Rajada mais alta", "gust"], ["Vento médio mais alto", "wind"]].map(([n, k]) => { const r = top$(days, k); return [n, r?.[k] ?? null, "km/h", r?.date]; }) }, days, aerodrome: true, url: page$(sx.link(id)), remark: days[0].date < ev.FIRST ? "Antes de 28 de dezembro de 2026 só há dias de tempestades com nome." : "" })), { label: "Dias", name: csv.fileName("aerodromo", mt.AERODROMES[id][0], "dias"), make: () => csv.aerodromeCsv({ net: "A", id, name: mt.AERODROMES[id][0] }, days) }]) : ""}${sx.keep(reports), sx.aerodromeHtml(id, days, day, reports, now)}
      ${day ? `<p class="caption">Dados: ${link("metar/days.csv", "valores de cada dia")} e ${link(`metar/${day.slice(0, 4)}/${day}.csv`, `comunicados de ${st.periodName(day)}`)} (CSV, vento em nós). <a href="https://aviationweather.gov/">Fonte: NOAA, Aviation Weather Center</a></p>` : ""}`;
  }
  const [list, long] = await Promise.all([read("stats/stations.csv", st.parseStations), read("stations.csv", hs.parseRows, HISTORY).catch(() => null)]);
  const s = list?.find((r) => r.id === id);
  if (!s) return `${heading("Estação desconhecida")}<p>Essa estação não existe. <a href="#estacoes">Ver todas as estações</a></p>`;
  const { periods, record } = await ipmaRecord(id), when = sx.periodOf(record, at);
  const own = long?.find((r) => r.now === id), normals = await normalsOf(id, own?.id);
  const me = { net: "I", id, name: s.name }, name = (what) => csv.fileName("ipma", s.name, what), month = when.length === 7 ? when : record.periods.filter((r) => r.period.length === 7).at(-1)?.period;
  const whole = excel("Tudo desta estação", csv.bookName("ipma", s.name), async (book) => book.stationBook({ s: { ...me, area: s.area, town: (await townOf())(s), lat: s.lat, lon: s.lon, from: record.days[0].date, to: record.days.at(-1).date, records: recordsOf(record.days),
    counts: { rain: record.days.filter((r) => r.rain !== null).length, temp: record.days.filter((r) => r.temp !== null).length, wind: record.days.filter((r) => r.wind !== null).length } }, days: record.days, periods: record.periods, normals: normalFor(await allNormals(), id), url: page$(sx.link(id)),
  remark: own ? `A série de ${own.from.slice(0, 4)} a ${own.to.slice(0, 4)} tem um ficheiro próprio, na página da série longa: ${page$(hs.link(own.id))}` : "" }));
  const files = record.days.length ? csv.box([whole, ...(month ? [{ label: `Horas de ${st.periodName(month)}`, name: name(`horas-${month}`), make: async () => csv.hoursCsv(me, await hoursOf(month)) }] : []), { label: "Dias", name: name("dias"), make: () => csv.seriesCsv(me, record.days, "dia_utc") },
    ...spans(record.periods).map(([label, time, rows]) => ({ label, name: name(label), make: () => csv.seriesCsv(me, rows, time) }))], `As horas estão como o IPMA as publicou, sem controlo de qualidade.${own ? ` Os valores de ${own.from.slice(0, 4)} a ${own.to.slice(0, 4)} estão na página da série longa.` : ""}`) : "";
  return `${heading(esc(s.name))}${files}${sx.ipmaHtml({ ...s, normals }, record, when, own, st.silent(list).includes(s) ? st.since(s.last) : "", own ? null : longRecord(s, long ?? []), show)}
    <p class="caption">Dados: ${[...record.files].map((y) => link(`series/daily/${y}/${id}.csv`, `dias de ${y}`)).concat(periods ? [link(`series/periods/${id}.csv`, "meses e anos")] : []).join(", ")}${record.files.size || periods ? " (CSV, vento em m/s). " : ""}<a href="https://api.ipma.pt/">Fonte: IPMA</a></p>`;
}
async function stateView() {
  const month = new Date().toISOString().slice(0, 7), before = new Date(Date.parse(`${month}-01`) - HOUR).toISOString().slice(0, 7);
  const [list, ...parts] = await Promise.all([read("stats/stations.csv", st.parseStations), ...["open", month, ...(before >= "2026-12" ? [before] : [])].map((f) => read(`series/quality/${f}.csv`, st.parseRows))]);
  if (!list) return `${heading("Estado das estações")}<section><p>Lista ainda não disponível. É criada na próxima execução do arquivo.</p></section>`;
  const names = new Map(list.map((s) => [s.id, s])), silent = st.silent(list), flags = st.joinFlags(parts.flatMap((p) => p ?? []));
  const missing = [["temp", "Temperatura"], ["rain", "Chuva"], ["wind", "Vento"], ["pressure", "Pressão"]].map(([k, n]) => [n, st.partial(list, k)]);
  const item = (s, text) => `<li>${esc(s.name)}<small>${esc(s.area ? areaName(s.area) : "")}${text ? `; ${text}` : ""}</small></li>`;
  const [never, stopped] = [silent.filter((s) => s.last === null), silent.filter((s) => s.last !== null).sort((a, b) => b.last - a.last)];
  return `${heading("Estado das estações")}
    <p class="muted">O IPMA tem ${list.length} estações na sua lista e ${list.length - silent.length} enviaram dados nas últimas 24 h do arquivo.</p>
    <section><h3>Sem dados: ${silent.length} estações</h3>
      ${stopped.length ? `<ul class="plain">${stopped.map((s) => item(s, st.since(s.last))).join("")}</ul>` : ""}
      ${never.length ? `<p>Nunca enviaram dados desde o início do arquivo, a 27 de dezembro de 2026:</p><ul class="plain">${never.map((s) => item(s, "")).join("")}</ul>` : ""}
      <p class="muted">Constam da lista do IPMA, mas não têm valores na origem. O motivo não é conhecido.</p></section>
    <section><h3>Enviam dados, mas falta uma variável</h3>${missing.map(([n, l]) => (l.length ? `<details><summary>${n}: ${l.length} estações</summary><ul class="plain">${l.map((s) => item(s, "")).join("")}</ul></details>` : `<p>${n}: nenhuma em falta.</p>`)).join("")}
      <p class="muted">Muitas estações não têm sensor de pressão: não é sinal de avaria.</p></section>
    <section><h3>Controlo de qualidade</h3>
      ${flags.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Estação</th><th>Valor</th><th>Quando</th><th>Motivo</th><th>Decisão</th></tr></thead><tbody>${flags.map((f) => `<tr><td>${esc(names.get(f.id)?.name ?? f.id)}</td>
        <td>${st.FIELD[f.variable][0]}: ${fmt(f.lo)}${f.hi !== f.lo ? ` a ${fmt(f.hi)}` : ""}\u00a0${st.FIELD[f.variable][1]}</td><td>${f.to === f.from ? x.when(f.from) : x.span(f.from, f.to)}</td><td>${st.TESTS[f.test]}</td><td>${f.action === "excluded" ? "Excluído dos cálculos" : "Suspeito, mantido"}</td></tr>`).join("")}</tbody></table></div>`
      : "<p>Nenhum valor excluído ou suspeito neste mês e no anterior.</p>"}
      <details><summary>O que é verificado</summary><ul>${Object.values(st.TESTS).map((t) => `<li>${t}</li>`).join("")}</ul></details>
      <p class="muted">Os valores originais ficam sempre guardados no arquivo. Os limites são desta página, não do IPMA. Os testes detetam erros grandes; um desvio de poucos graus pode não ser detetado.</p></section>
    <p class="caption">Dados: ${link("stats/stations.csv", "estações")} e ${link("series/quality/open.csv", "controlo de qualidade")} (CSV). <a href="https://github.com/PedroMMGoncalves/pt-meteo-watch#quality-control">Regras</a></p>`;
}

// -------------------------------------------------------------------- history

async function history(_, { id, at, area, full, show }) {
  if (!id) return stationsView(_, { area, net: "T" }); // address of the old list
  const old = (path, parse) => read(path, parse, HISTORY), [list, made, features] = await Promise.all([old("stations.csv", hs.parseRows), old("index.json", JSON.parse), local$("data/areas.json")]);
  const source = `<p class="caption">Fontes: <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>, e <a href="https://api.ipma.pt/">IPMA</a>. ${made ? `Valores do SNIRH até ${st.periodName(made.last ?? made.made)}, atualizados uma vez por dia. As séries longas do IPMA são ficheiros fechados. ` : ""}`;
  if (!list) return `${heading("Histórico")}<section><p>O histórico ainda não foi publicado.</p></section>`;
  const s = list.find((r) => r.id === id);
  if (!s) return `${heading("Estação desconhecida")}<p>Essa série não existe. <a href="#estacoes">Ver todas as estações</a></p>`;
  const periods = (await old(`months/${s.id}.csv`, hs.parseRows)) ?? [], years = periods.filter((r) => r.period.length === 4).map((r) => r.period).sort(), when = years.includes(at.slice(0, 4)) && (at.length === 4 || s.daily) ? at : "";
  const [loss, shift, rare] = await Promise.all(["loss", "shift", "rare"].map((k) => old(`${k}.csv`, hs.parseRows))), mine = (list) => (list ?? []).filter((r) => r.id === s.id);
  const [methods, drought, counts] = await Promise.all([old("completed/methods.csv", hs.parseRows), when ? null : old(`drought/${s.id}.csv`, hs.parseRows), when || !s.daily ? null : old(`counts/${s.id}.csv`, hs.parseRows)]);
  const method = (methods ?? []).filter((r) => r.id === s.id && r.accepted && r.estimated), extra = { full: full && method.length > 0, method, drought: drought ?? [], counts: counts ?? [], loss: loss && mine(loss)[0], shift: mine(shift), rare: mine(rare)[0], show, periods };
  const rows = when.length === 7 ? (await old(`days/${s.id}.csv`, hs.parseRows)) ?? [] : extra.full ? hs.complete(periods, (await old(`completed/${s.id}.csv`, hs.parseRows)) ?? []) : periods;
  const me = { net: s.source === "IPMA" ? "I" : "S", id: s.id, name: s.name }, name = (what) => csv.fileName(s.source, s.name, s.source === "IPMA" ? "serie longa" : "", what);
  const whole = excel("Tudo desta estação", csv.bookName(s.source, s.name, s.source === "IPMA" ? "serie longa" : ""), async (book) => {
    const [days, filled, normals, town] = await Promise.all([s.daily ? old(`days/${s.id}.csv`, hs.parseRows) : [], method.length ? old(`completed/${s.id}.csv`, hs.parseRows) : [], allNormals(), townOf()]);
    return book.stationBook({ s: { ...me, code: s.code, area: s.area, town: town(s), lat: s.lat, lon: s.lon, altitude: s.altitude, status: s.source === "SNIRH" ? s.status : "", from: s.from, to: s.to, counts: { rain: s.days_rain, temp: s.days_temp, wind: s.days_wind },
      records: [["Dia com mais chuva", s.rain_max, "mm", s.rain_max_day], ["Temperatura mais alta", s.tmax, "°C", s.tmax_day], ["Temperatura mais baixa", s.tmin, "°C", s.tmin_day], ["Vento mais forte", s.wind_max, "km/h", s.wind_max_day]] },
    days: days ?? [], periods, completed: filled ?? [], normals: normalFor(normals, s.id), loss: extra.loss, url: page$(hs.link(s.id)), remark: s.now ? `Os valores desde dezembro de 2026 têm um ficheiro próprio: ${page$(sx.link(s.now))}` : "" });
  });
  const files = csv.box([whole, ...(s.daily ? [{ label: "Dias", name: name("dias"), make: async () => csv.seriesCsv(me, (await old(`days/${s.id}.csv`, hs.parseRows)) ?? [], "dia") }] : []),
    ...spans(periods).map(([label, time, rows]) => ({ label, name: name(label), make: () => csv.seriesCsv(me, rows, time) })),
    ...(method.length ? [{ label: "Meses, com falhas estimadas", name: name("meses-com-estimativas"), make: async () => csv.completedCsv(me, (await old(`completed/${s.id}.csv`, hs.parseRows)) ?? []) }] : [])], `Toda a série, de ${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}. Um mês ou ano pode estar incompleto: há uma coluna com o número de dias medidos.`);
  const now = !when && s.daily && hs.pick(periods, "", show).show === "rain" ? ((await old("season.csv", hs.parseRows)) ?? []).find((r) => r.id === s.id) : null;
  extra.place = now ? se.sectionHtml(now, await old(`season/${s.id}.csv`, hs.parseRows)) : rk.sectionHtml(s, periods, when.length === 7 ? rows : null, when, extra.loss, hs.pick(rows, when, show).show);
  return `${heading(esc(s.name))}${files}${hs.stationHtml({ ...s, normals: await normalsOf(s.id) }, rows, when, years, extra)}${source}<a href="${HISTORY}months/${s.id}.csv">Meses e anos</a>${s.daily ? ` e <a href="${HISTORY}days/${s.id}.csv">dias</a>` : ""}${method.length ? ` e <a href="${HISTORY}completed/${s.id}.csv">série completada</a>` : ""} em CSV, com o vento em m/s.</p>`;
}

// ---------------------------------------------------------- report of an event

let shown = null; // the report on the page, for its CSV
const readAll = (paths, parse, from) => Promise.all(paths.map((p) => read(p, parse, from)));
async function stormsView() {
  return `${heading("Tempestades")}${sr.listHtml((await read("storms/index.json", JSON.parse)) ?? [])}`;
}
async function stormView(index, to) {
  const [storm, towns] = await Promise.all([read(`storms/${to.id}.json`, JSON.parse), local$("data/towns.json")]);
  if (!storm) return `${heading("Tempestade desconhecida")}<p>Essa ficha não existe. <a href="#tempestades">Ver todas as tempestades</a></p>`;
  return `${heading(`Tempestade ${esc(storm.name)}`)}<p class="muted">${upper(ev.spanName(storm.from, storm.to))}. <a href="#tempestades">Todas as tempestades</a></p>${dv.frame(storm)}
    ${sr.factsHtml(storm)}${sr.photosHtml(storm.photos, towns, storm.accessed)}`;
}
/** Recent days among the most extreme of their month. */
async function ranksView() {
  const [rare, rows, list, made] = await Promise.all([read("rare-recent.csv", hs.parseRows, HISTORY), read("ranks.csv", hs.parseRows, HISTORY), read("stations.csv", hs.parseRows, HISTORY), read("index.json", JSON.parse, HISTORY)]);
  if (!rows || !list) return `${heading("Extremos recentes")}<section><p>A tabela ainda não está disponível. É atualizada uma vez por dia.</p></section>`;
  return `${heading("Extremos recentes")}${rk.listHtml(rows, list, made?.last ?? made?.made, rare)}<p class="caption">Dados: <a href="${HISTORY}ranks.csv">extremos do mês</a> e <a href="${HISTORY}rare-recent.csv">chuva rara</a> (CSV). Fonte: <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>.</p>`;
}
/** Rain since 1 October at the stations with enough years. */
async function seasonView() {
  const [rows, list] = await Promise.all(["season.csv", "stations.csv"].map((f) => read(f, hs.parseRows, HISTORY)));
  if (!rows || !list) return `${heading("Chuva desde 1 de outubro")}<section><p>A tabela ainda não está disponível. É atualizada uma vez por dia.</p></section>`;
  return `${heading("Chuva desde 1 de outubro")}${se.listHtml(rows, list)}<p class="caption">Dados: <a href="${HISTORY}season.csv">valores</a> (CSV). Fonte: <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>.</p>`;
}
/** Volume of the reservoirs. */
async function damsView(index, to, now) {
  const [list, csv] = await Promise.all([local$("data/reservoirs.json"), read("snirh/reservoirs/latest.csv", (t) => t)]);
  if (!list || !csv) return `${heading("Albufeiras")}<section><p>A tabela ainda não está disponível.</p></section>`;
  return `${heading("Albufeiras")}${rv.listHtml(rv.join(list, csv, now))}<p class="caption">Dados: <a href="${ARCHIVE}snirh/reservoirs/latest.csv">últimos valores</a> (CSV, em milhares de m³). Fonte: <a href="https://snirh.apambiente.pt/">SNIRH, Agência Portuguesa do Ambiente</a>.</p>`;
}
const dayView = () => `${heading("Um dia")}${dv.frame()}`;
const sideView = () => `${heading("Comparar estações")}<p class="muted">Compare até três séries. Cada série é uma estação num ano.</p>${cv.FRAME}`;
/** What to put in an empty form: the last three days in the place chosen on the map, if there is one. */
async function suggestion(today) {
  try {
    const place = JSON.parse(localStorage.getItem("place"));
    if (!place?.region) return { area: "", from: ev.plus(today, -2), to: today };
    const towns = await local$("data/towns.json"), known = clean(place, towns), areas = areasOf(known, towns) ?? [];
    return { area: areas.length === 1 ? areas[0] : known.region, from: ev.plus(today, -2), to: today };
  } catch { return { area: "", from: ev.plus(today, -2), to: today }; } // storage blocked
}
/** Report of some days in a place. */
async function event(index, to, now) {
  const { area, from, to: end } = to, today = local(now).date, wrong = ev.problem({ area, from, to: end }, now), blank = !area && !from;
  const mine = turn, towns = await local$("data/towns.json"), town = ev.isTown(area) ? towns.find((t) => t.code === area) : null;
  const form = ev.formHtml(blank ? await suggestion(today) : to, today, blank ? "" : wrong, towns);
  const missed = [], soft = (name, promise) => Promise.resolve(promise).catch((e) => { console.error(e); missed.push(name); return null; });
  shown = null;
  if (wrong || (ev.isTown(area) && !town)) return `${heading("Relatório de um evento")}${form}${ev.introHtml()}`;
  const areas = town ? town.areas : ev.areasOf(area), last = ev.plus(end, 1), years = [...new Set([from.slice(0, 4), last.slice(0, 4)])], days = ev.daysOf(from, end > today ? today : end), recent = days.filter((d) => d >= ev.FIRST);
  const months = [...new Set([ev.plus(`${from.slice(0, 7)}-01`, -1), ...days, last].map((d) => d.slice(0, 7)))], kept$ = months.filter((m) => m in index.months);
  const mainland = areas.some((a) => regionOf(a) === "c"), hasWarnings = recent.length > 0, hasOccurrences = mainland && end >= "2026-12-29";
  // Around a municipality the stations can be in other districts, whose files are then also read
  const [everyOld, past] = await Promise.all([soft("lista das estações do SNIRH", read("stations.csv", hs.parseRows, HISTORY)), soft("lista das rajadas antigas", read("metar/past.json", JSON.parse))]);
  const km = (s) => ev.kmTo(town.at, s.lat, s.lon), near = (s) => s.lat !== null && regionOf(s.area) === regionOf(areas[0]) && km(s) <= ev.NEAR;
  const old = town ? (everyOld ?? []).filter(near) : everyOld, wide = town ? [...new Set(old.map((s) => s.area))] : areas;
  const metarDays = [...days, last].filter((d) => d >= ev.FIRST || past?.includes(d)), monthsHere = [...new Set(days.filter((d) => d >= ev.FIRST_MUNICIPAL).map((d) => d.slice(0, 7)))];
  const known = await Promise.all(["loss", "shift", "rare"].map((k) => soft("notas sobre os udómetros", read(`${k}.csv`, hs.parseRows, HISTORY))));
  const hoursIn = hasWarnings ? await soft("horas sob aviso", readAll([...new Set(recent.map((d) => d.slice(0, 7)))].map((m) => `episodes/hours/${m}.csv`), fo.parseHours)) : null;
  const [features, ipma, daily, snirh, episodes, metar, occurrences, municipal, residents] = await Promise.all([local$("data/areas.json"), read("stats/stations.csv", st.parseStations),
    readAll(recent.map((d) => `stats/days/${d.slice(0, 4)}/${d}.csv`), st.parseRows),
    soft("dados do SNIRH", Promise.all(wide.flatMap((a) => years.map((y) => read(`years/${a}/${y}.csv`, (text) => ev.parseYear(text, +y), HISTORY))))),
    hasWarnings ? Promise.all(kept$.map(table)) : null, soft("rajadas dos aeródromos", readAll(metarDays.map((d) => `metar/${d.slice(0, 4)}/${d}.csv`), (text) => text)),
    hasOccurrences ? soft("ocorrências", readAll(months.concat(today.slice(0, 7)).filter((m, i, l) => l.indexOf(m) === i && m >= "2026-12").map((m) => `occurrences/${m}.csv`), x.parseCsv)) : null,
    town && mainland ? soft("valores do IPMA para o município", readAll(monthsHere.map((m) => `municipal/${m}.csv`), ev.parseMunicipal)) : null,
    soft("população do INE", read("population.csv", x.parseCsv))]);
  const here = (ipma ?? []).filter((s) => (town ? near(s) : areas.includes(s.area))), away = (s) => (town ? { km: km(s) } : {}), names = new Map([...here.map((s) => [s.id, { name: s.name, area: !town && areas.length > 1 ? s.area : null, ...away(s) }]), ...(old ?? []).map((s) => [s.id, { name: s.name, area: !town && areas.length > 1 ? s.area : null, ...away(s), href: hs.link(s.id, from.slice(0, 7)) }])]);
  const marks = Object.fromEntries(["loss", "shift", "rare"].map((k, i) => [k, (known[i] ?? [])]));
  const records = Object.fromEntries([["rain", "rain_max_day"], ["wind_max", "wind_max_day"], ["tmax", "tmax_day"], ["tmin", "tmin_day"]].map(([k, d]) => [k, new Map((old ?? []).filter((s) => s[`${k}_from`]).map((s) => [s.id, { day: s[d], since: s[`${k}_from`].slice(0, 4), years: s.to.slice(0, 4) - s[`${k}_from`].slice(0, 4) }]))]));
  const texts = (metar ?? []).filter(Boolean), d = { area, from, to: end, names, records, marks, mainland, ipma: ev.fromDays(ev.daysOf(from, end).map((day) => ({ day, rows: daily[recent.indexOf(day)] ?? null })), new Set(here.map((s) => s.id))), snirh: ev.fromYears((snirh ?? []).flatMap((r) => r ?? []).filter(town ? (r) => old.some((s) => s.id === r.id) : () => true), from, end),
    hours: fo.eventHtml((hoursIn ?? []).flatMap((r) => r ?? []), areas, from, end), warnings: episodes && ev.warningsOf(episodes.flat(), areas, from, end), partialWarnings: from <= "2026-12-28", occurrences: occurrences && ev.occurrencesOf(occurrences.flatMap((r) => r ?? []), town ? [town] : towns, areas, from, end), partialOccurrences: from <= "2026-12-29",
    gusts: texts.length ? ev.gustsOf(texts, ev.aerodromesOf(areas, features.features, town?.at), from, end) : [], town: town?.name };
  const own = (municipal ?? []).flatMap((r) => r ?? []).filter((r) => r.code === area && r.date >= from && r.date <= end);
  d.missed = missed;
  d.people = ev.peopleOf(residents, town ? [area] : towns.filter((t) => t.areas.some((a) => areas.includes(a))).map((t) => t.code));
  if (mine === turn) shown = d; // not when another view was opened in the meantime
  const net = d.ipma.rain.length > d.snirh.rain.length ? "ipma" : "snirh", at = new Map([...here, ...(old ?? [])].map((s) => [s.id, s]));
  const points = d[net].rain.filter((r) => at.has(r.id) && !r.doubt).map((r) => ({ ...at.get(r.id), rain: r.sum }));
  if (points.length && !town) d.map = `${st.map(points, area, "rain", days.length > 1 ? "month" : "day", features.features)}<p class="caption">Total de chuva no período, em mm, nas estações ${net === "ipma" ? "do IPMA" : "do SNIRH"}.</p>`;
  const some = ["rain", "wind_max", "tmax", "tmin"].some((k) => d.ipma[k].length || d.snirh[k].length), open = end >= ev.plus(today, -2);
  return `${heading(`${town ? esc(town.name) : st.placeName(area)}, ${ev.spanName(from, end)}`)}<div class="noprint">${form}</div>
    <p class="caption noprint"><button type="button" class="print">Imprimir ou guardar em PDF</button> <button type="button" class="print" id="evcopy">Copiar ligação</button> ${some ? '<button type="button" class="print" id="evxlsx">Descarregar valores (Excel)</button> <button type="button" class="print" id="evcsv">Descarregar valores (CSV)</button>' : ""} <span id="evdone" role="status"></span></p>
    <section><h3>Resumo</h3>${missed.length ? `<p role="alert"><strong>Não foi possível ler: ${missed.join("; ")}.</strong> Estes dados faltam no relatório. Tente de novo mais tarde.</p>` : ""}${ev.summaryHtml(d)}${open ? "<p><strong>Provisório.</strong> Ainda podem ser recebidos valores destes dias.</p>" : ""}
      <p class="muted">Valores medidos nas estações, depois do controlo de qualidade desta página. Entre estações, a chuva ou o vento podem ter sido mais fortes.${town ? ` Estações a menos de ${ev.NEAR} km da sede do município, também as de municípios vizinhos.` : ""}</p></section>
    ${ev.warningsHtml(d, (e) => x.stateOf(e, null, now, Date.parse(index.last_check)))}${["rain", "wind_max", "tmax", "tmin"].map((k) => ev.variableHtml(k, d)).join("")}${town ? ev.municipalHtml(own, town.name) : ""}${ev.occurrencesHtml(d)}
    <p class="caption">Relatório de uma página independente e não oficial, feito a ${st.periodName(today)}, às ${local(now).time}. Fontes: IPMA; SNIRH, Agência Portuguesa do Ambiente; ANEPC; NOAA (aeródromos)${d.people ? "; INE" : ""}. ${esc(location.origin + location.pathname)}${ev.link(area, from, end)}</p>`;
}
view.addEventListener("submit", (e) => {
  if (e.target.id !== "eventform") return;
  e.preventDefault();
  const v = (id) => document.getElementById(id).value, choice = { area: v("evtown") || v("evarea"), from: v("evfrom"), to: v("evto") };
  const wrong = choice.from && choice.to && choice.from > choice.to ? "O último dia é anterior ao primeiro." : ev.problem(choice, Date.now()), hash = ev.link(choice.area, choice.from, choice.to);
  document.getElementById("everror").textContent = wrong;
  if (!wrong) { if (location.hash === hash) draw(true); else location.hash = hash; }
});
view.addEventListener("click", async (e) => {
  const done = (text) => { document.getElementById("evdone").textContent = text; };
  if (e.target.id === "evcopy") { try { await navigator.clipboard.writeText(location.href); done("Ligação copiada."); } catch { prompt("Copie a ligação:", location.href); } }
  if (e.target.id === "evxlsx" && shown) {
    const d = shown;
    try { csv.save(`evento-${d.area}-${d.from}-${d.to}.xlsx`, await (await import("./book.js")).eventBook({ title: `Valores medidos de ${st.periodName(d.from)} a ${st.periodName(d.to)}`, rows: ev.valuesOf(d), url: location.href })); done("Ficheiro criado."); } catch (err) { console.error(err); done("Não foi possível criar o ficheiro."); }
  }
  if (e.target.id === "evcsv" && shown) {
    csv.save(`evento-${shown.area}-${shown.from}-${shown.to}.csv`, ev.csvOf(shown));
    done("Ficheiro criado.");
  }
});

// ----------------------------------------------------------------------- start

const VIEWS = { list, episode: sheet, report, compare, stats, stations: stationsView, station: stationView, climate: climateView, state: stateView, history, event, storm: stormView, storms: stormsView, day: dayView, side: sideView, hours: hoursView, ranks: ranksView, season: seasonView, dams: damsView };
/** Views that go on working after they are on the page. */
const api = { read, local: local$, HISTORY, current: (n) => n === turn };
const START = { storm: (to, n) => dv.start(view, to, api, n), day: (to, n) => dv.start(view, to, api, n), side: (to, n) => cv.start(view, to, api, n) };
/** The four subjects of the menu, with the pages of each. */
const GROUPS = { warnings: [["list", "#", "Episódios"], ["hours", "#horas", "Horas sob aviso"], ["compare", "#comparacao", "Comparação"]], stations: [["stations", "#estacoes", "Por estação", "Estação"], ["stats", "#estatisticas", "Por dia, mês ou ano", "Período"], ["side", "#comparar", "Comparar estações", "Comparar"], ["climate", "#normais", "Normais climatológicas", "Normais"], ["state", "#estado", "Estado das estações", "Estado"]],
  days: [["day", "#dia", "Qualquer dia", "Dia"], ["storms", "#tempestades", "Tempestades"], ["ranks", "#extremos", "Extremos recentes", "Extremos"], ["season", "#epoca", "Chuva desde outubro", "Época"], ["dams", "#albufeiras", "Albufeiras"]], reports: [["event", "#evento", "De um evento"], ["report", "#relatorio", "Mensal"]] };
const PARENT = { episode: "list", station: "stations", history: "stations", storm: "storms" };
let withData = new Set();
/** Pages without data yet are left out, except the open one. */
function menu(view) {
  const own = PARENT[view] ?? view, [group, pages] = Object.entries(GROUPS).find(([, list]) => list.some(([v]) => v === own));
  for (const a of nav) if (a.dataset.group === group) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  const some = pages.filter(([v]) => v === own || !["report", "compare"].includes(v) || withData.has(v));
  sub.hidden = some.length < 2;
  sub.innerHTML = some.map(([v, href, name, short]) => `<a href="${href}"${v === own ? ` aria-current="${v === view ? "page" : "true"}"` : ""}${short ? `><span class="namelong">${name}</span><span class="namebrief">${short}</span>` : `>${name}`}</a>`).join("");
}
async function draw(focus) {
  const to = x.route(location.hash), mine = ++turn, now = Date.now();
  menu(to.view);
  let html;
  try {
    const index = await json("episodes/index.json");
    if (index) document.getElementById("read").textContent = `Última verificação dos avisos: ${x.when(Date.parse(index.last_check))}`;
    html = index ? await VIEWS[to.view](index, to, now, mine) : `${heading("Arquivo de avisos")}<p>Tabela de episódios ainda não disponível. É criada na próxima execução do arquivo.</p>`;
  } catch (e) {
    console.error(e);
    html = `${heading("Não foi possível ler o arquivo")}<p>Verifique a ligação e tente de novo. <a href="${esc(location.href)}" id="again">Tentar de novo</a></p>`;
  }
  if (mine !== turn) return;
  view.innerHTML = html;
  view.classList.toggle("wide", to.view in START);
  START[to.view]?.(to, mine);
  if (to.view === "station" && to.id in mt.AERODROMES) sx.wireAerodrome(view);
  const title = document.getElementById("h-view");
  document.title = `${title.textContent}, arquivo de avisos`;
  if (focus) { title.focus({ preventScroll: true }); scrollTo(0, 0); }
}
addEventListener("hashchange", () => location.hash === "#h-view" || draw(true));
document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); document.getElementById("h-view").focus(); });
view.addEventListener("change", (e) => {
  const now = x.route(location.hash);
  if (e.target.id === "period") location.hash = statsLink(e.target.value, now.area);
  if (e.target.id === "stationarea") location.hash = sx.listLink(e.target.value, now.net);
  if (e.target.id === "normalarea" || e.target.id === "normalperiod") location.hash = cl.listLink({ ...now, [e.target.id.slice(6)]: e.target.value });
  if (e.target.id === "hoursperiod" || e.target.id === "hourstype") location.hash = fo.link(document.getElementById("hoursperiod").value, document.getElementById("hourstype").value);
  if (e.target.id === "histyear") location.hash = /^(snirh|ipma)-/.test(e.target.dataset.id) ? hs.link(e.target.dataset.id, e.target.value, now.full, now.show) : sx.link(e.target.dataset.id, e.target.value, now.show);
  if (e.target.id === "evarea") local$("data/towns.json").then((towns) => { document.getElementById("evtown").innerHTML = ev.townOptions(e.target.value, "", towns); });
  if (e.target.id === "metarday") location.hash = sx.link(now.id, e.target.value);
  if (e.target.id === "statarea") location.hash = statsLink(document.getElementById("period").value, e.target.value);
  if (e.target.id === "column") { Object.assign(sort, { column: e.target.value, up: e.target.value === "tmin" }); redraw("#column"); }
  if (e.target.id !== "month") return;
  location.hash = `${x.route(location.hash).view === "report" ? "relatorio" : "mes"}=${e.target.value}`;
});
view.addEventListener("click", (e) => {
  const file = e.target.closest("[data-csv]");
  if (file) { csv.press(file); return; }
  if (e.target.closest(".print:not([id])")) print();
  // Another variable of the same station: the page stays where it is
  const other = e.target.closest("a[data-show]");
  if (other && !(e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); window.history.pushState(null, "", other.getAttribute("href")); redraw(`[data-show=${other.dataset.show}]`); }
  const by = e.target.closest("[data-sort]")?.dataset.sort;
  if (by) { Object.assign(sort, { up: sort.column === by ? !sort.up : by === "tmin", column: by }); redraw(`[data-sort=${by}]`); }
  if (e.target.closest("#again")) { e.preventDefault(); draw(true); }
});
view.addEventListener("input", (e) => { if (e.target.id === "stationfind") sx.filter(view, e.target.value); });
/** Draw again without moving the page, and give the focus back. */
async function redraw(focus) {
  const y = scrollY;
  await draw(false);
  scrollTo(0, y);
  view.querySelector(focus)?.focus({ preventScroll: true });
}
// The texts of the warnings are printed even when they are closed on the page
let opened = [];
addEventListener("beforeprint", () => { opened = [...view.querySelectorAll(".versions details:not([open])")]; for (const d of opened) d.open = true; });
addEventListener("afterprint", () => { for (const d of opened) d.open = false; });
draw(false);
keepLettering(view);
Promise.all([json("reports/index.json"), json("comparison/summary.json")]).then((files) => { withData = ready(...files); menu(x.route(location.hash).view); }).catch(console.error);
