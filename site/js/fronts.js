// Weather fronts taken from the surface analysis chart of Deutscher Wetterdienst (DWD).
// Forecasters draw the fronts and DWD publishes them only as an image. The fronts are the
// only parts in strong colours, so they are separated by colour and moved to our map.
import { HOUR } from "./model.js";
import { bounds, get, mapBox } from "./satellite.js";

const CHART = "https://www.dwd.de/DWD/wetter/wv_spez/hobbymet/wetterkarten/bwk_bodendruck_na_ana.png";
/** Polar stereographic projection of the chart, in pixels, fitted to its meridians and
 *  parallels on 2026-12-29. The coast of Portugal and the islands was used as a check. */
export const SIZE = [4389, 3114];
const PROJECTION = { x0: 2791.4, y0: -617.2, k: 6613.6, lon0: 10 };
const RAD = Math.PI / 180;
const radius = (lat) => PROJECTION.k * Math.tan(Math.PI / 4 - (lat * RAD) / 2);
export function toChart(lon, lat) {
  const r = radius(lat), a = (lon - PROJECTION.lon0) * RAD;
  return [PROJECTION.x0 + r * Math.sin(a), PROJECTION.y0 + r * Math.cos(a)];
}

export const COLD = 1, WARM = 2, OCCLUDED = 3;
export const FRONTS = { [COLD]: ["Fria", "#6AA5FF"], [WARM]: ["Quente", "#FF6B6B"], [OCCLUDED]: ["Oclusa", "#F29BF2"] };
/** Kind of front of one chart pixel, or 0. */
export function frontAt(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 75) return 0;
  return r > 180 && b > 180 ? OCCLUDED : b > r + 60 ? COLD : r > b + 60 && r > g + 60 ? WARM : 0;
}

const SEA = [[-23, 43.5], [-28, 36.5], [-15.5, 48.3], [-33, 44], [-12.7, 37.6], [-23, 53.5], [5, 38.7]];
const LAND = [[-4.5, 40.7], [2.3, 47.3], [12.5, 50.6], [26, 51.7], [4.3, 32.3], [15.7, 63.4], [-5.5, 32.5]];
/** True when land (grey) and sea (blue) are where the projection expects them. Without this
 *  check, a new chart layout would put the fronts in the wrong place without any error. */
export function fits(pixel) {
  // Share of blue among the points around a place; text and lines, which are dark, are left out.
  const blue = ([lon, lat]) => {
    const [x, y] = toChart(lon, lat).map(Math.round);
    let sea = 0, all = 0;
    for (let dy = -12; dy <= 12; dy += 4) for (let dx = -12; dx <= 12; dx += 4) {
      const [r, , b] = pixel(x + dx, y + dy);
      if (r > 100) { all++; if (b - r > 15) sea++; }
    }
    return sea * 2 > all;
  };
  return SEA.filter(blue).length === SEA.length && !LAND.some(blue);
}

/** Analyses are for 00, 06, 12 and 18 UTC and are published less than 6 h later. */
export const analysisTime = (published) => Math.floor(published / (6 * HOUR)) * 6 * HOUR;

/** An analysis describes the recent past: it is not shown for the future. */
export const covers = (analysis, t, now) => t <= now + 60e3 && t >= analysis - 3 * HOUR && t <= analysis + 12 * HOUR;

/** Forecast chart closest to t, or null when all are more than 12 h away. Charts are for 00 and
 *  12 UTC, and the fronts are not moved between them. */
export function forecastAt(charts, t) {
  const far = (c) => Math.abs(Date.parse(c.valid) - t);
  const best = (charts ?? []).reduce((a, c) => (!a || far(c) < far(a) ? c : a), null);
  return best && far(best) <= 12 * HOUR ? best : null;
}

let last = null;
/** @returns {{t, mask}} one byte per chart pixel with the kind of front */
export function loadFronts() {
  if (last && Date.now() - last.at < HOUR / 2) return last.promise;
  const entry = { at: Date.now(), promise: read() };
  last = entry;
  entry.promise.catch(() => { if (last === entry) last = null; });
  return entry.promise;
}
async function read() {
  const answer = await get(CHART, { cache: "no-cache", signal: AbortSignal.timeout(60e3) });
  const t = analysisTime(Date.parse(answer.headers.get("Last-Modified")));
  const image = await createImageBitmap(await answer.blob()), [W, H] = SIZE;
  if (Number.isNaN(t) || image.width !== W || image.height !== H) throw new Error("Carta de frentes com formato diferente");
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  image.close();
  const { data } = ctx.getImageData(0, 0, W, H), mask = new Uint8Array(W * H);
  if (!fits((x, y) => data.subarray((y * W + x) * 4))) throw new Error("Carta de frentes com outra projeção");
  let count = 0;
  for (let i = 0, k = 0; i < mask.length; i++, k += 4) if ((mask[i] = frontAt(data[k], data[k + 1], data[k + 2]))) count++;
  if (count > mask.length * 0.04) throw new Error("Carta de frentes com outras cores");
  canvas.width = canvas.height = 0; // frees the memory at once
  return { t, mask };
}

/** Draw the fronts of a region. Each pixel looks at 3 x 3 points of the chart. */
export function paintFronts(canvas, mask, region) {
  const { width, height } = mapBox(region), [[south, west], [north, east]] = bounds(region), [W, H] = SIZE, N = 3;
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), top = merc(north), bottom = merc(south);
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d"), image = ctx.createImageData(width, height), counts = new Uint8Array(width * height * 4);
  const sin = [], cos = [];
  for (let i = 0; i < width * N; i++) {
    const a = (west + ((i + 0.5) / (width * N)) * (east - west) - PROJECTION.lon0) * RAD;
    sin.push(Math.sin(a)); cos.push(Math.cos(a));
  }
  for (let j = 0; j < height * N; j++) {
    const y = top - ((j + 0.5) / (height * N)) * (top - bottom), r = radius((2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD);
    const row = Math.floor(j / N) * width;
    for (let i = 0; i < width * N; i++) {
      const cx = Math.round(PROJECTION.x0 + r * sin[i]), cy = Math.round(PROJECTION.y0 + r * cos[i]);
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
      const kind = mask[cy * W + cx];
      if (kind) counts[(row + Math.floor(i / N)) * 4 + kind]++;
    }
  }
  const rgb = [0, COLD, WARM, OCCLUDED].map((k) => k && [1, 3, 5].map((i) => parseInt(FRONTS[k][1].slice(i, i + 2), 16)));
  for (let i = 0; i < counts.length; i += 4) {
    const total = counts[i + 1] + counts[i + 2] + counts[i + 3];
    if (!total) continue;
    const kind = counts[i + 1] * 2 > total ? COLD : counts[i + 2] * 2 > total ? WARM : OCCLUDED;
    [image.data[i], image.data[i + 1], image.data[i + 2]] = rgb[kind];
    image.data[i + 3] = Math.min(255, (total * 2 * 255) / (N * N));
  }
  ctx.putImageData(image, 0, 0);
}
