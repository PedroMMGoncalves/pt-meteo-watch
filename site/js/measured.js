// Compares a warning with what the stations of its area measured. No DOM.
// Criteria: IPMA, "Critérios de Emissão dos Avisos Meteorológicos", read on 2026-12-28.
import { HOUR, LEVELS, regionOf, series } from "./model.js";
import { plausible, rainTotal } from "./extremes.js";

export const CRITERIA_URL = "https://www.ipma.pt/pt/enciclopedia/otempo/sam/index.html?page=criterios.xml";

/** [yellow from, orange above, red above]. IPMA gives whole numbers (10 to 20, 21 to
 *  40, > 40); a value between two classes counts as the higher one. */
const RAIN_1H = [10, 20, 40];
const RAIN_6H = { c: [30, 40, 60], m: [30, 40, 60], a: [25, 40, 60] };
const MEAN_WIND_AZORES = [65, 74, 87]; // elsewhere the criterion uses gusts only
const HEAT = {
  VCT: [32, 36, 38], BRG: [34, 36, 38], PTO: [32, 36, 38], VRL: [34, 37, 39], BGC: [34, 36, 38], VIS: [35, 38, 40],
  GDA: [31, 33, 36], CBO: [37, 39, 41], AVR: [31, 35, 38], CBR: [35, 38, 40], LRA: [31, 35, 40], LSB: [34, 37, 40],
  STB: [35, 39, 42], STM: [38, 41, 43], PTG: [36, 39, 41], EVR: [37, 40, 43], BJA: [37, 40, 43], FAR: [33, 37, 41],
  MCN: [24, 26, 30], MRM: [25, 27, 29], MCS: [27, 29, 35], MPS: [26, 27, 31],
  AOR: [28, 29, 31], ACE: [28, 29, 31], AOC: [28, 29, 31],
};
/** [yellow from, orange below, red below]. */
const COLD = {
  VCT: [-1, -3, -5], BRG: [-1, -3, -5], PTO: [1, -1, -3], VRL: [-2, -3, -5], BGC: [-4, -7, -10], VIS: [-2, -4, -7],
  GDA: [-3, -6, -10], CBO: [0, -2, -4], AVR: [3, 1, -1], CBR: [-1, -3, -5], LRA: [-1, -3, -6], LSB: [3, 1, -1],
  STB: [1, -2, -4], STM: [1, -1, -3], PTG: [1, -1, -5], EVR: [1, -1, -4], BJA: [1, -1, -4], FAR: [4, 1, -1],
  MCN: [8, 7, 5], MRM: [-1, -2, -4], MCS: [11, 10, 8], MPS: [11, 10, 8],
  AOR: [8, 5, 0], ACE: [8, 5, 0], AOC: [8, 5, 0],
};

/** Highest level whose criterion the value meets, or null. */
export function reached(value, limits, cold = false) {
  const s = cold ? -1 : 1, v = value * s, [y, o, r] = limits.map((x) => x * s);
  return v > r ? "red" : v > o ? "orange" : v >= y ? "yellow" : null;
}

/** What to look for in the stations for each type of warning. */
function metrics(type, area) {
  const region = regionOf(area);
  switch (type.toLowerCase()) {
    case "precipitação": return [
      { field: "rain", hours: 1, unit: "mm", label: "em 1 h", limits: RAIN_1H },
      { field: "rain", hours: 6, unit: "mm", label: "em 6 h", limits: RAIN_6H[region] }];
    case "vento": return [{ field: "wind", hours: 1, unit: "km/h", label: "de vento médio",
      limits: region === "a" ? MEAN_WIND_AZORES : null }];
    case "tempo quente": return [{ field: "temp", hours: 1, unit: "°C", label: "de máxima", limits: HEAT[area] }];
    case "tempo frio": return [{ field: "temp", hours: 1, unit: "°C", label: "de mínima", limits: COLD[area], cold: true }];
    default: return [];
  }
}
export const comparable = (type) => metrics(type, "PTO").length > 0;

const sum = (list) => Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10;

/** Most extreme value of each metric in one area, from the start of the warning to
 *  now (or its end). A record is for the hour that ends at its time, so the one stamped at
 *  the start of the warning is left out. The observations cover the last 24 h only.
 *  @param stations [{id, name}] of that area */
export function measure({ type, start, end }, area, stations, observations, now) {
  const to = Math.min(end, now);
  const inside = stations.map((s) => ({ ...s, rows: series(observations, s.id).filter((r) => r.t > start && r.t <= to) }));
  return metrics(type, area).map((metric) => {
    const { field, hours, cold } = metric;
    let best = null, count = 0;
    for (const s of inside) {
      let any = false;
      for (let i = hours - 1; i < s.rows.length; i++) {
        const part = s.rows.slice(i - hours + 1, i + 1);
        // A total needs every hour: gaps would make it too low. Impossible values are left out.
        if (part.some((r) => !plausible(field, r[field])) || part.at(-1).t - part[0].t !== (hours - 1) * HOUR) continue;
        any = true;
        const value = hours > 1 ? sum(part.map((r) => r[field])) : part[0][field];
        if (!best || (cold ? value < best.value : value > best.value)) best = { value, t: s.rows[i].t, station: s.name };
      }
      if (any) count++;
    }
    return { ...metric, area, best, count, level: best && metric.limits ? reached(best.value, metric.limits, cold) : null };
  });
}

/** Share of the yellow criterion from which a value is worth showing. */
const NEAR = 0.8;

/** Stations that meet or are close to IPMA's criteria for rain (1 h and 6 h) and mean
 *  wind (Azores only). Temperature is left out: its criteria need 48 h, and there are
 *  observations for 24 h. One entry per station and type, and those without a
 *  warning of that type while it was measured come first.
 *  @param stations Map of area to [{id, name}]; @param rows Map of station id to series */
export function nearCriteria(stations, rows, warnings, now) {
  const out = [];
  for (const [area, list] of stations) for (const type of ["precipitação", "vento"]) {
    for (const s of list) {
      let best = null;
      for (const metric of metrics(type, area)) {
        const { field, hours, limits } = metric;
        if (!limits) continue;
        const known = (rows.get(s.id) ?? []).filter((r) => plausible(field, r[field]) && r.t <= now);
        const recent = known.filter((r) => r.t > now - 4 * HOUR);
        const values = hours > 1 ? [rainTotal(known, hours, now)].filter(Boolean) : recent.map((r) => ({ value: r[field], t: r.t }));
        if (!values.length) continue;
        const top = values.reduce((a, b) => (b.value > a.value ? b : a));
        if (top.value < NEAR * limits[0]) continue;
        const level = reached(top.value, limits);
        const rank = (level ? LEVELS[level] : 0) + top.value / limits[0] / 100;
        if (!best || rank > best.rank) best = { ...metric, id: s.id, station: s.name, area, type, value: top.value, t: top.t, level, rank,
          warned: warnings.some((w) => w.area === area && w.type.toLowerCase() === type && w.start < top.t && w.end > top.t - hours * HOUR) };
      }
      if (best) out.push(best);
    }
  }
  const order = (x) => (x.level ? (x.warned ? 1 : 0) : 2);
  return out.sort((a, b) => order(a) - order(b) || b.rank - a.rank);
}
