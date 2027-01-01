// Pure functions: reading the sources, time and warning logic. No DOM, tested in tests/.

export const AREAS = {
  VCT: "Viana do Castelo", BRG: "Braga", PTO: "Porto", VRL: "Vila Real", BGC: "Bragança",
  AVR: "Aveiro", VIS: "Viseu", GDA: "Guarda", CBR: "Coimbra", CBO: "Castelo Branco",
  LRA: "Leiria", LSB: "Lisboa", STM: "Santarém", STB: "Setúbal", PTG: "Portalegre",
  EVR: "Évora", BJA: "Beja", FAR: "Faro",
  MCN: "Madeira, Costa Norte", MCS: "Madeira, Costa Sul", MRM: "Madeira, Montanhas",
  MPS: "Porto Santo",
  AOC: "Açores, Ocidental", ACE: "Açores, Central", AOR: "Açores, Oriental",
};
const ORDER = Object.keys(AREAS);
export const areaName = (code) => AREAS[code] ?? code;
export const regionOf = (code) =>
  ["MCN", "MCS", "MRM", "MPS"].includes(code) ? "m" : ["AOC", "ACE", "AOR"].includes(code) ? "a" : "c";

const MAINLAND = ORDER.filter((c) => regionOf(c) === "c");
/** Names of a list of areas; the 18 mainland districts become one entry. */
export function areaList(codes) {
  const all = MAINLAND.every((c) => codes.includes(c));
  const rest = all ? codes.filter((c) => !MAINLAND.includes(c)) : codes;
  return [...(all ? ["Todo o continente (18 distritos)"] : []), ...rest.map(areaName)].join("; ");
}

export const LEVELS = { green: 0, yellow: 1, orange: 2, red: 3 };
export const LEVEL_NAME = { green: "verde", yellow: "amarelo", orange: "laranja", red: "vermelho" };
const SHORT = {
  "agitação marítima": "Mar", "precipitação": "Chuva", "trovoada": "Trovoada", "vento": "Vento",
  "neve": "Neve", "tempo frio": "Frio", "tempo quente": "Calor", "nevoeiro": "Nevoeiro",
};
export const typeName = (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
export const typeShort = (t) => SHORT[t.toLowerCase()] ?? typeName(t);

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The sign of minus is as wide as the one of plus, and zero has none. */
const minus = (s) => s.replace(/^-(0(?:,0+)?)$/, "$1").replace(/^-/, "−");
/** A number for the page. Anything else from a source, such as text, is shown as missing. */
export const fmt = (v, digits = 1) => (v === null || v === "" || !Number.isFinite(+v) ? "–" : minus((+v).toLocaleString("pt-PT", { maximumFractionDigits: digits })));
/** The same with all its decimals, for columns of a table: the commas stay in line. */
export const fmtColumn = (v, digits = 1) => (v === null || v === "" || !Number.isFinite(+v) ? "–" : minus((+v).toLocaleString("pt-PT", { minimumFractionDigits: digits, maximumFractionDigits: digits })));

export const HOUR = 3600e3;
/** IPMA publishes times without a zone; they are read as UTC. */
export function utc(text) {
  const t = Date.parse(`${text}Z`);
  if (Number.isNaN(t)) throw new Error(`Data inválida: ${text}`);
  return t;
}

// ------------------------------------------------------------------ warnings

function toWarning(w) {
  if (!(w.awarenessLevelID in LEVELS)) throw new Error(`Nível desconhecido: ${w.awarenessLevelID}`);
  if (!w.idAreaAviso || !w.awarenessTypeName) throw new Error("Aviso incompleto");
  return { area: w.idAreaAviso, type: w.awarenessTypeName, level: w.awarenessLevelID,
    start: utc(w.startTime), end: utc(w.endTime), text: w.text ?? "" };
}

/** Yellow, orange and red warnings. Throws if the format changed: an unreadable
 *  source must never look like a day without warnings. */
export function parseWarnings(payload) {
  if (!Array.isArray(payload) || !payload.length) throw new Error("Lista de avisos vazia");
  return payload.map(toWarning).filter((w) => w.level !== "green");
}

/** What is needed to know if a list of warnings can be trusted: areas that are not in it, the time
 *  of the file (when it was read, if the source does not say) and the last end of its records. */
export const aboutFile = (payload, modified, now) => ({ missing: Object.keys(AREAS).filter((a) => !payload.some((w) => w.idAreaAviso === a)),
  at: Date.parse(modified ?? "") || now, dated: Boolean(Date.parse(modified ?? "")), last: Math.max(...payload.map((w) => utc(w.endTime))) });
/** IPMA writes the file every hour. An older one, or one without all the areas, cannot say that
 *  there are no warnings. The reason in words, or "" when the list is good. */
export function doubtOf(file, now) {
  if (!file) return "";
  if (file.missing.length) return `A lista de avisos do IPMA veio incompleta, sem ${file.missing.length > 6 ? `${file.missing.length} das ${Object.keys(AREAS).length} áreas` : file.missing.map(areaName).join(", ")}.`;
  if (now - file.at > 3 * HOUR || file.last <= now) return `Os avisos mostrados são de ${fullClock(file.at)} e podem estar desatualizados.`;
  return "";
}

export const stateAt = (w, t) => (t >= w.end ? "past" : t >= w.start ? "on" : "future");

/** Level to draw for a set of warnings: those in force first, otherwise those to come. */
export function summary(warnings, t) {
  for (const state of ["on", "future"]) {
    const levels = warnings.filter((w) => stateAt(w, t) === state).map((w) => w.level);
    if (levels.length) return { state, level: levels.reduce((a, b) => (LEVELS[b] > LEVELS[a] ? b : a)) };
  }
  return { state: "none", level: "green" };
}

export function byArea(warnings) {
  const out = new Map();
  for (const w of warnings) out.set(w.area, [...(out.get(w.area) ?? []), w]);
  return out;
}

const RANK = { on: 0, future: 1, past: 2 };
const areaOrder = (a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99);

/** Merge equal warnings of several areas into one table row, most urgent first. */
export function groupWarnings(warnings, t) {
  const groups = new Map();
  for (const w of warnings) {
    const id = [w.type, w.level, w.start, w.end, w.text].join("|");
    if (!groups.has(id)) groups.set(id, { ...w, id, areas: [] });
    const g = groups.get(id);
    if (!g.areas.includes(w.area)) g.areas.push(w.area);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, state: stateAt(g, t), areas: g.areas.sort(areaOrder) }))
    .sort((a, b) => RANK[a.state] - RANK[b.state] || LEVELS[b.level] - LEVELS[a.level] || a.start - b.start);
}

/** Start of the next warning after t, or null. */
export const nextStart = (warnings, t) => warnings.reduce((a, w) => (w.start > t && (a === null || w.start < a) ? w.start : a), null);

/** Affected areas, one entry each: highest level first, then earliest start. The
 *  order does not depend on the time cursor, so lines do not jump while it moves. */
export function areaRows(warnings) {
  return [...byArea(warnings)].map(([area, list]) => ({
    area,
    warnings: list.sort((a, b) => a.start - b.start || LEVELS[b.level] - LEVELS[a.level]),
    top: Math.max(...list.map((w) => LEVELS[w.level])),
  })).sort((a, b) => b.top - a.top || a.warnings[0].start - b.warnings[0].start || areaOrder(a.area, b.area));
}

/** Lane of each warning on the timeline, in order of start: one lane for each phenomenon,
 *  and another one only when two warnings of the same phenomenon overlap. */
export function lanes(list) {
  const used = []; // {type, end}
  return list.map((w) => {
    let i = used.findIndex((l) => l.type === w.type && l.end <= w.start);
    if (i < 0) i = used.push({ type: w.type }) - 1;
    used[i].end = w.end;
    return i;
  });
}

/** Period in few words; the day is not repeated. */
export function period(a, b) {
  const x = local(a), y = local(b);
  return x.date === y.date ? `${x.week} ${x.time} ${hourAt(b)}` : `${x.week} ${x.time} a ${y.week} ${y.time}`;
}

export const plural = (n) => `${n} ${n === 1 ? "área" : "áreas"}`;
/** "às 03:00", but "à 01:00". */
export const hourAt = (t) => `${clock(t).startsWith("01") ? "à" : "às"} ${clock(t)}`;
/** Time in a sentence: the day only when it is not today. */
export const at = (t, now) => `${local(t).date === local(now).date ? "" : `${local(t).week} `}${hourAt(t)}`;
/** Every rise in level still to come, in order: a yellow warning before an orange one counts, as it comes first. */
export function rises(warnings, t, from = 0) {
  const out = [];
  let top = from;
  for (const w of warnings.filter((w) => w.start > t).sort((a, b) => a.start - b.start || LEVELS[b.level] - LEVELS[a.level])) if (LEVELS[w.level] > top) { top = LEVELS[w.level]; out.push({ level: w.level, start: w.start }); }
  return out;
}
/** What is in force at time t over all areas, and what comes next. `live` is false when the map shows
 *  another time: the page then says that time before the title. */
export function headline(warnings, t, live = true) {
  const count = { red: 0, orange: 0, yellow: 0 };
  let later = 0;
  for (const list of byArea(warnings).values()) {
    const s = summary(list, t);
    if (s.state === "on") count[s.level]++;
    if (s.state === "future") later++;
  }
  const on = Object.entries(count).filter(([, n]) => n), calm = !on.length && !later;
  return { title: on.length ? `Aviso ${on.map(([l, n]) => `${LEVEL_NAME[l]} em ${plural(n)}`).join(" e ")}` : quiet(live, calm),
    next: rises(warnings, t, Math.max(0, ...on.map(([l]) => LEVELS[l]))), later: later ? plural(later) : "", calm };
}
const quiet = (live, calm) => `Sem avisos${live ? " em vigor" : ""}${calm ? " nem previstos" : ""}`.replace("avisos nem", "avisos em vigor nem");

// ------------------------------------------------------------------ time axis

/** Two scales on one axis: the past 3 h fill 15 %, the next 72 h fill 85 %. */
export const NOW_POS = 15;
export const PAST_H = 3;
export const FUTURE_H = 72;
export function toPos(t, now) {
  const h = (t - now) / HOUR;
  const p = h < 0 ? NOW_POS + (h * NOW_POS) / PAST_H : NOW_POS + (h * (100 - NOW_POS)) / FUTURE_H;
  return Math.min(100, Math.max(0, p));
}
export function toTime(p, now) {
  const h = p < NOW_POS ? ((p - NOW_POS) * PAST_H) / NOW_POS : ((p - NOW_POS) * FUTURE_H) / (100 - NOW_POS);
  return now + h * HOUR;
}

const lisbon = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Lisbon", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const DAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
/** Date parts in the time of mainland Portugal. */
export function local(t) {
  const p = Object.fromEntries(lisbon.formatToParts(t).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, day: +p.day, time: `${p.hour}:${p.minute}`,
    week: DAYS[new Date(`${p.year}-${p.month}-${p.day}T12:00Z`).getUTCDay()] };
}
export const clock = (t) => local(t).time;
export const dayClock = (t) => { const l = local(t); return `${l.week}\u00a0${l.time}`; };
export const fullClock = (t) => { const l = local(t); return `${l.week} ${l.day}, ${l.time}`; };

const LONG_DAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
/** Time in plain words: "hoje às 18:00", "amanhã às 06:00", "quinta às 06:00". */
export function plainClock(t, now) {
  const l = local(t), days = Math.round((Date.parse(l.date) - Date.parse(local(now).date)) / (24 * HOUR));
  const day = { "-1": "ontem", 0: "hoje", 1: "amanhã" }[days] ?? LONG_DAYS[DAYS.indexOf(l.week)];
  return `${day} ${hourAt(t)}`;
}

/** A rise in words: "Amarelo: amanhã, a partir das 03:00". */
export function riseText({ level, start }, now) {
  const day = plainClock(start, now).split(" ")[0], name = LEVEL_NAME[level];
  return `${name[0].toUpperCase()}${name.slice(1)}: ${day}, a partir d${clock(start).startsWith("01") ? "a" : "as"} ${clock(start)}`;
}
/** Names in a sentence: "vento, neve e precipitação". */
export const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`);

/** The same as headline() for the areas of one place, which count as one. */
export function areaAnswer(warnings, areas, t, live = true) {
  const list = warnings.filter((w) => areas.includes(w.area) && w.end > t), s = summary(list, t);
  return { ...s, title: s.state === "on" ? `Aviso ${LEVEL_NAME[s.level]}${live ? " em vigor" : ""}` : quiet(live, s.state !== "future"), next: rises(list, t, s.state === "on" ? LEVELS[s.level] : 0) };
}

/** Midnights (mainland time) shown on the axis. */
export function midnights(now) {
  const out = [];
  for (let t = Math.ceil(now / HOUR) * HOUR; t < now + FUTURE_H * HOUR; t += HOUR) {
    if (clock(t) === "00:00") out.push(t);
  }
  return out;
}

// ------------------------------------------------------------------ shared link

/** Text after "#" that reopens the page in the same state. */
export function toLink({ main, product, dots, area, station, forecast, warned = true, isobars, fronts, estimate, radar, extra, town, tab, all, t }) {
  const q = new URLSearchParams({ regiao: main, imagem: product, estacoes: dots });
  if (area) q.set("area", area);
  if (station) q.set("estacao", station);
  if (forecast) q.set("previsao", forecast);
  if (!warned) q.set("avisos", "0");
  if (isobars) q.set("isobaras", "1");
  if (fronts) q.set("frentes", "1");
  if (estimate) q.set("estimado", "1");
  if (radar) q.set("radar", "1");
  if (extra) q.set("camada", extra);
  if (town) q.set("concelho", town);
  if (tab) q.set("painel", tab);
  if (all) q.set("redes", "todas");
  if (t !== null) q.set("hora", new Date(t).toISOString().slice(0, 16) + "Z");
  return q.toString();
}

/** Read a link. Unknown values are ignored. A time that is no longer on the axis
 *  gives t = null and expired = true. */
export function fromLink(hash, products, now, layers = {}, extras = {}, tabs = []) {
  const q = new URLSearchParams(hash.replace(/^#/, "")), out = {};
  const take = (key, name, valid) => { const v = q.get(name); if (v !== null && valid(v)) out[key] = v; };
  take("main", "regiao", (v) => ["n", "p", "c", "a", "m"].includes(v));
  take("product", "imagem", (v) => Object.hasOwn(products, v));
  take("dots", "estacoes", (v) => v === "off" || Object.hasOwn(SCALES, v));
  take("area", "area", (v) => Object.hasOwn(AREAS, v));
  take("station", "estacao", (v) => /^((snirh-)?\d{1,12}|LP[A-Z]{2})$/.test(v));
  take("forecast", "previsao", (v) => Object.hasOwn(layers, v));
  take("extra", "camada", (v) => Object.hasOwn(extras, v));
  take("town", "concelho", (v) => /^\d{4}$/.test(v));
  take("tab", "painel", (v) => tabs.includes(v));
  if (q.get("redes") === "todas") out.all = true;
  if (q.get("avisos") === "0") out.warned = false;
  if (q.get("isobaras") === "1") out.isobars = true;
  if (q.get("frentes") === "1") out.fronts = true;
  if (q.get("estimado") === "1") out.estimate = true;
  if (q.get("radar") === "1") out.radar = true;
  const t = Date.parse(q.get("hora") ?? "");
  if (!Number.isNaN(t)) {
    out.expired = t < now - PAST_H * HOUR || t > now + FUTURE_H * HOUR;
    out.t = out.expired ? null : t;
  }
  return out;
}

// ------------------------------------------------------------ what changed today

export function parseSnapshots(jsonl) {
  return jsonl.split("\n").filter(Boolean).map((line) => {
    const s = JSON.parse(line);
    return { t: Date.parse(s.fetched_at), warnings: s.warnings.map(toWarning) };
  });
}

function episodes(warnings) {
  const out = new Map();
  for (const w of warnings) {
    const key = `${w.area}|${w.type}`;
    const e = out.get(key);
    if (!e) out.set(key, { area: w.area, type: w.type, level: w.level, start: w.start, end: w.end });
    else {
      if (LEVELS[w.level] > LEVELS[e.level]) e.level = w.level;
      e.start = Math.min(e.start, w.start);
      e.end = Math.max(e.end, w.end);
    }
  }
  return out;
}

/** Differences between consecutive snapshots since `from`, newest first. */
export function changes(snapshots, from) {
  const out = [];
  for (let i = 1; i < snapshots.length; i++) {
    const { t } = snapshots[i];
    if (t < from) continue;
    const before = episodes(snapshots[i - 1].warnings);
    const after = episodes(snapshots[i].warnings);
    const found = new Map();
    const add = (e, what) => {
      const key = `${e.type}|${what}`;
      if (!found.has(key)) found.set(key, { t, type: e.type, what, areas: [] });
      found.get(key).areas.push(e.area);
    };
    for (const [key, e] of after) {
      const b = before.get(key);
      const name = LEVEL_NAME[e.level];
      if (!b) add(e, `novo aviso ${name}`);
      else if (LEVELS[e.level] > LEVELS[b.level]) add(e, `subiu de ${LEVEL_NAME[b.level]} a ${name}`);
      else if (LEVELS[e.level] < LEVELS[b.level]) add(e, `desceu de ${LEVEL_NAME[b.level]} a ${name}`);
      // The start of a warning already in force is not news.
      else if (e.end !== b.end || (e.start !== b.start && b.start > t)) add(e, "período alterado");
    }
    for (const [key, b] of before) if (!after.has(key)) add(b, b.end <= t ? "terminou" : "retirado antes do fim");
    out.push(...found.values());
  }
  for (const c of out) c.areas.sort(areaOrder);
  return out.reverse();
}

/** Times of the successful warnings runs in a data/runs CSV. */
export const okRuns = (csv) => csv.split("\n").filter((l) => /^[^,]+,warnings,ok,/.test(l))
  .map((l) => Date.parse(l.split(",")[0]));

/** Warnings known to the archive at time t, with the time of the check behind them.
 *  Null when no check was made in the 3 h before t: silence is not calm weather. */
export function archivedAt(snapshots, runs, t) {
  const checked = runs.findLast((r) => r <= t);
  const snapshot = snapshots.findLast((s) => s.t <= t);
  if (!snapshot || checked === undefined || t - checked > 3 * HOUR) return null;
  return { warnings: snapshot.warnings, checked };
}

// ------------------------------------------------------------------ stations

const num = (v) => (typeof v === "number" && v > -99 ? v : null);
const values = (v) => ({ temp: num(v.temperatura), hum: num(v.humidade), wind: num(v.intensidadeVentoKM),
  dir: v.idDireccVento, rain: num(v.precAcumulada), press: num(v.pressao) });

/** Latest record of each station in obs-surface.geojson, with the last hours in `history`. */
export function parseStations(geojson) {
  if (!geojson?.features?.length) throw new Error("Sem estações");
  const out = new Map();
  for (const { geometry, properties: p } of geojson.features) {
    const s = { id: String(p.idEstacao), name: p.localEstacao, t: utc(p.time),
      lon: geometry.coordinates[0], lat: geometry.coordinates[1], ...values(p) };
    if (s.temp === null && s.hum === null && s.wind === null && s.rain === null) continue;
    const history = [...(out.get(s.id)?.history ?? []), s].sort((a, b) => a.t - b.t);
    out.set(s.id, { ...history.at(-1), history });
  }
  return out;
}

/** Record of a station at time t: the last one until then, at most 2 h old. The
 *  present accepts older ones, because IPMA publishes with delay. */
export const recordAt = (station, t) => station.history.findLast((r) => r.t <= t && t - r.t < 2 * HOUR) ?? null;

/** One set of classes for every wind, mean, maximum or gust, measured or forecast: a colour is
 *  always the same speed. */
export const WIND_CLASSES = { from: [10, 20, 35, 50, 70, 90, 110], colors: ["#5E7078", "#8FB3AD", "#BDEBDD", "#6FD3B5", "#22B08D", "#6C8CF5", "#8A5CF0", "#E05AE0"] };

/** Colour classes of the stations: fixed limits, so a colour always means the same.
 *  The yellow, orange and red of the warnings are left out on purpose. */
export const SCALES = {
  temp: { name: "Temperatura", unit: "°C", from: [0, 5, 10, 15, 20, 25, 30, 35],
    colors: ["#3B5BDB", "#4C8DF0", "#6FC3F0", "#B5E6F2", "#F4F1F7", "#F0B8DC", "#E078C0", "#B83FA0", "#7D1F6B"] },
  rain: { name: "Chuva na hora", unit: "mm", from: [0.1, 1, 5, 10, 20],
    colors: ["#5E7078", "#C9E6FF", "#7BB8FF", "#3F86F5", "#8A5CF0", "#E05AE0"] },
  rain6: { name: "Chuva em 6 h", unit: "mm", from: [0.1, 5, 15, 30, 40, 60],
    colors: ["#5E7078", "#D6ECFF", "#9CCBFF", "#5FA3FA", "#3F6FE8", "#8A5CF0", "#E05AE0"] },
  rain24: { name: "Chuva em 24 h", unit: "mm", from: [0.1, 10, 20, 40, 60, 100],
    colors: ["#5E7078", "#D6ECFF", "#9CCBFF", "#5FA3FA", "#3F6FE8", "#8A5CF0", "#E05AE0"] },
  rain7: { name: "Chuva em 7 dias", unit: "mm", from: [1, 10, 25, 50, 100, 200],
    colors: ["#5E7078", "#D6ECFF", "#9CCBFF", "#5FA3FA", "#3F6FE8", "#8A5CF0", "#E05AE0"] },
  rain30: { name: "Chuva em 30 dias", unit: "mm", from: [1, 25, 50, 100, 200, 400],
    colors: ["#5E7078", "#D6ECFF", "#9CCBFF", "#5FA3FA", "#3F6FE8", "#8A5CF0", "#E05AE0"] },
  // Stations of SNIRH, their last day
  snirh_rain: { name: "SNIRH, chuva num dia", unit: "mm", from: [0.1, 10, 20, 40, 60, 100],
    colors: ["#5E7078", "#D6ECFF", "#9CCBFF", "#5FA3FA", "#3F6FE8", "#8A5CF0", "#E05AE0"] },
  snirh_wind: { name: "SNIRH, vento máximo num dia", unit: "km/h", ...WIND_CLASSES },
  snirh_temp: { name: "SNIRH, temperatura média num dia", unit: "°C", from: [0, 5, 10, 15, 20, 25, 30, 35],
    colors: ["#3B5BDB", "#4C8DF0", "#6FC3F0", "#B5E6F2", "#F4F1F7", "#F0B8DC", "#E078C0", "#B83FA0", "#7D1F6B"] },
  // Low pressure dark and high pressure light, without the colours of the warnings
  press: { name: "Pressão ao nível do mar", unit: "hPa", from: [990, 1000, 1005, 1010, 1015, 1020, 1025, 1030],
    colors: ["#33276B", "#46459E", "#4A70C4", "#4F98D6", "#6DBBE0", "#97D5E4", "#BFE7EA", "#DEF3F0", "#FFFFFF"] },
  gust: { name: "Rajada comunicada", unit: "km/h", ...WIND_CLASSES },
  wind: { name: "Vento médio", unit: "km/h", ...WIND_CLASSES },
};
export const colorOf = ({ from, colors }, v) => (v === null ? null : colors[from.filter((f) => v >= f).length]);

/** Hourly series of one station; hours without a report stay as gaps. */
export function series(observations, id) {
  return Object.entries(observations).map(([time, all]) => ({ t: utc(time), ...values(all[id] ?? {}) }))
    .sort((a, b) => a.t - b.t);
}

/** IPMA classes: 1 and 9 are north, clockwise in steps of 45 degrees, 0 is none. */
export const windDir = (id) => ["", "N", "NE", "E", "SE", "S", "SO", "O", "NO", "N"][id] ?? "";

const inRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** Warning area of a point. Coastal stations can fall just outside the simplified
 *  outline, so the area with the nearest vertex is the fallback, unless `strict`. */
export function areaAt(point, features, strict = false) {
  const polygons = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
  let best = null, dist = Infinity;
  for (const f of features) {
    for (const rings of polygons(f.geometry)) {
      if (inRing(point, rings[0]) && !rings.slice(1).some((r) => inRing(point, r))) return f.properties.code;
      if (!strict) for (const [x, y] of rings[0]) {
        const d = ((x - point[0]) * 0.78) ** 2 + (y - point[1]) ** 2;
        if (d < dist) [dist, best] = [d, f.properties.code];
      }
    }
  }
  return best;
}

/** Coast and national border: the sides of the areas that belong to one area only. */
export function outerLines(features) {
  const rings = features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat());
  const key = (a, b) => [a.join(), b.join()].sort().join("|"), times = new Map(), lines = [];
  for (const r of rings) for (let i = 1; i < r.length; i++) { const k = key(r[i - 1], r[i]); times.set(k, (times.get(k) ?? 0) + 1); }
  for (const r of rings) {
    let line = null;
    for (let i = 1; i < r.length; i++) {
      if (times.get(key(r[i - 1], r[i])) > 1) line = null;
      else if (line) line.push(r[i]);
      else lines.push(line = [r[i - 1], r[i]]);
    }
  }
  return lines;
}
