// Archive page: list of warning episodes, one sheet for each, monthly report and comparisons.
// It only reads files made in the archive runs. The waves of a sea state warning come from
// Open-Meteo when its sheet is opened.
import * as x from "./episodes.js";
import { areaName, clock, esc, fmt, HOUR, LEVEL_NAME, LEVELS, local, typeName } from "./model.js";
import { get } from "./satellite.js";

const ARCHIVE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/main/data/";
const ICON = { "agitação marítima": "sea", "precipitação": "rain", "vento": "wind", "trovoada": "storm", "neve": "snow", "nevoeiro": "fog", "tempo quente": "hot", "tempo frio": "cold" };
const SEA = "agitação marítima";
const view = document.getElementById("view"), nav = [...document.querySelectorAll("nav a")];
const kept = new Map();
let turn = 0; // a slow answer must not replace a newer view

/** A file of the archive, read once; null when it does not exist yet. */
function read(path, parse) {
  if (!kept.has(path)) {
    kept.set(path, get(ARCHIVE + path, { cache: "no-cache" }).then(async (r) => parse(await r.text()))
      .catch((e) => { if (e.status === 404) return null; kept.delete(path); throw e; }));
  }
  return kept.get(path);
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
      <ul class="eps">${rows.map(({ e, s }) => `<li><a href="#episodio=${e.id}"><span>${esc(areaName(e.area))}</span>${chip(e.level_max, s.key === "on")}
        <span class="period">${x.span(e.start_last, e.end_last)}</span><span class="state">${s.text}</span></a></li>`).join("")}</ul></section>`;
  });
  return `${heading("Episódios de aviso")}
    <p class="muted">Um episódio é o aviso de um fenómeno numa área, seguido desde a primeira vez que o arquivo o viu. A cor é o nível mais alto que teve, mesmo que só previsto.</p>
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
  return `${verdict ? `<p><strong>${verdict.text}${verdict.key === "none" && state.key === "on" ? ", até agora" : ""}.</strong>${verdict.key === "none" ? " Pode ter ocorrido entre as estações, que são pontos." : ""}</p>` : ""}
    <div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table><thead><tr><th>Máximo ou mínimo numa estação</th><th>Valor</th><th>Onde e quando</th><th>Dados</th></tr></thead>
    <tbody>${values.map((r) => `<tr><td>${r.name}</td><td>${r.value === null ? "sem valores" : `<strong>${fmt(r.value)}\u00a0${r.unit}</strong>`}</td>
      <td>${r.value === null ? "" : `${esc(r.station)}, hora até ${x.when(r.time)}`}</td><td>${r.expected ? x.coverage(r) : "sem estações"}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">${partial} O máximo de uma estação não é o máximo da área. Só conta o tempo em que o aviso esteve em vigor. ${note}</p>`;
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
  document.getElementById("waves").innerHTML = `${html}<p class="muted">Modelo ECMWF WAM, não é uma medição nem é do IPMA. Um ponto ao largo (${place}), numa grelha de 0,25°: na costa as ondas são diferentes.</p>`;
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
  const lead = e.level_max !== e.level_first ? `<dt>Nível ${LEVEL_NAME[e.level_max]}</dt><dd>Visto pela primeira vez ${x.when(e.max_seen)}. ${x.leadText(e.max_lead_min_h, e.max_lead_max_h).replace("do início", `do início previsto para esse nível`)}</dd>` : "";
  const held = Object.keys(LEVELS).filter((l) => +e[`hours_${l}`] > 0).map((l) => `${fmt(+e[`hours_${l}`])} h em ${LEVEL_NAME[l]}`).join(", ");
  if (sea) setTimeout(() => mine === turn && waves(e, mine));
  return `<div class="grouphead">${glyph(e.type, e.level_max, state.key === "future" ? "future" : "")}<div>${heading(`${esc(typeName(e.type))}, ${esc(areaName(e.area))}`)}</div></div>
    <p>${x.span(e.start_last, e.end_last)} (${[...new Set([e.start_last, e.end_last].map((t) => local(t).date.slice(0, 4)))].join("/")}). <strong>${state.text}.</strong> ${state.note}
    ${e.merged_into ? `<a href="#episodio=${e.merged_into}">Ver o episódio em que continua</a>.` : ""}</p>
    <section><h3>Resumo</h3><dl class="facts">
      <dt>Nível mais alto publicado</dt><dd>${chip(e.level_max)}</dd>
      <dt>Primeira vez que foi visto</dt><dd>${x.when(e.first_seen)}. ${x.leadText(e.lead_min_h, e.lead_max_h)}</dd>${lead}
      ${held ? `<dt>Tempo em vigor</dt><dd>${held}</dd>` : ""}</dl>
      <p class="muted">Visto pelo arquivo, que verifica os avisos cerca de uma vez por hora e às vezes falha. A hora de emissão pelo IPMA não é conhecida.</p></section>
    <section><h3>Versões do aviso</h3>${versionsHtml(versions, e, now)}</section>
    <section><h3>Medido nas estações</h3>${measuredHtml(measured, e, state, now)}</section>
    ${sea ? '<section><h3>Ondas no modelo</h3><div id="waves"><p class="muted">A ler o modelo…</p></div></section>' : ""}
    ${others.length ? `<section class="others-box"><h3>Outras áreas com o mesmo fenómeno neste período</h3><ul class="others">${others.map((k) => `<li><a href="#episodio=${k.id}">${esc(areaName(k.area))}, ${LEVEL_NAME[k.level_max]}</a></li>`).join("")}</ul></section>` : ""}
    <p class="caption"><button type="button" class="print">Imprimir esta ficha</button></p>`;
}

// --------------------------------------------------------------------- report

async function report(index, { month }, now) {
  const made = (await json("reports/index.json"))?.months ?? [], options = x.monthsSince(index, now);
  const chosen = month ?? made.at(-1) ?? options[0], head = `${heading("Relatório mensal")}${months([...new Set([chosen, ...options])].sort().reverse(), chosen, "Mês")}`;
  const r = made.includes(chosen) ? await json(`reports/${chosen}.json`) : null;
  if (!r) return `${head}<section><p>${x.noReport(chosen, index, now)}</p>${made.length ? "" : `<p class="muted">Só há relatório de meses que o arquivo acompanhou desde o primeiro dia.</p>`}</section>`;
  const k = r.archive, rows = r.warnings.sort((a, b) => a.type.localeCompare(b.type) || x.areaOrder(a.area, b.area));
  const n = (v) => `<td class="n">${v ? fmt(v) : "–"}</td>`;
  const kinds = [...new Set(r.extremes.map((e) => e.metric))];
  return `${head}
    <section><h3>O que o arquivo tem deste mês</h3><dl class="facts">
      <dt>Avisos</dt><dd>${k.checks} verificações. ${fmt((100 * k.hours_confirmed) / k.hours, 0)} % das ${k.hours} horas têm uma verificação nas 3 h anteriores. Maior intervalo sem verificação: ${fmt(k.longest_gap_h)} h, a partir de ${x.when(Date.parse(k.longest_gap_from))}.</dd>
      <dt>Estações</dt><dd>${k.stations} estações. Valores horários presentes: temperatura ${fmt(k.temp_pct, 0)} %, chuva ${fmt(k.rain_pct, 0)} %, vento ${fmt(k.wind_pct, 0)} %. Horas sem qualquer estação: ${k.hours_without_data}.</dd></dl></section>
    <section><h3>Horas sob aviso e alterações</h3>${rows.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table>
      <thead><tr><th>Fenómeno e área</th><th class="n">Amarelo (h)</th><th class="n">Laranja (h)</th><th class="n">Vermelho (h)</th><th class="n">Episódios</th><th class="n">Subidas</th><th class="n">Descidas</th><th class="n">Período alterado</th><th class="n">Retirados</th></tr></thead>
      <tbody>${rows.map((w) => `<tr><td>${esc(typeName(w.type))}, ${esc(areaName(w.area))}</td>${[w.hours_yellow, w.hours_orange, w.hours_red, w.episodes, w.raised, w.lowered, w.period_changes, w.withdrawn].map(n).join("")}</tr>`).join("")}</tbody></table></div>
      ${rows.some((w) => w.hours_unconfirmed) ? `<p>${fmt(rows.reduce((s, w) => s + w.hours_unconfirmed, 0))} destas horas ficaram mais de 3 h depois da última verificação e podem ter mudado.</p>` : ""}` : "<p>Sem avisos em vigor neste mês.</p>"}
      <p class="muted">Áreas de norte para sul e depois ilhas. Mais horas de aviso não significam pior tempo: os critérios mudam com a área e o fenómeno.</p></section>
    <section><h3>Extremos nas estações</h3>${kinds.length ? kinds.map((m) => `<div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="best"><caption>${x.METRIC[m]}</caption><thead class="vh"><tr><th>Valor</th><th>Estação</th><th>Quando</th></tr></thead><tbody>${r.extremes.filter((e) => e.metric === m).map((e) =>
    `<tr><td><strong>${fmt(e.value)} ${e.unit}</strong></td><td>${esc(e.station)}${e.area ? ` (${esc(areaName(e.area))})` : ""}</td><td>${m === "rain_day" ? x.dayOf(Date.parse(e.time)) : `hora até ${x.when(Date.parse(e.time))}`}</td></tr>`).join("")}</tbody></table></div>`).join("") : "<p>Sem observações neste mês.</p>"}
      <p class="muted">Valores sem controlo de qualidade documentado. Temperatura e vento são médias de uma hora. O maior valor de cada estação, e as cinco estações com os mais extremos.</p></section>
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
    <p class="muted">${k.days} dias, de ${x.longDay(Date.parse(k.first))} a ${x.longDay(Date.parse(k.last))}.${rain ? " Só descreve: a média esconde acertos e erros de lugar e de hora." : " Desvio positivo: o modelo prevê mais do que foi medido."}</p>`;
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
    <section><h3>Avisos de chuva, e de vento nos Açores, e o que as estações mediram</h3>
      ${s?.warnings.results ? `${warningsHtml(s.warnings, "precipitacao", "Chuva (1 h e 6 h)")}${warningsHtml(s.warnings, "vento", "Vento médio nos Açores")}
        <p class="muted">${s.warnings.days} dias com avisos verificados e estações.</p>` : `<p>${x.missingDays(s?.warnings ?? { days: 0, days_needed: 182 })}</p><p class="muted">O resumo começa ao fim de uma época de chuva. Até lá, cada episódio de chuva já terminado tem a sua comparação na ficha.</p>`}
      <p class="muted">Uma estação é um ponto: chuva intensa entre estações não é medida. "Não observado nas estações" não quer dizer que não ocorreu. No continente e na Madeira o vento não entra, porque o critério usa rajadas.</p></section>
    <section>${["temp", "wind", "rain"].map((v) => modelHtml(s?.model[v], v)).join("")}
      <p class="muted">Compara o modelo ICON, do Deutscher Wetterdienst, com as estações do IPMA. Não avalia as previsões nem os avisos do IPMA. O modelo dá um valor para uma célula de 6 a 13 km, e a estação mede num ponto.</p></section>
    <p class="caption">Dados: ${link("comparison/days.csv", "dias")} e ${link("comparison/summary.json", "resumo")}.</p>`;
}

// ----------------------------------------------------------------------- start

const VIEWS = { list, episode: sheet, report, compare };
async function draw(focus) {
  const to = x.route(location.hash), mine = ++turn, now = Date.now();
  for (const a of nav) {
    if (a.dataset.view === (to.view === "episode" ? "list" : to.view)) a.setAttribute("aria-current", to.view === "episode" ? "true" : "page");
    else a.removeAttribute("aria-current");
  }
  let html;
  try {
    const index = await json("episodes/index.json");
    if (index) document.getElementById("read").textContent = `Última verificação dos avisos: ${x.when(Date.parse(index.last_check))}`;
    html = index ? await VIEWS[to.view](index, to, now, mine) : `${heading("Arquivo de avisos")}<p>A tabela de episódios ainda não foi feita. Aparece depois da próxima execução do arquivo.</p>`;
  } catch (e) {
    console.error(e);
    html = `${heading("Não foi possível ler o arquivo")}<p>Verifique a ligação e tente de novo. <a href="${esc(location.href)}" id="again">Tentar de novo</a></p>`;
  }
  if (mine !== turn) return;
  view.innerHTML = html;
  const title = document.getElementById("h-view");
  document.title = `${title.textContent}, arquivo de avisos`;
  if (focus) { title.focus({ preventScroll: true }); scrollTo(0, 0); }
}
addEventListener("hashchange", () => location.hash === "#h-view" || draw(true));
document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); document.getElementById("h-view").focus(); });
view.addEventListener("change", (e) => {
  if (e.target.id !== "month") return;
  location.hash = `${x.route(location.hash).view === "report" ? "relatorio" : "mes"}=${e.target.value}`;
});
view.addEventListener("click", (e) => {
  if (e.target.closest(".print")) print();
  if (e.target.closest("#again")) { e.preventDefault(); draw(true); }
});
// The texts of the warnings are printed even when they are closed on the page
let opened = [];
addEventListener("beforeprint", () => { opened = [...view.querySelectorAll(".versions details:not([open])")]; for (const d of opened) d.open = true; });
addEventListener("afterprint", () => { for (const d of opened) d.open = false; });
draw(false);
