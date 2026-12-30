// Rain rate from the weather radars of Europe: composite of EUMETNET OPERA, every 15 min.
// It joins the radars of mainland Portugal, Spain and their neighbours. The files are
// GeoTIFFs in tiles, and only the tiles over the region are read.
import { get } from "./satellite.js";

const STORE = "https://s3.r1.cloud.eumetsat.int/openradar-24h/";
const RAD = Math.PI / 180, MIN = 60e3;
/** Classes of rain rate, mm/h, in the colours of the rain at the stations. */
export const SCALE = { from: [0.1, 0.5, 2, 5, 10, 30], colors: [null, "#9FB4C4", "#C9E6FF", "#7BB8FF", "#3F86F5", "#8A5CF0", "#E05AE0"] };
export const NONE = -1; // no radar covers the place

// Lambert azimuthal equal-area projection of the composite, on the WGS84 ellipsoid.
const A = 6378137, E2 = 0.00669437999014, E = Math.sqrt(E2), LAT0 = 55 * RAD, LON0 = 10 * RAD, X0 = 1950000, Y0 = 2100000;
export const WIDTH = 3800000, HEIGHT = 4400000; // metres
const q = (s) => (1 - E2) * (s / (1 - E2 * s * s) - Math.log((1 - E * s) / (1 + E * s)) / (2 * E));
const QP = q(1), B0 = Math.asin(q(Math.sin(LAT0)) / QP), RQ = A * Math.sqrt(QP / 2);
const D = (A * Math.cos(LAT0)) / Math.sqrt(1 - E2 * Math.sin(LAT0) ** 2) / (RQ * Math.cos(B0));
/** Metres from the left and from the top of the composite. */
export function project(lon, lat) {
  const b = Math.asin(q(Math.sin(lat * RAD)) / QP), l = lon * RAD - LON0;
  const k = RQ * Math.sqrt(2 / (1 + Math.sin(B0) * Math.sin(b) + Math.cos(B0) * Math.cos(b) * Math.cos(l)));
  return [X0 + k * D * Math.cos(b) * Math.sin(l), Y0 - (k / D) * (Math.cos(B0) * Math.sin(b) - Math.sin(B0) * Math.cos(b) * Math.cos(l))];
}

/** Levels of detail in the header of a tiled GeoTIFF: size, tile size and place of each tile. */
export function levels(buffer) {
  const v = new DataView(buffer), out = [];
  if (v.getUint16(0) !== 0x4949 || v.getUint16(2, true) !== 42) throw new Error("Radar: formato diferente");
  for (let at = v.getUint32(4, true); at;) {
    const n = v.getUint16(at, true), tag = {};
    for (let i = 0; i < n; i++) {
      const p = at + 2 + i * 12, type = v.getUint16(p + 2, true), count = v.getUint32(p + 4, true), size = { 3: 2, 4: 4 }[type];
      if (!size) continue;
      const from = size * count > 4 ? v.getUint32(p + 8, true) : p + 8;
      tag[v.getUint16(p, true)] = Array.from({ length: count }, (_, k) => (size === 2 ? v.getUint16(from + 2 * k, true) : v.getUint32(from + 4 * k, true)));
    }
    const [[w], [h], [tile]] = [tag[256], tag[257], tag[322]];
    // Two 32-bit numbers in each point (rain rate and quality), compressed with deflate.
    if (tag[258]?.[0] !== 32 || tag[339]?.[0] !== 3 || tag[259]?.[0] !== 8 || (tag[317]?.[0] ?? 1) !== 1 || tag[284]?.[0] !== 1) throw new Error("Radar: formato diferente");
    out.push({ w, h, tile, bands: tag[277][0], offsets: tag[324], sizes: tag[325] });
    at = v.getUint32(at + 2 + n * 12, true);
  }
  return out;
}

/** Times and addresses in a list of the store. */
export const parseList = (xml) => [...xml.matchAll(/<Key>([^<]*OPERA@(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)@0@RATE\.tiff)<\/Key>/g)]
  .map(([, key, ...d]) => ({ t: Date.UTC(d[0], d[1] - 1, d[2], d[3], d[4]), url: STORE + key }));

/** Composites of the last 3 h and a half, oldest first. */
export async function list(now) {
  const from = now - 210 * MIN, name = (t) => { const s = new Date(t).toISOString(); return { day: s.slice(0, 10).replaceAll("-", "/"), at: s.slice(0, 16).replace(/[-:]/g, "") }; };
  const days = [...new Set([name(from).day, name(now).day])];
  const lists = await Promise.all(days.map(async (day) => {
    const prefix = `${day}/OPERA/COMP/`, after = day === name(from).day ? `&start-after=${encodeURIComponent(`${prefix}OPERA@${name(from).at}`)}` : "";
    return parseList(await (await get(`${STORE}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(prefix)}${after}`, { cache: "no-cache" })).text());
  }));
  return lists.flat().sort((a, b) => a.t - b.t);
}

/** Composite for time t: the last one until then, at most `age` old. */
export const frameAt = (frames, t, age = 30 * MIN) => (frames ?? []).findLast((f) => f.t <= t && t - f.t <= age) ?? null;

const part = async (url, from, size) => {
  const r = await get(url, { headers: { Range: `bytes=${from}-${from + size - 1}` } }), b = await r.arrayBuffer();
  return r.status === 206 ? b : b.slice(from, from + size); // the whole file, if the store ignores the range
};
const inflate = async (bytes) => new Float32Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());

/** For each pixel of a Mercator image of the region, its place in the composite (0 to 1). */
const places = new Map();
function place(region, [[s, w], [n, e]], width, height) {
  if (!places.has(region)) {
    const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), top = merc(n), low = merc(s), out = new Float32Array(width * height * 2);
    for (let j = 0, k = 0; j < height; j++) {
      const lat = (2 * Math.atan(Math.exp(top - ((j + 0.5) / height) * (top - low))) - Math.PI / 2) / RAD;
      for (let i = 0; i < width; i++) { const [x, y] = project(w + ((i + 0.5) / width) * (e - w), lat); out[k++] = x / WIDTH; out[k++] = y / HEIGHT; }
    }
    places.set(region, out);
  }
  return places.get(region);
}

const kept = new Map(), ready = new Map();
/** Classes (index of SCALE.colors, or NONE) of every pixel of the region. */
export function load(frame, region, box, width, height) {
  const key = `${region} ${frame.t}`;
  if (!kept.has(key)) {
    const job = read(frame, region, box, width, height);
    kept.set(key, job);
    job.then((v) => ready.set(key, v), () => kept.delete(key));
    for (const old of kept.keys()) { if (kept.size <= 48) break; kept.delete(old); ready.delete(old); }
  }
  return kept.get(key);
}
export const loaded = (frame, region) => ready.get(`${region} ${frame.t}`) ?? null;

async function read(frame, region, box, width, height) {
  const head = await part(frame.url, 0, 32768), all = levels(head);
  frame.mainland = mainland(head);
  const { w, h, tile, bands, offsets, sizes } = all[box[1][1] - box[0][1] > 20 ? 1 : 0]; // 4 km in wide views, 2 km in the others
  const at = place(region, box, width, height), across = Math.ceil(w / tile), wanted = new Map(), index = new Int32Array(width * height).fill(-1);
  for (let k = 0; k < index.length; k++) {
    const x = Math.floor(at[2 * k] * w), y = Math.floor(at[2 * k + 1] * h);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    index[k] = y * w + x;
    wanted.set(Math.floor(y / tile) * across + Math.floor(x / tile), null);
  }
  await Promise.all([...wanted.keys()].map(async (i) => { if (sizes[i]) wanted.set(i, await inflate(await part(frame.url, offsets[i], sizes[i]))); }));
  const out = new Int8Array(index.length).fill(NONE);
  for (let k = 0; k < index.length; k++) {
    if (index[k] < 0) continue;
    const x = index[k] % w, y = Math.floor(index[k] / w), data = wanted.get(Math.floor(y / tile) * across + Math.floor(x / tile));
    if (data) out[k] = classOf(data[((y % tile) * tile + (x % tile)) * bands]);
  }
  return out;
}
/** Not a number means that the radar saw no rain; a large negative number, no radar. */
export const classOf = (v) => (v < 0 ? NONE : Number.isNaN(v) ? 0 : SCALE.from.filter((f) => v >= f).length);

/** Rain inside each area: share of its pixels with rain, largest first, and share of all the
 *  pixels that no radar covers. `areas` has the pixels of each area: [[code, [pixel, ...]], ...]. */
export function rainIn(classes, areas) {
  let all = 0, none = 0;
  const wet = [];
  for (const [code, pixels] of areas) {
    let rain = 0;
    for (const k of pixels) { if (classes[k] > 0) rain++; else if (classes[k] === NONE) none++; }
    all += pixels.length;
    if (rain) wet.push({ code, share: rain / pixels.length });
  }
  return { wet: wet.sort((a, b) => b.share - a.share), hidden: all ? none / all : 1 };
}

/** Radars of the mainland named in the header of a composite, out of 3. */
export const mainland = (head) => new Set(new TextDecoder("latin1").decode(head).match(/(?<![a-z])pt(?!flr|smg|ter|pst)[a-z]{3}(?![a-z])/g)).size;

/** Draw the rain, and a thin line where the coverage of the radars ends. The pixels in `hide`
 *  are left empty: another image has them. */
export function paint(canvas, classes, width, height, hide = null) {
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d"), image = ctx.createImageData(width, height), px = new Uint32Array(image.data.buffer);
  const colors = SCALE.colors.map((c) => (c ? (0xff000000 | (parseInt(c.slice(5, 7), 16) << 16) | (parseInt(c.slice(3, 5), 16) << 8) | parseInt(c.slice(1, 3), 16)) >>> 0 : 0));
  for (let k = 0; k < px.length; k++) {
    if (hide?.[k]) continue;
    if (classes[k] > 0) px[k] = colors[classes[k]];
    else if (classes[k] === 0 && ((k % width && classes[k - 1] === NONE) || (k % width < width - 1 && classes[k + 1] === NONE) || classes[k - width] === NONE || classes[k + width] === NONE)
      && (k + Math.floor(k / width)) % 10 < 6) px[k] = 0xd9e6dccd;
  }
  ctx.putImageData(image, 0, 0);
}
