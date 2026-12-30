// HTML of the side panel: summary of the place, warnings by phenomenon and civil protection.
// Pure functions, tested in tests/.
import { fireAt, FIRE } from "./extra.js";
import { AREAS, areaList, dayClock, esc, fmt, HOUR, LEVEL_NAME, LEVELS, local, stateAt, typeName, typeShort } from "./model.js";
import { KINDS } from "./occurrences.js";
import { dryText } from "./extremes.js";

/** Last notices of civil protection. The date is that of publication: the list of ANEPC does not say when they end. */
export function noticesHtml(file, now) {
  if (!file) return '<p class="muted">Não foi possível ler os avisos. Consulte a página da ANEPC.</p>';
  const list = file.notices.filter((n) => /^\d{4}-\d\d-\d\d$/.test(n.date) && n.url.startsWith("https://prociv.gov.pt/")).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 3), read = Date.parse(file.read_at);
  return `${now - read > 864e5 ? "<p><strong>Leitura com mais de um dia.</strong> Pode haver avisos mais recentes.</p>" : ""}<ul class="links">${list.map((n) => `<li><a href="${esc(n.url)}">${esc(n.title)}</a><small>Publicado a ${n.date.split("-").reverse().join("/")}</small></li>`).join("")}</ul>
    <p class="muted">Os 3 mais recentes, lidos ${dayClock(read)}. Um aviso pode já ter terminado: confirme o período no texto.</p>`;
}
export const TABS = ["resumo", "avisos", "protecao", "tempo", "mar", "arquivo"];

/** Age from which the occurrences are said to be old. */
export const OLD = 3 * HOUR;
/** `dots` is the variable of the stations that goes with the row. */
const go = (tab, title, value, dots = "") => `<button type="button" class="go" data-tab="${tab}"${dots ? ` data-dots="${dots}"` : ""}><span>${title}</span><strong>${value}</strong></button>`;
/** One line for each subject, with the way to its tab. Lines without data are left out,
 *  except the warnings: not being able to read them has to be said. */
export function summaryHtml({ warnings, now, top, forecast, open, fire, failed, inland, doubt, silent, openAt }) {
  const rows = [go("avisos", "Avisos IPMA", !warnings ? (failed ? "Indisponíveis" : "A ler…") : `${warningText(warnings, now, doubt ? "Por confirmar" : "Nenhum")}${inland && warnings.some((w) => w.end > now && typeShort(w.type) === "Mar") ? `<small>O aviso do mar é para a costa do distrito. ${esc(inland)} não tem costa.</small>` : ""}`)];
  const [cold, hot, rain, wind] = ["cold", "hot", "rain", "wind"].map((k) => top?.[k][0]);
  const at = (x) => `<small>${esc(x.name)}</small>`; // the station: it can be in another municipality
  if (hot && cold) rows.push(go("tempo", "Temperatura, 24 h", cold.value === hot.value ? `${fmt(hot.value)} °C${at(hot)}` : `${fmt(cold.value)} a ${fmt(hot.value)} °C<small>${esc(cold.name)}${cold.name === hot.name ? "" : ` e ${esc(hot.name)}`}</small>`, "temp"));
  if (top) rows.push(go("tempo", "Mais chuva, 24 h", rain ? `${rain.least ? "pelo menos " : ""}${fmt(rain.value)} mm<small>${esc(rain.name)}${rain.least ? `, em ${rain.hours} h com dados` : ""}</small>` : dryText(top), "rain24"));
  if (!top && silent) rows.push(go("tempo", "Medido, 24 h", "Indisponível"));
  if (wind) rows.push(go("tempo", "Vento médio, 24 h", `até ${fmt(wind.value, 0)} km/h${at(wind)}`, "wind"));
  if (forecast) {
    rows.push(go("tempo", "Previsão, 72 h", `${fmt(forecast.rain, 0)} mm${forecast.gust ? `, rajadas de ${fmt(forecast.gust.v, 0)} km/h` : ""}`));
    if (forecast.wave) rows.push(go("mar", "Ondas previstas", `${fmt(forecast.wave.v)} m, ${dayClock(forecast.wave.t)}`));
  }
  if (open) rows.push(go("protecao", "Ocorrências", `${open.length ? `${open.length} em aberto` : "Nenhuma em aberto"}${openAt && now - openAt > OLD ? `<small>Dados de ${dayClock(openAt)}, podem estar desatualizados</small>` : ""}`));
  if (fire) rows.push(go("protecao", "Perigo de incêndio", fire));
  return rows.join("");
}
/** Phenomena with their highest level: those in force, or the next ones. */
export function warningText(warnings, now, none = "Nenhum") {
  for (const [state, note] of [["on", ""], ["future", " mais tarde"]]) {
    const top = new Map();
    for (const w of warnings) if (stateAt(w, now) === state && !(LEVELS[top.get(w.type)] >= LEVELS[w.level])) top.set(w.type, w.level);
    if (top.size) return `${[...top].sort((a, b) => LEVELS[b[1]] - LEVELS[a[1]]).map(([t, l]) => `${esc(typeShort(t))}, ${LEVEL_NAME[l]}`).join("; ")}${note}`;
  }
  return none;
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

/** Levels and times in words, without repeating the day: "Qui 03:00 amarelo, 09:00 laranja, até sex 18:00". */
export function stepsText(steps) {
  let day = "";
  const say = (t) => { const l = local(t), out = l.date === day ? l.time : `${l.week} ${l.time}`; day = l.date; return out; };
  const parts = steps.flatMap((w, i) => {
    const next = steps[i + 1], text = [`${say(w.start)} ${LEVEL_NAME[w.level]}`];
    if (!next || next.start > w.end) text.push(`até ${say(w.end)}`);
    return text;
  });
  return typeName(parts[0]) + parts.slice(1).map((p) => `, ${p}`).join("");
}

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
export const row = (name, value, note = "") => `<li><span>${name}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}</li>`;
export const openHtml = (list) => `<ul class="facts">${Object.entries(KINDS).map(([k, [name]]) => row(name, list.filter((o) => o.kind === k).length)).join("")}</ul>`;
