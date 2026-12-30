// Other hazards on the map: fire risk and earthquakes (IPMA) and flood zones (APA).
// The functions above "loading" are pure and tested in tests/.
import { HOUR, local, utc } from "./model.js";
import { get } from "./satellite.js";

export const EXTRAS = { incendio: "Perigo de incêndio", sismos: "Sismos recentes", inundacao: "Zonas inundáveis", ventomar: "Vento no mar" };

/** Classes 1 to 5 of IPMA. The official colours are those of the warnings, so the page
 *  uses one hue from dark to light instead. */
export const FIRE = [["Reduzido", "#5B4E7C"], ["Moderado", "#8467B5"], ["Elevado", "#AD88E0"], ["Muito elevado", "#D2B2F7"], ["Máximo", "#F7E9FF"]];

/** One day of fire risk: class by municipality code. */
export function parseFire(json) {
  const values = new Map(Object.entries(json?.local ?? {}).map(([code, v]) => [code, v?.data?.rcm]));
  if (!/^\d{4}-\d\d-\d\d/.test(json?.dataPrev ?? "") || !values.size || [...values.values()].some((v) => !FIRE[v - 1])) throw new Error("Perigo de incêndio com formato diferente");
  return { date: json.dataPrev.slice(0, 10), run: json.dataRun, values };
}
/** Fire risk of the day (mainland time) of the cursor, or null without a forecast. */
export const fireAt = (days, t) => days?.find((d) => d.date === local(t).date) ?? null;

const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
export function parseQuakes(json) {
  if (!Array.isArray(json?.data)) throw new Error("Sismos com formato diferente");
  return json.data.map((q) => {
    const mag = parseFloat(q.magnitud);
    return { t: utc(q.time), lat: +q.lat, lon: +q.lon, mag: mag > -9 ? mag : null, depth: Number.isFinite(q.depth) && q.depth >= 0 ? q.depth : null,
      felt: q.sensed === true, degree: text(q.degree), place: text(q.local), region: text(q.obsRegion) };
  }).filter((q) => Number.isFinite(q.lat) && Number.isFinite(q.lon));
}
/** All of the last 7 days, and those that were felt in the 30 days that IPMA publishes. */
export const recentQuakes = (list, now, min = 0) => list.filter((q) => q.felt || (now - q.t < 168 * HOUR && (!min || q.mag >= min))).sort((a, b) => (a.mag ?? -1) - (b.mag ?? -1));
/** Each unit of magnitude makes the circle 1.5 times wider: M2 5 px, M4 11 px, M6 25 px. */
export const quakeRadius = (mag) => 2.2 * 1.5 ** Math.max(0, mag ?? 0);
/** Colour by age: the brightest are the newest. Limits in hours. */
export const QUAKE_AGE = [[24, "#5CFFC9", "24 h"], [72, "#2BB58C", "3 dias"], [168, "#2C7F6C", "7 dias"], [Infinity, "#6C8580", "30 dias"]];
export const quakeColor = (q, now) => QUAKE_AGE.find(([hours]) => now - q.t < hours * HOUR)[1];

/** Areas flooded with a return period of 100 years: mainland and Madeira. */
const APA = "https://sniambgeoogc.apambiente.pt/getogc/rest/services/SNIAmb/";
export const FLOODS = [
  { bounds: [[36.9, -9.6], [42.2, -6.1]], service: "Diretiva200760CE_2c", query: { layers: "show:1", layerDefs: JSON.stringify({ 1: "pretorno='T0100'" }) } },
  { bounds: [[32.3, -17.4], [33.2, -16.2]], service: "Diretiva200760CE_MD", query: { layers: "show:30" } },
];
/** Image for the part of the map on screen. `box` is in EPSG:3857 metres. */
export const floodUrl = ({ service, query }, box, [width, height]) => `${APA}${service}/MapServer/export?${new URLSearchParams({
  bbox: box.map(Math.round).join(), bboxSR: 3857, imageSR: 3857, size: `${Math.round(width)},${Math.round(height)}`, ...query, format: "png32", transparent: "true", f: "image" })}`;

// -------------------------------------------------------------------- loading

const IPMA = "https://api.ipma.pt/open-data/";
/** Today, tomorrow and the day after. One missing day does not hide the others. */
export async function loadFire() {
  const days = await Promise.allSettled([0, 1, 2].map(async (d) => parseFire(await (await get(`${IPMA}forecast/meteorology/rcm/rcm-d${d}.json`, { cache: "no-cache" })).json())));
  const ok = days.filter((d) => d.status === "fulfilled").map((d) => d.value);
  if (!ok.length) throw days[0].reason;
  return ok;
}
export const loadLines = async () => (await get("data/lines.json")).json();
export const loadMunicipalities = async () => (await get("data/municipalities.json")).json();
/** File 7 has the mainland and Madeira, file 3 the Azores. Both are needed: half of the
 *  country without earthquakes would look like a quiet week. */
export const loadQuakes = async () => (await Promise.all([7, 3].map(async (n) =>
  parseQuakes(await (await get(`${IPMA}observation/seismic/${n}.json`, { cache: "no-cache" })).json())))).flat();
