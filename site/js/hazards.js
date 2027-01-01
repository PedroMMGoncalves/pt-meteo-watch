// Hazards of other sources: warnings of Spain (AEMET via MeteoAlarm), burnt areas (EFFIS),
// river discharge (GloFAS) and dust (CAMS). hazardmap.js draws them.
// The functions above "loading" are pure and tested in tests/.
import { fmt, HOUR, local } from "./model.js";
import { get } from "./satellite.js";
import { stored } from "./forecast.js";

export const EXTRAS = { terreno: "Chuva e terreno", espanha: "Avisos em Espanha", ardida: "Área ardida", caudal: "Rios (modelo)", albufeiras: "Albufeiras", poeiras: "Poeiras (modelo)", ocorrencias: "Ocorrências", radao: "Radão" };

const DAY = 24 * HOUR;
const date = (text) => {
  const t = Date.parse(text);
  if (Number.isNaN(t)) throw new Error(`Data inválida: ${text}`);
  return t;
};

// ---------------------------------------------------------- warnings of Spain

/** Levels named as AEMET does. The colours of the warnings belong to IPMA on this page, so the
 *  level is a density of lines and a word. */
export const SPAIN_LEVELS = { yellow: ["amarelo", 1], orange: ["laranja", 2], red: ["vermelho", 3] };
/** Phenomena by the number that MeteoAlarm gives them. */
const PHENOMENA = { 1: "vento", 2: "neve ou gelo", 3: "trovoada", 4: "nevoeiro", 5: "tempo quente", 6: "tempo frio", 7: "mar e vento na costa",
  8: "incêndio florestal", 9: "avalanches", 10: "chuva", 11: "inundação", 12: "inundação", 13: "chuva e inundação" };
export const phenomenon = (type) => PHENOMENA[type] ?? "outro fenómeno";

export function parseSpain(json) {
  if (!Array.isArray(json?.warnings)) throw new Error("Avisos de Espanha com formato diferente");
  return { readAt: date(json.read_at), until: date(json.until), warnings: json.warnings.map((w) => {
    if (!SPAIN_LEVELS[w.level] || !w.zone) throw new Error(`Aviso de Espanha desconhecido: ${w.level}`);
    return { zone: w.zone, type: w.type, level: w.level, start: date(w.start), end: date(w.end) };
  }) };
}
/** Warnings in force at t by zone, highest level first. */
export function spainAt(file, t) {
  const zones = new Map();
  for (const w of file.warnings) if (t >= w.start && t < w.end) zones.set(w.zone, [...(zones.get(w.zone) ?? []), w]);
  for (const list of zones.values()) list.sort((a, b) => SPAIN_LEVELS[b.level][1] - SPAIN_LEVELS[a.level][1]);
  return zones;
}
/** "none" when nothing can be said about t: the file is too old, or AEMET has not reached that day. */
export const spainState = (file, t, now) => (now - file.readAt > DAY || t > file.until ? "none" : now - file.readAt > 6 * HOUR ? "old" : "ok");

// ------------------------------------------------- rain to come and the ground

/** Rain of 24 h, in mm. Blues of the rain forecast. No class is a level of risk. */
export const RAIN_DAY = { from: [1, 10, 20, 40, 60, 100], colors: [null, "#A9CDEB", "#7FB4EE", "#5A97EE", "#3F78E4", "#5B45C8", "#8A4FE0"] };
export const rainColor = (v) => RAIN_DAY.colors[RAIN_DAY.from.filter((x) => v >= x).length];
/** What the list and the marks of the map show. They only choose what is seen, and the legend says them. */
export const WET = 50, MUCH = 20, BURNT_HA = 100;
export function parseGround(json) {
  if (!(json?.step > 0) || !json.towns || !Object.values(json.towns).every((t) => Array.isArray(t.rain))) throw new Error("Chuva e terreno com formato diferente");
  return { readAt: date(json.read_at), from: date(json.from), step: json.step * HOUR, fallenTo: json.fallen_to, burntSince: json.burnt_since, towns: json.towns };
}
/** Rain of the 24 h after t by municipality, or null outside the forecast. An old file gives nothing. */
export function groundAt(ground, t, now) {
  const i = Math.floor((t - ground.from) / ground.step), n = DAY / ground.step;
  if (i < 0 || now - ground.readAt > DAY / 2) return null;
  const out = new Map();
  for (const [code, town] of Object.entries(ground.towns)) {
    const part = town.rain.slice(i, i + n);
    if (part.length === n && !part.includes(null)) out.set(code, part.reduce((a, v) => a + v, 0));
  }
  return out.size ? { from: ground.from + i * ground.step, rain: out } : null;
}
/** Wet ground: only when the rain of the last 7 days is known and not doubtful. */
export const isWet = (town) => town.n7 >= 5 && !town.x7 && town.d7 >= WET;
/** Municipalities with much rain to come where the ground is wet or burnt, the most rain first. */
export const together = (ground, day) => [...day.rain].filter(([code, v]) => v >= MUCH && (isWet(ground.towns[code]) || ground.towns[code].burnt >= BURNT_HA)).sort((a, b) => b[1] - a[1]);
/** The three facts of a municipality, in words. */
export function groundText(town, rain) {
  const fell = (n) => (town[`n${n}`] ? `${fmt(town[`d${n}`], 0)} mm${town[`n${n}`] < n ? ` (${town[`n${n}`]} dias com dados)` : ""}${town[`x${n}`] ? ", valor duvidoso" : ""}` : "sem dados");
  return [`Chuva prevista em 24 h: ${rain === undefined ? "sem valor" : `${fmt(rain, 0)} mm`}`, `Choveu em 7 dias: ${fell(7)}`, `Choveu em 30 dias: ${fell(30)}`,
    `Ardeu em 12 meses: ${town.burnt ? `${fmt(town.burnt, 0)} ha` : "nada mapeado"}`];
}

// ---------------------------------------------------------------- burnt areas

export function parseBurnt(json) {
  if (!Array.isArray(json?.fires) || !json.fires.every((f) => f.ha > 0 && f.rings?.length)) throw new Error("Áreas ardidas com formato diferente");
  return { readAt: date(json.read_at), since: json.since, minHa: json.min_ha, fires: json.fires };
}
/** Number and hectares of the fires with their first point inside [[south, west], [north, east]]. */
export function burntIn(fires, [[s, w], [n, e]]) {
  const list = fires.filter(({ rings: [[[y, x]]] }) => y >= s && y <= n && x >= w && x <= e);
  return { count: list.length, ha: list.reduce((a, f) => a + f.ha, 0), last: list.reduce((a, f) => (f.date > a ? f.date : a), "") };
}
export const plainDate = (iso) => iso.split("-").reverse().join("/");

// ------------------------------------------------------------ river discharge

/** Points of site/data/rivers.json with the discharge of each day, in m³/s. */
export function parseRivers(json, points) {
  const list = Array.isArray(json) ? json : [json];
  if (list.length !== points.length) throw new Error("Caudais incompletos");
  return points.map((p, i) => {
    const d = list[i].daily, days = d.time.map((day, k) => ({ day, value: d.river_discharge[k], low: d.river_discharge_p25[k], high: d.river_discharge_p75[k] }));
    // The nearest cell must be the one that was checked: another one can be on a stream.
    if (Math.abs(list[i].latitude - p.at[0]) > 0.02 || Math.abs(list[i].longitude - p.at[1]) > 0.02) throw new Error(`${p.river}: outra célula do modelo`);
    return { ...p, days: days.filter((x) => Number.isFinite(x.value)) };
  });
}
/** Discharge on the day of t, against the middle half of the days of that month in 1997-2020. */
export function riverAt(river, t) {
  const day = new Date(t).toISOString().slice(0, 10), now = river.days.find((d) => d.day === day);
  if (!now) return null;
  const [low, , high] = river.usual[+day.slice(5, 7) - 1];
  const top = river.days.filter((d) => d.day >= day).reduce((a, d) => (d.value > a.value ? d : a));
  // In summer the usual range is a few m³/s wide, so 10 % outside it still counts as usual.
  return { ...now, usual: [low, high], top, state: now.value > high * 1.1 ? "above" : now.value < low * 0.9 ? "below" : "usual" };
}
export const RIVER_STATE = { above: ["▲", "acima do habitual"], usual: ["●", "dentro do habitual"], below: ["▼", "abaixo do habitual"] };
/** Three significant figures: more would promise what a model of 5 km cannot give. */
export const flow = (v) => fmt(+v.toPrecision(v < 100 ? 2 : 3));

// -------------------------------------------------------------- dust and PM10

/** One hue from dark to light, away from the colours of the warnings. µg/m³ per hour. */
export const DUST_SCALE = { from: [10, 20, 40, 80, 150, 300], colors: ["#3A3D55", "#5A4675", "#84549A", "#AE67B2", "#D187C3", "#EBB2D8", "#FCE6F4"] };
export const DUST_FIELDS = { pm10: "PM10", dust: "Só poeiras" };
export const dustColor = (v) => DUST_SCALE.colors[DUST_SCALE.from.filter((x) => v >= x).length];

const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
/** At most 100 points in each view, in one request. The model has about 45 km. */
const DUST_GRID = { c: [range(-13, -4, 1), range(36, 43, 1)], m: [range(-18.5, -15, 0.5), range(32, 33.5, 0.5)], a: [range(-33, -23, 1), range(36, 40, 1)],
  p: [range(-34, -4, 3), range(30, 45, 3)], n: [range(-48, 7, 5), range(22, 57, 5)] };
export const dustPoints = (region) => DUST_GRID[region][1].flatMap((y) => DUST_GRID[region][0].map((x) => [y, x]));
export function parseDust(json, points) {
  if (!Array.isArray(json) || json.length !== points.length) throw new Error("Poeiras incompletas");
  return { times: json[0].hourly.time.map((t) => date(`${t}Z`)), points: points.map((at, i) => ({ at, pm10: json[i].hourly.pm10, dust: json[i].hourly.dust })) };
}
/** Values of the hour closest to t, or null outside the forecast. */
export function dustAt(grid, t) {
  const i = grid.times.findIndex((x) => Math.abs(x - t) <= HOUR / 2);
  return i < 0 ? null : { t: grid.times[i], points: grid.points.map((p) => ({ at: p.at, pm10: p.pm10[i] ?? null, dust: p.dust[i] ?? null })) };
}

// -------------------------------------------------------------------- loading

const json = async (url, options) => (await get(url, options)).json();
export const loadSpain = async (archive) => parseSpain(await json(`${archive}spain/latest.json`, { cache: "no-cache" }));
export const loadZones = () => json("data/spain.json");
export const loadGround = async (archive) => parseGround(await json(`${archive}ground/latest.json`, { cache: "no-cache" }));
export const loadBurnt = async (archive) => parseBurnt(await json(`${archive}burnt/latest.json`, { cache: "no-cache" }));
const places = (points) => ({ latitude: points.map((p) => p[0]).join(), longitude: points.map((p) => p[1]).join() });
export async function loadRivers() {
  const points = await json("data/rivers.json");
  const query = new URLSearchParams({ ...places(points.map((p) => p.at)), daily: "river_discharge,river_discharge_p25,river_discharge_p75", past_days: 4, forecast_days: 9 });
  return parseRivers(await stored(`rivers-${local(Date.now()).date}`, `https://flood-api.open-meteo.com/v1/flood?${query}`), points);
}
export async function loadDust(region) {
  const points = dustPoints(region), hour = (t) => new Date(t).toISOString().slice(0, 13) + ":00";
  const query = new URLSearchParams({ ...places(points), hourly: "pm10,dust", domains: "cams_global", start_hour: hour(Date.now() - 4 * HOUR), end_hour: hour(Date.now() + 77 * HOUR) });
  return parseDust(await stored(`${region}-dust`, `https://air-quality-api.open-meteo.com/v1/air-quality?${query}`), points);
}
