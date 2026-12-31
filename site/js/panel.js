// HTML of the side panel: summary of the place, warnings by phenomenon and civil protection.
// Pure functions, tested in tests/.
import { fireAt, FIRE } from "./extra.js";
import { AREAS, areaList, dayClock, esc, fmt, HOUR, LEVEL_NAME, LEVELS, local, period, stateAt, typeName, typeShort } from "./model.js";
import { KINDS } from "./occurrences.js";
import { dryText, plausible } from "./extremes.js";

/** Civil protection of each region: name, start of the address of a notice, page with all, file of the archive. */
export const CIVIL = { c: ["ANEPC", "https://prociv.gov.pt/", "https://prociv.gov.pt/pt/avisos-a-populacao/", "latest"],
  a: ["SRPCBA, Açores", "https://www.prociv.azores.gov.pt/", "https://www.prociv.azores.gov.pt/alertas/", "latest-a"],
  m: ["SRPC, Madeira", "https://procivmadeira.pt/", "https://procivmadeira.pt/noticias/", "latest-m"] };
/** For Madeira, the municipalities with notices that can be read join the regional service. */
const MADEIRA = { m: ["Serviço Regional de Proteção Civil", CIVIL.m[1]], "m-santacruz": ["Câmara de Santa Cruz", "https://www.cm-santacruz.pt/"],
  "m-funchal": ["Câmara do Funchal", "https://www.funchal.pt/"], "m-portosanto": ["Câmara do Porto Santo", "https://cm-portosanto.pt/"] };
export const NOTICE_FILES = { ...Object.fromEntries(Object.entries(CIVIL).map(([r, x]) => [r, x[3]])), ...Object.fromEntries(Object.keys(MADEIRA).map((r) => [r, `latest-${r}`])) };
/** Page of civil protection of each municipality of Madeira. */
const TOWN_PAGES = [["Calheta", "https://www.cmcalheta.pt/pt/atividade-municipal/protecao-civil/conceito"], ["Câmara de Lobos", "https://www.cm-camaradelobos.pt/servicos/protecao-civil/servico-municipal-de-protecao-civil"],
  ["Funchal", "https://www.funchal.pt/areas-intervencao/protecao-civil/"], ["Machico", "https://cm-machico.pt/municipal/machico-atua/protecao-civil-smpc"], ["Ponta do Sol", "https://www.cm-pontadosol.pt/viver/concelho/protecao-civil/enquadramento-legal"],
  ["Porto Moniz", "https://www.portomoniz.pt/pt/concelho/noticias/protecao-civil"], ["Porto Santo", "https://cm-portosanto.pt/protecao-civil/"], ["Ribeira Brava", "https://www.cm-ribeirabrava.pt/"],
  ["Santa Cruz", "https://www.cm-santacruz.pt/index.php/avisos-da-protecao-civil"], ["Santana", "https://www.cm-santana.com/areas-de-atuacao/servicos-municipais/protecao-civil/protecao-civil-de-santana"], ["São Vicente", "https://cm-saovicente.pt/atividade-municipal/onde-atuamos/protecao-civil"]];
const RECENT = 7;
const usable = (file, host, now) => file.notices.filter((x) => /^\d{4}-\d\d-\d\d$/.test(x.date) && x.url.startsWith(host) && now - Date.parse(x.date) < KEEP * 864e5);
const published = (date) => `Publicado a ${date.split("-").reverse().join("/")}`;
/** One list for Madeira, the newest first, with the service that published each notice. */
function madeiraHtml(files, now, region) {
  const sources = Object.entries(MADEIRA), missing = sources.filter(([r]) => !files[r]).map(([, [name]]) => name), read = sources.filter(([r]) => files[r]).map(([r]) => Date.parse(files[r].read_at));
  const all = sources.flatMap(([r, [name, host]]) => (files[r] ? usable(files[r], host, now).map((x) => ({ ...x, name })) : [])).sort((a, b) => b.date.localeCompare(a.date));
  const list = (l) => `<ul class="links">${l.map((x) => `<li><a href="${esc(x.url)}">${esc(x.title)}</a><small>${x.name}. ${published(x.date)}</small></li>`).join("")}</ul>`;
  const recent = all.filter((x) => now - Date.parse(x.date) < (RECENT + 1) * 864e5), before = all.filter((x) => !recent.includes(x)).slice(0, 10), oldest = Math.min(...read);
  return `<h3>Proteção Civil da Madeira</h3>${read.length && now - oldest > 864e5 ? "<p><strong>Há leituras com mais de um dia.</strong> Pode haver avisos mais recentes.</p>" : ""}${
    recent.length ? list(recent) : read.length ? `<p>Nenhum aviso publicado nos últimos ${RECENT} dias${missing.length ? " nas páginas lidas" : ""}.</p>` : ""}${
    missing.length ? `<p class="muted">Não foi possível ler: ${missing.join(", ")}.</p>` : ""}${
    before.length ? `<details><summary>Anteriores (${before.length})</summary>${list(before)}</details>` : ""}${
    region ? `<details><summary>Proteção civil nas 11 câmaras</summary><ul class="towns">${TOWN_PAGES.map(([name, url]) => `<li><a href="${url}">${name}</a></li>`).join("")}</ul></details>` : ""}
    <p class="muted">${read.length ? `Lido ${dayClock(oldest)}. ` : ""}Fontes: Serviço Regional e câmaras de Santa Cruz, Funchal e Porto Santo. Nas outras câmaras não foi encontrada uma lista de avisos. <a href="${CIVIL.m[2]}">Página do serviço regional</a></p>`;
}
/** Days that a notice stays on the page: the lists do not say in a fixed way when it ends. */
const KEEP = 90;
/** Last notices of civil protection, of one region or, with none chosen, of the three. `files` by region:
 *  null when it could not be read. The date is that of publication. */
export function noticesHtml(files, now, region = "") {
  const n = region ? 3 : 2;
  return Object.entries(CIVIL).filter(([r]) => !region || r === region).map(([r, [name, host, all]]) => {
    if (r === "m") return madeiraHtml(files, now, region);
    const file = files[r], more = `<a href="${all}">Ver todos na página ${r === "c" ? "da ANEPC" : "do serviço regional"}</a>`, title = region ? "" : `<h3>${name}</h3>`;
    if (!file) return `${title}<p class="muted">Não foi possível ler os avisos. ${more}</p>`;
    const read = Date.parse(file.read_at), list = usable(file, host, now).sort((a, b) => b.date.localeCompare(a.date)).slice(0, n);
    return `${title}${now - read > 864e5 ? "<p><strong>Leitura com mais de um dia.</strong> Pode haver avisos mais recentes.</p>" : ""}${list.length ? `<ul class="links">${list.map((x) => `<li><a href="${esc(x.url)}">${esc(x.title)}</a><small>${published(x.date)}</small></li>`).join("")}</ul>` : `<p>Nenhum aviso com menos de ${KEEP} dias na página deste serviço.</p>`}
    <p class="muted">Lido ${dayClock(read)}. ${more}</p>`;
  }).join("");
}
/** What to say where there is no public list of occurrences: no data is not the same as no occurrences. */
export const noOccurrences = (region) => `<p><strong>Sem dados públicos de ocorrências ${region === "a" ? "nos Açores" : "na Madeira"}.</strong> Isto não significa que não haja ocorrências.</p>
  <p class="muted">A ANEPC só cobre o continente. Aqui responde ${region === "a" ? 'o <a href="https://www.prociv.azores.gov.pt/">Serviço Regional de Proteção Civil e Bombeiros dos Açores</a>' : 'o <a href="https://procivmadeira.pt/">Serviço Regional de Proteção Civil da Madeira</a>'}.</p>`;
export const noFireIndex = (region) => (region === "m" ? '<p>O IPMA publica este índice para a Madeira só em mapa, sem valores por município. <a href="https://www.ipma.pt/pt/riscoincendio/rcm.md/index.jsp">Ver o mapa no IPMA</a></p>' : '<p class="muted">Não foi encontrado este índice do IPMA para os Açores.</p>');
export const TABS = ["resumo", "avisos", "protecao", "tempo", "mar", "arquivo"];

/** Age from which the occurrences are said to be old. */
export const OLD = 3 * HOUR;
/** `dots` is the variable of the stations that goes with the row. */
const go = (tab, title, value, dots = "") => `<button type="button" class="go" data-tab="${tab}"${dots ? ` data-dots="${dots}"` : ""}><span>${title}</span><strong>${value}</strong></button>`;
/** Last 24 h of a place in three small charts, without axes: the values are in words beside them.
 *  Temperature: from the lowest to the highest of all stations in each hour. Rain and wind: the station that is named. */
export function sparks(list, top, now) {
  const W = 120, H = 36, hours = Array.from({ length: 25 }, (_, i) => Math.floor(now / HOUR) * HOUR - (24 - i) * HOUR), x = (i) => (i / 24) * W;
  const per = (rows, field) => { const at = new Map(rows.filter((r) => plausible(field, r[field])).map((r) => [Math.floor(r.t / HOUR) * HOUR, r[field]])); return hours.map((h) => at.get(h) ?? null); };
  const out = {}, svg = (body) => `<svg class="mini" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;
  if (list.length < 2) Object.defineProperty(out, "one", { value: true });
  const of = (k) => list.find((s) => s.id === top[k][0]?.id)?.rows ?? [];
  const all = list.map((s) => per(s.rows, "temp")), band = hours.map((_, i) => { const v = all.map((a) => a[i]).filter((n) => n !== null); return v.length ? [i, Math.min(...v), Math.max(...v)] : null; }).filter(Boolean);
  if (band.length > 2) {
    const lo = Math.min(...band.map((b) => b[1])), hi = Math.max(...band.map((b) => b[2])), y = (v) => (H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4)).toFixed(1);
    if (list.length > 1) out.temp = svg(`<path class="band" d="M${band.map((b) => `${x(b[0])} ${y(b[2])}`).join("L")}L${band.toReversed().map((b) => `${x(b[0])} ${y(b[1])}`).join("L")}Z"/>`);
    else out.temp = svg(`<path class="line" d="M${band.map((b) => `${x(b[0])} ${y(b[2])}`).join("L")}"/>`);
  }
  const rain = per(of("rain"), "rain"), most = Math.max(0, ...rain), top5 = Math.max(5, most); // light rain stays low
 
  if (most > 0) out.rain = svg(rain.map((v, i) => (v ? `<rect x="${(i * W) / 25}" y="${(H - Math.max(1.5, (v / top5) * (H - 2))).toFixed(1)}" width="3.6" height="${Math.max(1.5, (v / top5) * (H - 2)).toFixed(1)}"/>` : "")).join(""));
  const wind = per(of("wind"), "wind"), peak = Math.max(40, ...wind);
  // A missing hour breaks the line, and an hour alone is a dot
  if (wind.filter((v) => v !== null).length > 2) out.wind = svg(`<path class="line" d="${wind.map((v, i) => (v === null ? "" : `${i && wind[i - 1] !== null ? "L" : "M"}${x(i)} ${(H - 2 - (v / peak) * (H - 4)).toFixed(1)}${v !== null && (wind[i - 1] ?? null) === null && (wind[i + 1] ?? null) === null ? "h.01" : ""}`)).join("")}"/>`);
  return out;
}
/** A measured value in large type, with its small chart. */
const big = (title, value, note, dots, chart = "") => `<button type="button" class="big" data-tab="tempo" data-dots="${dots}"><span>${title}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}${chart}</button>`;
/** One line for each subject, with the way to its tab. Lines without data are left out,
 *  except the warnings: not being able to read them has to be said. */
export function summaryHtml({ warnings, now, top, forecast, open, fire, failed, inland, doubt, silent, openAt, charts = {}, where = "", at = now }) {
  const [cold, hot, rain, wind] = ["cold", "hot", "rain", "wind"].map((k) => top?.[k][0]), unit = (n, u) => `${n}<i> ${u}</i>`, main = [];
  if (hot && cold) main.push(big("Temperatura", unit(cold.value === hot.value ? fmt(hot.value) : `${fmt(cold.value)} a ${fmt(hot.value)}`, "°C"), `${esc(cold.name)}${cold.name === hot.name ? "" : ` e ${esc(hot.name)}`}`, "temp", charts.temp));
  if (top) main.push(rain ? big("Mais chuva", `${rain.least ? "≥ " : ""}${unit(fmt(rain.value), "mm")}`, `${esc(rain.name)}${rain.least ? `, em ${rain.hours} h com dados` : ""}`, "rain24", charts.rain) : (top.whole ? big("Chuva", unit("0", "mm"), dryText(top), "rain24") : big("Chuva", "–", dryText(top), "rain24")));
  if (wind) main.push(big("Vento médio mais forte", unit(fmt(wind.value, 0), "km/h"), esc(wind.name), "wind", charts.wind));
  const rows = [go("avisos", "Avisos IPMA", !warnings ? (failed ? "Indisponíveis" : "A ler…") : `${warningText(warnings, at, doubt ? "Por confirmar" : "Nenhum")}${inland && warnings.some((w) => w.end > now && typeShort(w.type) === "Mar") ? `<small>O aviso do mar é para a costa do distrito. ${esc(inland)} não tem costa.</small>` : ""}`)];
  if (!top && silent) rows.push(go("tempo", "Medido, 24 h", "Indisponível"));
  if (forecast) {
    rows.push(go("tempo", "Previsão, 72 h", `${fmt(forecast.rain, 0)} mm${forecast.gust ? `, rajadas de ${fmt(forecast.gust.v, 0)} km/h` : ""}`));
    if (forecast.wave) rows.push(go("mar", "Ondas previstas", `${fmt(forecast.wave.v)} m, ${dayClock(forecast.wave.t)}`));
  }
  if (open) rows.push(go("protecao", "Ocorrências", `${open.length ? `${open.length} em aberto` : "Nenhuma em aberto"}${openAt && now - openAt > OLD ? `<small>Dados de ${dayClock(openAt)}, podem estar desatualizados</small>` : ""}`));
  if (fire) rows.push(go("protecao", "Perigo de incêndio", fire));
  return `${rows.shift()}${main.length ? `<div class="bigs"><h3>Medido nas últimas 24 h${where}</h3>${main.join("")}${Object.keys(charts).length ? `<p class="muted">Gráficos das últimas 24 h: ${charts.one ? "" : "temperatura mínima e máxima no local; "}${charts.one ? "temperatura, " : ""}chuva e vento na estação indicada.</p>` : ""}</div>` : ""}${rows.join("")}`;
}
/** Phenomena with their highest level: those in force, or the next ones. */
export function warningText(warnings, now, none = "Nenhum") {
  for (const [state, note] of [["on", ""], ["future", " previsto"]]) {
    const top = new Map(), start = new Map();
    for (const w of warnings) if (stateAt(w, now) === state) {
      if (!(LEVELS[top.get(w.type)] >= LEVELS[w.level])) top.set(w.type, w.level);
      const key = w.type + w.level; start.set(key, Math.min(start.get(key) ?? Infinity, w.start));
    }
    // Later warnings: the lower levels that come before the highest are also named
    const names = (t, l) => Object.keys(LEVELS).filter((x) => x === l || (state === "future" && start.get(t + x) < start.get(t + l) && LEVELS[x] < LEVELS[l])).sort((a, b) => LEVELS[a] - LEVELS[b]).map((x) => LEVEL_NAME[x]).join(" e ");
    if (top.size) return `${[...top].sort((a, b) => LEVELS[b[1]] - LEVELS[a[1]]).map(([t, l]) => `${esc(typeShort(t))}: ${names(t, l)}${note}${note && names(t, l).includes(" ") ? "s" : ""}`).join("; ")}`;
  }
  return none;
}

/** Areas with the same warnings at the same times share a row of the timeline. @param alone areas that keep their own */
export function together(rows, alone = []) {
  const groups = new Map();
  for (const r of rows) {
    const key = alone.includes(r.area) ? r.area : r.warnings.map((w) => [w.type, w.level, w.start, w.end].join()).sort().join("|");
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()];
}

/** Warnings together by phenomenon. Areas with the same levels at the same times share a row. */
export function phenomena(warnings, t) {
  const types = new Map();
  for (const w of warnings) {
    if (!types.has(w.type)) types.set(w.type, new Map());
    const areas = types.get(w.type);
    areas.set(w.area, [...(areas.get(w.area) ?? []), w]);
  }
  const rank = (list) => {
    const at = ["on", "future", "past"].findIndex((s) => list.some((w) => stateAt(w, t) === s)), state = ["on", "future", "past"][at];
    return at * 10 - Math.max(...list.filter((w) => stateAt(w, t) === state).map((w) => LEVELS[w.level]));
  };
  return [...types].map(([type, areas]) => {
    const rows = new Map();
    for (const [area, list] of areas) {
      const steps = list.sort((a, b) => a.start - b.start || a.end - b.end), id = [type, ...steps.map((w) => [w.level, w.start, w.end, w.text])].join("|");
      if (!rows.has(id)) rows.set(id, { id, type, areas: [], steps });
      rows.get(id).areas.push(area);
    }
    const all = [...rows.values()].map((r) => ({ ...r, areas: r.areas.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)), rank: rank(r.steps), state: stateOf(r.steps, t) }));
    return { type, rows: all.sort((a, b) => a.rank - b.rank || a.steps[0].start - b.steps[0].start), rank: Math.min(...all.map((r) => r.rank)) };
  }).sort((a, b) => a.rank - b.rank);
}
const ORDER = Object.keys(AREAS); // north to south
const stateOf = (steps, t) => ["on", "future"].find((s) => steps.some((w) => stateAt(w, t) === s)) ?? "past";

/** Levels and times in words: "Amarelo: qui 03:00 às 09:00. Laranja: qui 09:00 a sex 06:00". */
export const stepsText = (steps) => steps.map((w) => `${typeName(LEVEL_NAME[w.level])}: ${period(w.start, w.end)}`).join(". ");

/** Time covered by the bars of a list of warnings: from the chosen time to the last end. */
export function spanOf(warnings, t) {
  const from = Math.floor(t / HOUR) * HOUR;
  return { from, to: Math.max(from + 24 * HOUR, ...warnings.map((w) => w.end)) };
}
const bar = (steps, t, { from, to }) => {
  const x = (v) => (Math.min(1, Math.max(0, (v - from) / (to - from))) * 100).toFixed(2);
  return `<span class="steps" aria-hidden="true">${steps.filter((w) => w.end > from && w.start < to).map((w) =>
    `<i class="${w.level} ${stateAt(w, t)}" style="left:${x(w.start)}%;width:${(x(w.end) - x(w.start)).toFixed(2)}%">${x(w.end) - x(w.start) > 22 ? typeName(LEVEL_NAME[w.level]) : ""}</i>`).join("")}</span>`;
};
/** Days under the bars. */
function axis({ from, to }) {
  const days = [];
  for (let t = from; t < to; t += HOUR) { const l = local(t); if (t === from || l.time === "00:00") days.push([t, l]); }
  const kept = days.filter(([t], i) => ((days[i + 1]?.[0] ?? to) - t) / (to - from) > 0.12);
  return `<p class="days" aria-hidden="true">${kept.map(([t, l]) => `<span style="left:${(((t - from) / (to - from)) * 100).toFixed(2)}%">${typeName(l.week)} ${l.day}</span>`).join("")}</p>`;
}

const STATE = { on: "em vigor", future: "por começar", past: "terminado" };
/** `glyph` is the class of the symbol of a phenomenon; `short` and `detail` add what stations measured. */
export function phenomenaHtml(list, t, { span, isOpen, isChosen, glyph, short, detail }) {
  return list.map(({ type, rows }) => {
    const state = rows[0].state, level = rows[0].steps.filter((w) => state === "past" || stateAt(w, t) === state).reduce((a, w) => (LEVELS[w.level] > LEVELS[a] ? w.level : a), "yellow");
    return `<div class="phenomenon"><h3><span class="glyph ${glyph(type)} ${level} ${state}"></span>${esc(typeName(type))}<small>${STATE[state]}</small></h3>
      <ul class="cards">${rows.map((r) => {
        const open = isOpen(r);
        return `<li class="card ${open || isChosen(r) ? "sel" : ""} ${r.state}"><button type="button" data-group="${esc(r.id)}" aria-expanded="${open}"><span class="text"><strong class="areas">${esc(areaList(r.areas))}</strong>${bar(r.steps, t, span)}<span class="say">${stepsText(r.steps)}</span>${short(r)}</span></button>${open ? `<div class="detail">${detail(r)}</div>` : ""}</li>`;
      }).join("")}</ul>${axis(span)}</div>`;
  }).join("");
}

/** Highest class of fire risk among municipalities, for a day: "Moderado, em 3 de 16 municípios". */
export function fireText(days, t, towns) {
  const day = fireAt(days, t), values = towns.map((x) => day?.values.get(x.code)).filter(Boolean);
  if (!values.length) return "";
  const top = Math.max(...values), count = values.filter((v) => v === top).length;
  return values.length === 1 ? FIRE[top - 1][0] : `${FIRE[top - 1][0]}, em ${count === values.length ? `todos os ${count}` : `${count} de ${values.length}`} municípios`;
}
/** Fire risk of a day in a place: how many municipalities are in each class, from the lowest,
 *  and the names of those in the highest class when they are few. Null without values. */
export function fireDay(days, t, towns, most = 10) {
  const day = fireAt(days, t), known = towns.filter((x) => day?.values.get(x.code));
  if (!known.length) return null;
  const groups = FIRE.map(([name], i) => [name, known.filter((x) => day.values.get(x.code) === i + 1)]).filter(([, l]) => l.length), [name, top] = groups.at(-1);
  if (known.length === 1) return { value: name, note: "" };
  const value = groups.length === 1 ? `${name} em todos os ${known.length} municípios` : groups.map(([n, l], i) => `${n} em ${l.length}${i ? "" : l.length === 1 ? " município" : " municípios"}`.replaceAll(" ", "\u00a0")).join(", ");
  return { value, note: groups.length > 1 && top.length <= most ? `${name}: ${top.map((x) => esc(x.name)).sort((a, b) => a.localeCompare(b, "pt")).join(", ")}.` : "" };
}
export const row = (name, value, note = "") => `<li><span>${name}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}</li>`;
export const openHtml = (list) => `<ul class="facts">${Object.entries(KINDS).map(([k, [name]]) => row(name, list.filter((o) => o.kind === k).length)).join("")}</ul>`;
