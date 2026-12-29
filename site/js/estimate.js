// Estimated maps between IPMA's stations: temperature, and pressure at sea level.
// A straight-line trend with latitude, longitude and altitude is fitted to the stations of one
// hour, and what it leaves at each station is spread to its surroundings by distance.
// The functions above "loading" are pure and tested in tests/.
import { get } from "./satellite.js";

/** What the trend uses. Madeira has too few stations, too close, for latitude and longitude.
 *  Rain, wind and humidity are not here: hiding stations showed no gain over their mean. */
export const METHOD = {
  temp: { c: ["lat", "lon", "height"], a: ["lat", "lon", "height"], m: ["height"] },
  press: { c: ["lat", "lon"] },
};
export const LEAST = 10; // stations with values
const NEAR = 20; // stations used for each point
const WRONG = { temp: 12, press: 5 }; // farther than this from the others: left out

/** Solve a small system of linear equations, or null if it has no single answer. */
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-9) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

const middle = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** Trend of the stations {lat, lon, height, v}: a function of a place. */
export function trend(stations, terms) {
  const mean = Object.fromEntries(terms.map((k) => [k, middle(stations.map((s) => s[k]))])), unit = { lat: 1, lon: 1, height: 100 };
  const row = (p) => [1, ...terms.map((k) => (p[k] - mean[k]) / unit[k])], X = stations.map(row);
  const n = terms.length + 1, A = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => X.reduce((s, r) => s + r[a] * r[b], 0)));
  const c = solve(A, Array.from({ length: n }, (_, a) => X.reduce((s, r, i) => s + r[a] * stations[i].v, 0)));
  if (!c) return () => middle(stations.map((s) => s.v));
  const slope = terms.map((k, i) => c[i + 1] / unit[k]), base = c[0] - terms.reduce((s, k, i) => s + slope[i] * mean[k], 0);
  return (p) => { let v = base; for (let i = 0; i < terms.length; i++) v += slope[i] * p[terms[i]]; return v; };
}

/** Function that gives the estimate at a place {lat, lon, height}. */
export function estimator(stations, terms) {
  const at = trend(stations, terms), n = stations.length, k = Math.min(NEAR, n), narrow = Math.cos((middle(stations.map((s) => s.lat)) * Math.PI) / 180);
  const y = Float64Array.from(stations, (s) => s.lat * 111.2), x = Float64Array.from(stations, (s) => s.lon * 111.2 * narrow), rest = Float64Array.from(stations, (s) => s.v - at(s));
  const far = new Float64Array(k), who = new Int32Array(k);
  return (p) => {
    const py = p.lat * 111.2, px = p.lon * 111.2 * narrow;
    let used = 0;
    for (let i = 0; i < n; i++) { // the closest k, kept in order
      const d = (y[i] - py) ** 2 + (x[i] - px) ** 2;
      if (used === k && d >= far[k - 1]) continue;
      let j = used < k ? used++ : k - 1;
      while (j > 0 && far[j - 1] > d) { far[j] = far[j - 1]; who[j] = who[j - 1]; j--; }
      far[j] = d; who[j] = i;
    }
    let sum = 0, weight = 0;
    for (let j = 0; j < used; j++) { const w = 1 / Math.max(1, Math.sqrt(far[j])); sum += w * rest[who[j]]; weight += w; }
    return at(p) + sum / weight;
  };
}

/** Each station hidden in turn and estimated from the others: errors in the same order. */
export const hidden = (stations, terms) => stations.map((s, i) => estimator(stations.filter((_, j) => j !== i), terms)(s) - s.v);
export const rmse = (errors) => Math.sqrt(middle(errors.map((e) => e * e)));

/** Stations to use and their typical error, or null when there are too few. */
export function prepare(stations, field, region) {
  const terms = METHOD[field]?.[region];
  if (!terms) return null;
  let use = stations.filter((s) => Number.isFinite(s.v) && Number.isFinite(s.height));
  if (use.length < LEAST) return null;
  let errors = hidden(use, terms);
  const wrong = errors.map((e) => Math.abs(e) > WRONG[field]), out = wrong.filter(Boolean).length;
  if (out) {
    use = use.filter((_, i) => !wrong[i]);
    if (use.length < LEAST) return null;
    errors = hidden(use, terms);
  }
  return { stations: use, terms, error: rmse(errors), out };
}

/** Grid of altitude from the file of scripts/build_elevation.py, NaN where there is no land. */
export function parseGrid({ west, south, step, width, rows }) {
  const height = new Float32Array(width * rows.length).fill(NaN);
  rows.forEach(([first, ...values], j) => values.forEach((v, i) => { if (v !== null) height[j * width + first + i] = v; }));
  return { xs: Array.from({ length: width }, (_, i) => west + i * step), ys: rows.map((_, j) => south + j * step), height };
}

/** Estimate at every point of a grid with land. */
export function fill({ xs, ys, height }, { stations, terms }) {
  const at = estimator(stations, terms), W = xs.length, out = new Float32Array(height.length).fill(NaN), p = {};
  for (let k = 0; k < out.length; k++) {
    if (Number.isNaN(height[k])) continue;
    p.lat = ys[Math.floor(k / W)]; p.lon = xs[k % W]; p.height = height[k];
    out[k] = at(p);
  }
  return out;
}

/** Parts of the lines that are over land. */
export function onLand(lines, { xs, ys, height }) {
  const step = xs[1] - xs[0], W = xs.length;
  const land = ([lat, lon]) => {
    const i = Math.round((lon - xs[0]) / step), j = Math.round((lat - ys[0]) / step);
    return i >= 0 && i < W && j >= 0 && j < ys.length && !Number.isNaN(height[j * W + i]);
  };
  return lines.flatMap(({ level, line }) => {
    const parts = [[]];
    for (const p of line) if (land(p)) parts.at(-1).push(p); else if (parts.at(-1).length) parts.push([]);
    return parts.filter((p) => p.length > 5).map((part) => ({ level, line: part }));
  });
}

/** The same colours with a shade halfway inside each class: 5 °C would hide most of the map. */
export function halves({ from, colors }) {
  const parts = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const mix = (a, b) => `#${parts(a).map((v, i) => Math.round((v + parts(b)[i]) / 2).toString(16).padStart(2, "0")).join("")}`;
  const out = { from: [from[0]], colors: [colors[0], colors[1]] };
  for (let i = 1; i < from.length; i++) { out.from.push((from[i - 1] + from[i]) / 2, from[i]); out.colors.push(mix(colors[i], colors[i + 1]), colors[i + 1]); }
  return out;
}

// -------------------------------------------------------------------- loading

let file = null;
/** Altitudes: {stations: {id: m}, grids: {c, m, a}}. */
export function loadElevation() {
  file ??= get("data/elevation.json").then((r) => r.json()).then(({ stations, grids }) =>
    ({ stations, grids: Object.fromEntries(Object.entries(grids).map(([k, g]) => [k, parseGrid(g)])) })).catch((e) => { file = null; throw e; });
  return file;
}
