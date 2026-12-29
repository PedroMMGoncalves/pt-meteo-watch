// Weather fronts drawn by forecasters: analyses of Deutscher Wetterdienst (DWD) and forecasts
// of NOAA. Both publish only images, which scripts/fronts.py turns into lines and symbols.
import { HOUR } from "./model.js";

export const COLD = 1, WARM = 2, OCCLUDED = 3;
export const FRONTS = { [COLD]: ["Fria", "#6AA5FF"], [WARM]: ["Quente", "#FF6B6B"], [OCCLUDED]: ["Oclusa", "#F29BF2"] };

/** Chart to show at time t, or null. Up to now it is the last analysis before t, for at most
 *  12 h (or the next one, for 3 h). Otherwise it is the chart closest in time, up to 12 h
 *  away: the fronts are not moved between charts. */
export function chartAt(charts, t, now) {
  const list = (charts ?? []).map((chart) => ({ chart, d: Date.parse(chart.valid) - t }));
  const nearest = (some) => some.reduce((a, c) => (!a || Math.abs(c.d) < Math.abs(a.d) ? c : a), null)?.chart ?? null;
  if (t <= now + 60e3) {
    const analyses = list.filter(({ chart, d }) => !chart.hours && d >= -12 * HOUR && d <= 3 * HOUR);
    const before = analyses.filter(({ d }) => d <= 0);
    if (analyses.length) return nearest(before.length ? before : analyses);
  }
  return nearest(list.filter(({ d }) => Math.abs(d) <= 12 * HOUR));
}

/** Smooth curve through the points of a line (Catmull-Rom), with `n` points in each part. */
export function curve(line, n = 6) {
  const at = (i) => line[Math.min(line.length - 1, Math.max(0, i))], out = [];
  for (let i = 0; i < line.length - 1; i++) for (let k = 0; k < n; k++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], t = k / n;
    out.push([0, 1].map((q) => b[q] + 0.5 * t * (c[q] - a[q] + t * (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q] + t * (3 * (b[q] - c[q]) + d[q] - a[q])))));
  }
  return [...out, line.at(-1)];
}

/** Symbol of a front, pointing up from the middle of its base: a triangle when cold and a
 *  semicircle when warm. An occluded front has both in turn. */
export const symbol = (kind, i) => (+kind === COLD || (+kind === OCCLUDED && i % 2 === 0) ? "M-7,1 L0,-10 L7,1 Z" : "M-7,1 A7,7.5 0 0 1 7,1 Z");

const RAD = Math.PI / 180, KM = 111.2; // km in one degree of latitude
/** Share of the geostrophic wind across a front with which it moves. Cold fronts are often a
 *  little faster than warm ones, but one value keeps joined fronts together. */
const SPEED = 0.8;

/** Value of a grid between its points, or NaN outside. Latitudes can run either way. */
function sample({ xs, ys, values }, lat, lon) {
  const fx = (lon - xs[0]) / (xs[1] - xs[0]), fy = (lat - ys[0]) / (ys[1] - ys[0]), i = Math.floor(fx), j = Math.floor(fy), w = xs.length;
  if (i < 0 || j < 0 || i > w - 2 || j > ys.length - 2) return NaN;
  const a = fx - i, b = fy - j, v = (x, y) => values[y * w + x];
  return (v(i, j) * (1 - a) + v(i + 1, j) * a) * (1 - b) + (v(i, j + 1) * (1 - a) + v(i + 1, j + 1) * a) * b;
}

/** Speed (km/h) at which a front moves to the left of its direction [north, east]. The wind
 *  comes from the difference of pressure (hPa) along the front, 2 degrees to each side:
 *  a front lies where the wind changes, and the part across it is the same on both sides. */
export function across(grid, lat, lon, [north, east]) {
  const d = 2, k = Math.cos(lat * RAD), f = 2 * 7.292e-5 * Math.sin(Math.max(25, Math.abs(lat)) * RAD);
  const change = sample(grid, lat + d * north, lon + (d * east) / k) - sample(grid, lat - d * north, lon - (d * east) / k);
  return Number.isNaN(change) ? 0 : ((change * 100) / (2 * d * KM * 1000) / (1.25 * f)) * 3.6;
}

/** Longest move. On five charts of 2026-12-29 the fronts fitted the pressure troughs better
 *  after moving for 3, 6 and 9 h, but not for 12 h. */
export const REACH = 9 * HOUR;

/** Lines of a chart moved to time t with the wind of the model, or null while the pressure is
 *  missing. It is an estimate: fronts do not change shape, appear or disappear. */
export function moved(chart, t, pressureAt) {
  const start = Date.parse(chart.valid), hours = (t - start) / HOUR, n = Math.max(1, Math.ceil(Math.abs(hours)));
  const grids = Array.from({ length: n }, (_, i) => pressureAt(start + ((i + 0.5) / n) * hours * HOUR));
  if (grids.some((g) => !g)) return null;
  const all = Object.values(chart.lines).flat(), paths = new Map(all.map((f) => [f, drift(f.line, grids, hours)]));
  weld(all, paths);
  return Object.fromEntries(Object.entries(chart.lines).map(([kind, list]) => [kind, list.map((front) => {
    const { line, symbols } = front, path = paths.get(front);
    return { line: path, symbols: symbols.map(([lat, lon, turn]) => {
      const far = (p) => Math.hypot(p[0] - lat, (p[1] - lon) * Math.cos(lat * RAD));
      const i = line.reduce((best, p, j) => (far(p) < far(line[best]) ? j : best), 0);
      const angle = (l) => { const a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)]; return Math.atan2((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) / RAD; };
      return [lat + path[i][0] - line[i][0], lon + path[i][1] - line[i][1], turn + angle(path) - angle(line)];
    }) };
  })]));
}

/** Ends that touched on the chart (within 1 degree) meet again halfway. */
function weld(fronts, paths) {
  const ends = fronts.flatMap((f) => [0, f.line.length - 1].map((i) => ({ f, i, at: f.line[i] })));
  const shifts = ends.map((e) => {
    const near = ends.filter((o) => Math.hypot(o.at[0] - e.at[0], (o.at[1] - e.at[1]) * Math.cos(e.at[0] * RAD)) < 1);
    const gone = (o, q) => paths.get(o.f)[o.i][q] - o.at[q];
    return [0, 1].map((q) => near.reduce((sum, o) => sum + gone(o, q), 0) / near.length - gone(e, q));
  });
  ends.forEach(({ f, i }, k) => {
    const n = Math.min(8, f.line.length - 1); // the change fades along the line
    paths.set(f, paths.get(f).map((p, j) => { const share = Math.max(0, 1 - Math.abs(j - i) / n); return [p[0] + shifts[k][0] * share, p[1] + shifts[k][1] * share]; }));
  });
}

function drift(line, grids, hours) {
  const n = grids.length;
  let path = line;
  for (const grid of grids) {
    const step = path.map(([lat, lon], i) => {
      const a = path[Math.max(0, i - 2)], b = path[Math.min(path.length - 1, i + 2)], k = Math.cos(lat * RAD);
      const v = [b[0] - a[0], (b[1] - a[1]) * k], size = Math.hypot(...v) || 1, along = [v[0] / size, v[1] / size];
      const s = (across(grid, lat, lon, along) * SPEED * hours) / n / KM;
      return [s * along[1], (-s * along[0]) / k]; // to the left of the line
    });
    // Neighbours move together, so that the front keeps a smooth shape.
    path = path.map((p, i) => {
      const near = step.slice(Math.max(0, i - 4), i + 5);
      return [0, 1].map((q) => p[q] + near.reduce((sum, x) => sum + x[q], 0) / near.length);
    });
  }
  return path;
}
