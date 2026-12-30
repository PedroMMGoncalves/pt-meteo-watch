// Wind at the surface of the sea, seen by the ASCAT radars of the satellites Metop-B and Metop-C.
// EUMETSAT draws the arrows of each orbit. Each satellite passes in the morning and in the
// evening, and its two swaths leave gaps, which the other satellite fills in part.
import { bounds, get, mapBox } from "./satellite.js";

const HOUR = 3600e3, ORBIT = 100 * 60e3;
const HOST = "https://view.eumetsat.int/geoserver/";
export const LAYERS = ["eps:m01_ascat_wind", "eps:m03_ascat_wind"];
/** Colours of EUMETSAT and the class of each one here. Its limits are those of the Beaufort
 *  scale: 0.5, 1.5, 3.3, 5.5, 7.9, 10.7, 13.8, 17.1, 20.7, 24.4, 28.4 and 32.6 m/s. */
const SOURCE = ["FFFFFF", "AEF1F9", "96F7DC", "96F7B4", "6FF46F", "73ED12", "A4ED12", "DAED12", "EDC212", "ED8F12", "ED6312", "ED2912", "D70F2B"].map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)));
const CLASS = [0, 0, 0, 1, 2, 2, 3, 4, 4, 5, 6, 7, 7];
/** km/h, in the colours of the other wind of the page. */
export const SCALE = { from: [12, 20, 39, 50, 75, 88, 102], colors: ["#7F949D", "#8FB3AD", "#BDEBDD", "#6FD3B5", "#22B08D", "#6C8CF5", "#8A5CF0", "#E05AE0"] };
const near = new Map();
/** Class of a colour of EUMETSAT: the closest one, because the edges of the arrows are blended. */
export function classOf(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  if (!near.has(key)) {
    const far = SOURCE.map((c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2);
    near.set(key, CLASS[far.indexOf(Math.min(...far))]);
  }
  return near.get(key);
}

/** The satellites cross the equator at about 9:30 and 21:30 of local solar time, so the hour of
 *  a pass depends on the longitude. Orbits of the two last cycles (a morning or an evening) that
 *  can see the region, newest cycle first. `latest` has the start of the newest orbit of each
 *  layer. A cycle counts when half of its orbits are in. */
export function cycles(latest, [[, west], [, east]], now) {
  const out = [], day = Math.floor(now / (24 * HOUR)) * 24 * HOUR;
  for (const base of [45.5, 33.5, 21.5, 9.5, -2.5, -14.5, -26.5]) { // hours after the start of the day
    const from = day + (base - east / 15 - 0.4) * HOUR - ORBIT, to = day + (base - west / 15 + 0.4) * HOUR;
    const all = latest.flatMap((last, i) => {
      const list = [];
      for (let t = last - Math.floor((last - from) / ORBIT) * ORBIT; t <= to; t += ORBIT) list.push({ layer: LAYERS[i], t, there: t <= last });
      return list;
    });
    const there = all.filter((p) => p.there);
    if (there.length && there.length >= all.length / 2) out.push(there.sort((a, b) => b.t - a.t));
    if (out.length === 2) break;
  }
  return out;
}

async function newest(layer) {
  const xml = await (await get(`${HOST}${layer.replace(":", "/")}/wms?service=WMS&version=1.3.0&request=GetCapabilities`)).text();
  const t = Date.parse(xml.match(/<Dimension name="time" default="([^"]+)"/)?.[1]);
  if (Number.isNaN(t)) throw new Error("Vento no mar: hora em falta");
  return t;
}
const CELL = 14; // pixels
/** Draw one orbit where no newer one has arrows, with the colours of this page. Returns whether it has any. */
export function merge(out, data, taken, width, height) {
  const across = Math.ceil(width / CELL), here = new Set();
  let any = false;
  for (let k = 0; k < data.length; k += 4) {
    if (!data[k + 3]) continue;
    any = true;
    const p = k / 4, cell = Math.floor(Math.floor(p / width) / CELL) * across + Math.floor((p % width) / CELL);
    if (taken.has(cell)) continue;
    here.add(cell);
    const c = SCALE.colors[classOf(data[k], data[k + 1], data[k + 2])];
    for (let i = 0; i < 3; i++) out[k + i] = parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
    out[k + 3] = data[k + 3];
  }
  for (const cell of here) taken.add(cell);
  return any;
}

const DETAIL = 60; // pixels in each degree: with more, EUMETSAT draws other symbols instead of arrows
const kept = new Map();
/** Canvas with the last passes over the region, and the start of the first orbit and the end of the last. */
export async function load(region, wide, now) {
  const latest = await Promise.all(LAYERS.map((l) => newest(l).catch((e) => { console.error(e); return null; })));
  if (latest.every((t) => t === null)) throw new Error("Vento no mar: sem resposta");
  const { bbox, width: w, height: h } = mapBox(region), width = Math.round(wide), height = Math.round((width * h) / w), key = `${region} ${width} ${latest}`;
  if (kept.has(key)) return kept.get(key);
  const [[, west], [, east]] = bounds(region), dpi = Math.max(90, Math.round((90 * width) / (east - west) / DETAIL));
  const known = latest.flatMap((t, i) => (t === null ? [] : [[t, LAYERS[i]]]));
  for (const cycle of cycles(latest.map((t) => t ?? -Infinity), bounds(region), now).map((c) => c.filter((p) => known.some(([, l]) => l === p.layer)))) {
    const images = await Promise.all(cycle.map(async ({ layer, t }) => {
      const query = new URLSearchParams({ service: "WMS", version: "1.3.0", request: "GetMap", layers: layer, styles: "", crs: "EPSG:3857", bbox, width, height, format: "image/png", transparent: "true", format_options: `dpi:${dpi}`, time: `${new Date(t).toISOString().slice(0, 19)}Z` });
      return createImageBitmap(await (await get(`${HOST}wms?${query}`)).blob());
    }));
    const canvas = Object.assign(document.createElement("canvas"), { width, height }), ctx = canvas.getContext("2d", { willReadFrequently: true });
    const out = new ImageData(width, height), taken = new Set(), seen = [];
    images.forEach((image, i) => {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0);
      if (merge(out.data, ctx.getImageData(0, 0, width, height).data, taken, width, height)) seen.push(cycle[i].t);
    });
    if (!seen.length) continue;
    ctx.putImageData(out, 0, 0);
    const result = { canvas, from: Math.min(...seen), to: Math.max(...seen) + ORBIT };
    for (const old of kept.keys()) if (old.startsWith(`${region} `)) kept.delete(old);
    kept.set(key, result);
    return result;
  }
  return null;
}
