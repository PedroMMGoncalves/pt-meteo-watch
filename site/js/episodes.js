// Pure functions of the archive page: episodes, monthly reports and comparisons. No DOM,
// tested in tests/. The files are made by scripts/episodes.py, report.py and compare.py.
import { AREAS, areaName, fmt, HOUR, LEVEL_NAME, LEVELS, local, regionOf, typeName } from "./model.js";

/** Codes go into addresses and class names, so they never have the characters of HTML. */
const CODES = /^(id|idEstacao|merged_into|level\w*)$/;
const value = (k, v = "") => (CODES.test(k) ? v.replace(/[<>"'&]/g, "") : v);
/** Rows of a CSV as objects. Texts of the warnings have commas, quotes and line breaks. */
export function parseCsv(text) {
  const rows = [[]];
  let cell = "", quoted = false;
  const s = text.replaceAll("\r\n", "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1).push(cell);
      cell = "";
      if (c === "\n") rows.push([]);
    } else cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  const [head, ...body] = rows.filter((r) => r.length);
  return (body ?? []).map((r) => Object.fromEntries(head.map((k, i) => [k, value(k, r[i])])));
}

const TIMES = ["start_first", "end_first", "start_last", "end_last", "first_seen", "not_seen_at", "max_seen", "max_not_seen_at",
  "max_start", "last_seen", "outcome_seen", "seen", "start", "end", "time", "through"];
const time = (v) => (v ? Date.parse(v) : null);
const withTimes = (r) => ({ ...r, ...Object.fromEntries(TIMES.filter((k) => k in r).map((k) => [k, time(r[k])])) });
/** Rows of an episode table, with times in ms and null where there is none. */
export const parseTable = (text) => parseCsv(text).map(withTimes);

/** Versions of one episode: [{version, seen, change, segments: [{level, start, end, text}]}]. */
export function versionsOf(rows, id) {
  const out = [];
  for (const r of rows) {
    if (r.id !== id) continue;
    if (out.at(-1)?.version !== r.version) out.push({ version: r.version, seen: r.seen, before: r.not_seen_at, change: r.change, segments: [] });
    if (r.level) out.at(-1).segments.push({ level: r.level, start: r.start, end: r.end, text: r.text });
  }
  return out;
}

// ---------------------------------------------------------------------- words

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
export const monthName = (key) => `${MONTHS[+key.slice(5, 7) - 1]} de ${key.slice(0, 4)}`;
export const nextMonth = (key) => new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 1)).toISOString().slice(0, 7);
/** "qui 31 dez, 06:00", in the time of mainland Portugal. */
export const when = (t) => { const l = local(t); return `${dayOf(t)},\u00a0${l.time}`; };
export const dayOf = (t) => { const l = local(t); return `${l.week} ${l.day} ${SHORT[+l.date.slice(5, 7) - 1]}`; };
export const longDay = (t) => { const l = local(t); return `${l.day} de ${MONTHS[+l.date.slice(5, 7) - 1]} de ${l.date.slice(0, 4)}`; };
/** Period of a warning; the day is not repeated. */
export const span = (a, b) => (local(a).date === local(b).date ? `${dayOf(a)},\u00a0${local(a).time} às ${local(b).time}` : `${when(a)} a ${when(b)}`);

const whole = (h) => { const n = Math.round(Math.abs(h)); return n < 1 ? "menos de 1 h" : `${n} h`; };
const side = (h) => `${whole(h)} ${h < 0 ? "depois" : "antes"} do início`;
/** Time between the publication and the start, which the checks only bound. */
export function leadText(min, max) {
  const a = Number(min);
  if (max === "") return a < 0 ? "Já estava em vigor na primeira verificação do arquivo: antecedência desconhecida."
    : `Pelo menos ${whole(a)} antes do início. Já estava publicado na primeira verificação do arquivo.`;
  const b = Number(max);
  if (whole(a) === whole(b) && a < 0 === b < 0) return `${side(a)[0].toUpperCase()}${side(a).slice(1)}.`;
  return a >= 0 ? `Entre ${whole(a)} e ${whole(b)} antes do início.` : `Entre ${side(b)} e ${side(a)}.`;
}

const CHANGE = { new: "Primeira versão", raised: "subiu de nível", lowered: "desceu de nível", period: "período alterado",
  text: "texto alterado", again: "publicado de novo", withdrawn: "retirado" };
export const changeText = (change) => { const s = change.split(";").map((c) => CHANGE[c] ?? c).join(" e "); return s[0].toUpperCase() + s.slice(1); };

// -------------------------------------------------------------------- episodes

const STALE = 3 * HOUR;
/** Level of the segments that contain t, or null. */
const levelAt = (segments, t) => segments.filter((s) => s.start <= t && t < s.end).map((s) => s.level)
  .reduce((a, b) => (a && LEVELS[a] >= LEVELS[b] ? a : b), null);

/** State of an episode now: {key: future|on|past, text, note}. The file can be older than the
 *  page, so an open episode is read with the clock, and with the time of the last check. */
export function stateOf(e, versions, now, checked) {
  if (e.outcome === "merged") return { key: "past", text: "Junto a outro episódio", note: "" };
  if (e.outcome === "withdrawn") {
    const between = e.last_seen && e.last_seen !== e.outcome_seen ? `Retirado entre ${when(e.last_seen)} e ${when(e.outcome_seen)}.` : "";
    return { key: "past", text: e.outcome_seen <= e.start_last ? "Retirado antes de começar" : "Retirado antes do fim", note: between };
  }
  if (e.outcome === "ended") {
    const blind = (e.end_last - e.last_seen) / HOUR;
    return { key: "past", text: "Terminado", note: blind > 3 ? `Sem verificação nas últimas ${whole(blind)} antes do fim: pode ter mudado ou sido retirado.` : "" };
  }
  const old = now - checked > STALE ? `Segundo a última verificação do arquivo, ${when(checked)}. Pode ter mudado depois.` : "";
  if (now >= e.end_last) return { key: "past", text: "Terminado", note: `Período já passado. ${old || "Fim ainda por confirmar pelo arquivo."}` };
  const level = levelAt(versions?.at(-1)?.segments ?? [], now);
  if (now < e.start_last) return { key: "future", text: "Ainda não começou", note: old };
  return { key: "on", text: level ? `Em vigor, ${LEVEL_NAME[level]}` : "Em vigor", note: old };
}

const ORDER = Object.keys(AREAS);
export const areaOrder = (a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99);
/** Episodes of the same type that start on the same day (mainland time), newest day first. */
export function groupEpisodes(list) {
  const groups = new Map();
  for (const e of list) {
    const day = local(e.start_first).date, key = `${day}|${e.type}`;
    if (!groups.has(key)) groups.set(key, { key, day, type: e.type, start: e.start_first, episodes: [] });
    const g = groups.get(key);
    g.start = Math.min(g.start, e.start_first);
    g.episodes.push(e);
  }
  return [...groups.values()].map((g) => ({ ...g, level: g.episodes.reduce((a, e) => (LEVELS[e.level_max] > LEVELS[a] ? e.level_max : a), "yellow"),
    episodes: g.episodes.sort((a, b) => areaOrder(a.area, b.area)) }))
    .sort((a, b) => b.day.localeCompare(a.day) || a.type.localeCompare(b.type));
}

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "") && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
/** Place and days of the report of an event; from and to are empty when they are not valid. */
function eventOf(q) {
  const area = q.get("area") ?? "", from = q.get("de"), to = q.get("a") ?? from, ok = isDay(from) && isDay(to) && from <= to;
  return { area: area in AREAS || /^([cma]|\d{4})$/.test(area) ? area : "", from: ok ? from : "", to: ok ? to : "" };
}

/** Address after "#": the list, one episode, a monthly report or the comparisons. */
export function route(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const show = /^(rain|temp|wind|other)$/.test(q.get("ver") ?? "") ? { show: q.get("ver") } : {}; // variable of the sheet of a station
  const id = q.get("episodio"), month = /^\d{4}-(0[1-9]|1[0-2])$/;
  const date = id?.match(/^[A-Z]{3}-[a-z0-9-]+-(\d{4})(0[1-9]|1[0-2])\d{2}T\d{4}(-\d+)?$/);
  if (date) return { view: "episode", id, month: `${date[1]}-${date[2]}` };
  if (q.has("relatorio")) return { view: "report", month: month.test(q.get("relatorio")) ? q.get("relatorio") : null };
  if (q.has("evento")) return { view: "event", ...eventOf(q) };
  if (q.has("extremos")) return { view: "ranks" };
  if (q.has("epoca")) return { view: "season" };
  if (q.has("albufeiras")) return { view: "dams" };
  if (q.has("horas")) return { view: "hours", period: /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(q.get("horas")) ? q.get("horas") : null, type: q.get("fenomeno") ?? "" };
  if (q.has("tempestades")) return { view: "storms" };
  const shown = { at: isDay(q.get("dia")) ? q.get("dia") : "", measure: /^(rain|wind_max|tmax|tmin)$/.test(q.get("ver") ?? "") ? q.get("ver") : "rain", station: /^(snirh-\d+|\d{4,12})$/.test(q.get("em") ?? "") ? q.get("em") : "" };
  if (/^[a-z][a-z0-9-]{1,40}$/.test(q.get("tempestade") ?? "")) return { view: "storm", id: q.get("tempestade"), ...shown };
  if (q.has("dia")) return { view: "day", ...shown };
  if (q.has("comparar")) return { view: "side", list: q.get("comparar"), measure: /^(rain|temp|tmax|tmin|humidity|wind_max|radiation)$/.test(q.get("ver") ?? "") ? q.get("ver") : "rain" };
  if (q.has("comparacao")) return { view: "compare" };
  const place = (v) => (/^([A-Z]{3}|[cma])$/.test(v ?? "") ? v : "c"), net = q.get("rede");
  if (q.has("estacoes")) return { view: "stations", area: place(q.get("area")), net: /^[ISA]$/.test(net ?? "") ? net : "T" };
  if (q.has("normais")) {
    const period = q.get("periodo"), id = q.get("normais");
    return { view: "climate", id: /^(snirh-\d+|ipma-\w+|\d{4,12})$/.test(id) ? id : null, area: place(q.get("area")), period: /^(1961-1990|1971-2000|1981-2010|1991-2020)$/.test(period ?? "") ? period : "1991-2020", measure: /^(rain|temp|tmin|tmax)$/.test(q.get("ver") ?? "") ? q.get("ver") : "rain" };
  }
  if (q.has("estado")) return { view: "state" };
  if (/^(\d{4,12}|LP[A-Z]{2})$/.test(q.get("estacao") ?? "")) {
    const at = q.get("em") ?? "";
    return { view: "station", id: q.get("estacao"), at: /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(at) ? at : "", ...show };
  }
  if (q.has("historico")) {
    const id = q.get("historico"), at = q.get("em"), area = q.get("area");
    return { view: "history", id: /^(snirh-\d+|ipma-\w+)$/.test(id) ? id : null, at: /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(at ?? "") ? at : "", area: /^([A-Z]{3}|[cma])$/.test(area ?? "") ? area : "c", full: q.get("completa") === "1", ...show };
  }
  if (q.has("estatisticas")) {
    const period = q.get("estatisticas"), area = q.get("area");
    return { view: "stats", period: /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(period) ? period : null, area: /^([A-Z]{3}|[cma])$/.test(area ?? "") ? area : "c", by: q.get("por") };
  }
  return { view: "list", month: month.test(q.get("mes") ?? "") ? q.get("mes") : null };
}

// -------------------------------------------------------------------- stations

export const METRIC = {
  rain_1h: "Chuva em 1\u00a0h", rain_6h: "Chuva em 6\u00a0h", rain_day: "Chuva num dia (00 às 23 h UTC)", wind_mean: "Vento médio",
  temp_max: "Temperatura mais alta", temp_min: "Temperatura mais baixa",
};
const BY_TYPE = {
  "agitação marítima": [["wind_mean"], "As estações não medem as ondas. O vento serve só de contexto."],
  "precipitação": [["rain_1h", "rain_6h", "wind_mean"], ""],
  "vento": [["wind_mean"], "O critério de aviso usa rajadas, que as estações não publicam."],
  "neve": [["temp_min", "rain_1h"], "As estações não medem a neve. Os valores servem só de contexto."],
  "trovoada": [["rain_1h", "wind_mean"], "As estações não registam trovoada. Os valores servem só de contexto."],
  "nevoeiro": [[], "As estações não medem a visibilidade."],
  "tempo quente": [["temp_max"], "O critério usa a máxima do dia durante pelo menos 48 h. As estações registam a média horária, que é inferior à máxima."],
  "tempo frio": [["temp_min"], "O critério usa a mínima do dia durante pelo menos 48 h. As estações registam a média horária, que é superior à mínima."],
};
const ENOUGH = 0.8; // same rule as scripts/compare.py

/** What the stations of the area measured while the warning was in force. */
export function measuredOf(rows, e) {
  const kind = e.type.toLowerCase(), own = new Map(rows.filter((r) => r.id === e.id).map((r) => [r.metric, r]));
  let [metrics, note] = BY_TYPE[kind] ?? [["rain_1h", "wind_mean"], "Sem critério que se possa comparar com as estações."];
  const criterion = kind === "precipitação" ? ["rain_1h", "rain_6h"] : kind === "vento" && regionOf(e.area) === "a" ? ["wind_mean"] : [];
  if (criterion.length) note = kind === "vento" ? "Nos Açores há também um critério para o vento médio, comparado aqui. As rajadas não são medidas." : "";
  const list = metrics.map((m) => own.get(m)).filter(Boolean).map((r) => ({
    metric: r.metric, name: METRIC[r.metric], value: r.value === "" ? null : +r.value, unit: r.unit, time: r.time, station: r.station,
    level: r.level_reached || null, stations: +r.stations, withData: +r.stations_with_data,
    present: +r.hours_present, expected: +r.hours_expected, through: r.through }));
  const used = list.filter((r) => criterion.includes(r.metric));
  let verdict = null;
  if (used.length) {
    const top = used.reduce((a, r) => (LEVELS[r.level] > (LEVELS[a?.level] ?? 0) ? r : a), null);
    const share = used.reduce((a, r) => a + r.present, 0) / used.reduce((a, r) => a + r.expected, 0);
    verdict = top ? { key: top.level, text: `Critério ${LEVEL_NAME[top.level]} atingido numa estação` }
      : share >= ENOUGH && used.every((r) => r.metric === "rain_6h" || r.withData) ? { key: "none", text: "Critério não observado nas estações" }
        : { key: "insufficient", text: "Dados insuficientes para comparar com o critério" };
  }
  return { list, note, verdict };
}
export const coverage = (r) => `${r.withData} de ${r.stations} ${r.stations === 1 ? "estação" : "estações"} com valores, ${fmt((100 * r.present) / r.expected, 0)}\u00a0% das horas`;

// ----------------------------------------------------------------------- waves

/** Points of the wave model off each area, [lat, lon], on its 0.25° grid. */
export const SEA = {
  VCT: [41.75, -9.25], BRG: [41.5, -9.25], PTO: [41.25, -9.25], AVR: [40.75, -9.25], CBR: [40.25, -9.25], LRA: [39.75, -9.5],
  LSB: [39, -9.75], STB: [38.25, -9.25], BJA: [37.75, -9.25], FAR: [36.75, -8], MCN: [33, -17], MCS: [32.5, -17], MPS: [33, -16.25],
  AOC: [39.5, -31.5], ACE: [38.5, -28], AOR: [37.5, -25],
};
const day = (t) => new Date(t).toISOString().slice(0, 10);
/** Address for the waves from 6 h before to 6 h after the warning. */
export const wavesUrl = (area, a, b) => `https://marine-api.open-meteo.com/v1/marine?${new URLSearchParams({ latitude: SEA[area][0], longitude: SEA[area][1],
  hourly: "wave_height,wave_peak_period", models: "ecmwf_wam025", timezone: "GMT", start_date: day(a - 6 * HOUR), end_date: day(b + 6 * HOUR) })}`;
export function parseWaves(json, a, b) {
  const h = json?.hourly;
  if (!h?.time?.length || !h.wave_height) throw new Error("Resposta sem ondas");
  const rows = h.time.map((t, i) => ({ t: Date.parse(`${t}Z`), height: h.wave_height[i] ?? null, period: h.wave_peak_period?.[i] ?? null }))
    .filter((r) => r.height !== null && r.t >= a - 6 * HOUR && r.t <= b + 6 * HOUR);
  const inside = rows.filter((r) => r.t >= a && r.t <= b);
  if (!inside.length) throw new Error("Sem ondas neste período");
  return { rows, max: inside.reduce((x, r) => (r.height > x.height ? r : x)) };
}

// --------------------------------------------------------- reports, comparisons

/** Why a month has no report. @param index data/episodes/index.json */
export function noReport(month, index, now) {
  const first = Date.parse(index.first_check), begins = Date.parse(`${month}-01T00:00:00Z`), after = nextMonth(month), ends = Date.parse(`${after}-01T00:00:00Z`);
  const name = monthName(month)[0].toUpperCase() + monthName(month).slice(1);
  if (ends <= first) return `${name} é anterior ao arquivo, que começou a ${longDay(first)}.`;
  if (first > begins) return `${name} não tem relatório, porque está incompleto: o arquivo só começou a ${longDay(first)}, às ${local(first).time}.`;
  if (now < ends) return `${name} ainda não terminou. O relatório é criado a partir de 2 de ${monthName(after)}.`;
  return `O relatório de ${monthName(month)} ainda não está disponível. É criado depois de concluído o último dia de observações.`;
}
/** Months from the start of the archive to the present, newest first. */
export function monthsSince(index, now) {
  const out = [];
  for (let m = index.first_check.slice(0, 7); m <= day(now).slice(0, 7); m = nextMonth(m)) out.unshift(m);
  return out;
}
export const missingDays = ({ days, days_needed: need }) => { const n = need - days; return `${n === 1 ? "Falta 1 dia" : `Faltam ${n} dias`} com dados suficientes (${days} de ${need}).`; };

export { areaName, typeName };
