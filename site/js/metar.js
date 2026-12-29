// Gusts reported by aerodromes (METAR and SPECI), from the archive of scripts/metar.py.
// A gust is reported only when it stands out from the mean wind: no gust is not zero.
// The functions above "loading" are pure and tested in tests/.
import { HOUR, utc } from "./model.js";
import { get } from "./satellite.js";

const KMH = 1.852;
/** The same aerodromes as in scripts/metar.py: name, latitude and longitude. */
export const AERODROMES = {
  LPPR: ["Porto", 41.235, -8.684], LPOV: ["Ovar", 40.916, -8.646], LPMR: ["Monte Real", 39.831, -8.887],
  LPAR: ["Alverca", 38.887, -9.03], LPST: ["Sintra", 38.831, -9.34], LPPT: ["Lisboa", 38.781, -9.136],
  LPCS: ["Cascais", 38.725, -9.355], LPMT: ["Montijo", 38.704, -9.036], LPBJ: ["Beja", 38.073, -7.931],
  LPFR: ["Faro", 37.014, -7.966], LPPS: ["Porto Santo", 33.073, -16.35], LPMA: ["Madeira", 32.698, -16.774],
  LPAZ: ["Santa Maria", 36.971, -25.171], LPPD: ["Ponta Delgada", 37.741, -25.698], LPLA: ["Lajes, Terceira", 38.762, -27.091],
  LPGR: ["Graciosa", 39.092, -28.03], LPSJ: ["São Jorge", 38.666, -28.176], LPPI: ["Pico", 38.554, -28.441],
  LPHR: ["Horta, Faial", 38.521, -28.714], LPFL: ["Flores", 39.455, -31.131], LPCR: ["Corvo", 39.672, -31.114],
};

/** Reports by aerodrome, oldest first. A later row for the same time is a correction. */
export function parseReports(...files) {
  const out = new Map();
  for (const text of files) {
    const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
    if (head.slice(0, 6).join() !== "time,station,type,wind_dir,wind_kt,gust_kt") throw new Error("Comunicados com formato diferente");
    const num = (v) => (v ? +v * KMH : null);
    for (const [time, station, , , wind, gust] of lines) {
      if (!out.has(station)) out.set(station, new Map());
      out.get(station).set(utc(time), { t: utc(time), wind: num(wind), gust: num(gust) });
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v.values()].sort((a, b) => a.t - b.t)]));
}

/** Last report until t, at most `age` old, or null. */
export const reportAt = (list, t, age = 1.5 * HOUR) => list?.findLast((r) => r.t <= t && t - r.t < age) ?? null;

/** Highest gust reported in the 24 h until t, or null. */
export const highest = (list, t) => (list ?? []).filter((r) => r.gust !== null && r.t <= t && t - r.t < 24 * HOUR)
  .reduce((a, r) => (!a || r.gust > a.gust ? r : a), null);

// -------------------------------------------------------------------- loading

/** Reports of today and yesterday, UTC. A day without a file yet is empty; without any file
 *  there is nothing to show. */
export async function loadReports(archive, now = Date.now()) {
  const files = await Promise.all([24, 0].map(async (h) => {
    const day = new Date(now - h * HOUR).toISOString().slice(0, 10);
    try { return await (await get(`${archive}metar/${day.slice(0, 4)}/${day}.csv`, { cache: "no-cache" })).text(); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }));
  return parseReports(...files.filter(Boolean));
}
