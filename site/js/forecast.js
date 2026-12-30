// Model forecast. DWD: maps of rain, values of mean wind, temperature and pressure.
// Open-Meteo: values of gusts and waves.
// The functions above "loading" are pure and tested in tests/.
import { HOUR, SCALES, WIND_CLASSES } from "./model.js";
import { bounds, get, keep, mapBox } from "./satellite.js";

const DWD = "https://maps.dwd.de/geoserver/dwd/";
export const MODEL = { eu: "ICON-EU", global: "ICON", waves: "ECMWF WAM" };
const STEP = 3 * HOUR; // interval of the maps and of the animation
/** Pressure of the newest run in one file, made by scripts/pressure.py. */
const PRESSURE_FILE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/model/pressure.gz";
const FILE_AGE = 18 * HOUR; // longest time after the start of its run

/** kind "map" is an image made by DWD; kind "grid" is drawn here from values, which
 *  come from DWD one time at a time, or from Open-Meteo for all hours at once.
 *  The yellow, orange and red of the warnings are not used here: the maps of DWD have them
 *  and get the colours of this list instead (see recolour). */
export const LAYERS = {
  rain: { name: "Chuva em 3 h", unit: "mm", kind: "map", from: [0.1, 2, 5, 10, 15, 20, 25, 30, 40],
    colors: [null, "#A9CDEB", "#7FB4EE", "#5A97EE", "#3F78E4", "#3E58CF", "#5B45C8", "#8A4FE0", "#B74FE0", "#E05AE0"] },
  wind: { name: "Vento médio", unit: "km/h", kind: "grid", source: "dwd", set: "wind", field: "speed", ...WIND_CLASSES },
  // The colours of the stations, so that both can be compared on the map.
  temp: { name: "Temperatura a 2 m", short: "temperatura", unit: "°C", kind: "grid", source: "dwd", set: "temp", field: "temp", from: SCALES.temp.from, colors: SCALES.temp.colors },
  gusts: { name: "Rajadas", unit: "km/h", kind: "grid", set: "gusts", field: "gusts", ...WIND_CLASSES },
  waves: { name: "Altura das ondas", short: "ondas", unit: "m", kind: "grid", set: "waves", field: "height", from: [1, 2, 3, 4, 5, 7],
    colors: ["#2F5F78", "#4C8DB5", "#6FC3F0", "#B5E6F2", "#F4F1F7", "#B98CF0", "#E05AE0"] },
};

const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
/** Points asked for at Open-Meteo in each region. Every point counts for its limits (600 per
 *  minute, 5000 per hour and address), so there are about 300 at most. Over the mainland they are 0.5° apart, and wider over the sea. */
const GRID = {
  c: [[-18, -15, -13, -11.5, ...range(-10.5, -6, 0.5), -5, -3, -1, 2], [35, ...range(36, 43, 0.5), 44]],
  m: [range(-20.5, -13.5, 0.5), range(30.5, 35, 0.5)],
  a: [range(-38, -18, 1), range(32.5, 43.5, 1)],
  p: [range(-46, 8, 3), [20, ...range(23, 50, 3), 51]],
  n: [range(-70, 30, 5), [...range(15, 63, 4), 65]],
};
export function gridPoints(region) {
  const [xs, ys] = GRID[region];
  return { xs, ys, points: ys.flatMap((y) => xs.map((x) => [y, x])) };
}

/** Turn the answer for a list of points into one array of values per hour. */
export function parseGrid(json, region, set) {
  const { xs, ys, points } = gridPoints(region);
  if (!Array.isArray(json) || json.length !== points.length) throw new Error("Previsão incompleta");
  const times = json[0].hourly.time.map((t) => Date.parse(`${t}Z`));
  const name = set === "waves" ? "wave_height" : "wind_gusts_10m";
  return { xs, ys, times, [LAYERS[set].field]: times.map((_, h) => Float32Array.from(json, (p) => p.hourly[name][h] ?? NaN)) };
}

/** Read the plain GeoTIFF of DWD's coverage service: 64-bit numbers in tiles, without
 *  compression, on a regular grid. Rows are returned from south to north. */
export function parseTiff(buffer) {
  if (!isTiff(buffer)) throw new Error("Previsão sem valores para esta hora");
  const view = new DataView(buffer), little = view.getUint16(0) === 0x4949, tags = {};
  const types = { 3: [2, "getUint16"], 4: [4, "getUint32"], 12: [8, "getFloat64"] };
  const dir = view.getUint32(4, little);
  for (let i = 0; i < view.getUint16(dir, little); i++) {
    const p = dir + 2 + i * 12, [size, read] = types[view.getUint16(p + 2, little)] ?? [], n = view.getUint32(p + 4, little);
    if (!size) continue;
    const at = n * size > 4 ? view.getUint32(p + 8, little) : p + 8;
    tags[view.getUint16(p, little)] = Array.from({ length: n }, (_, k) => view[read](at + k * size, little));
  }
  const [W] = tags[256], [H] = tags[257], [tw] = tags[322] ?? [], [th] = tags[323] ?? [], n = tags[277]?.[0] ?? 1, geo = tags[34264];
  if (tags[258].some((b) => b !== 64) || tags[259][0] !== 1 || !tw || !geo || (tags[284]?.[0] ?? 1) !== 1) throw new Error("Previsão com formato diferente");
  const bands = Array.from({ length: n }, () => new Float32Array(W * H)), across = Math.ceil(W / tw);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < n; c++) {
    const at = tags[324][Math.floor(y / th) * across + Math.floor(x / tw)] + (((y % th) * tw + (x % tw)) * n + c) * 8;
    const v = view.getFloat64(at, little);
    bands[c][(H - 1 - y) * W + x] = Math.abs(v) < 1e4 ? v : NaN;
  }
  // The transform gives the corner of the first cell; values belong to the centres.
  return { bands, xs: Array.from({ length: W }, (_, i) => geo[3] + (i + 0.5) * geo[0]), ys: Array.from({ length: H }, (_, i) => geo[7] + (H - i - 0.5) * geo[5]) };
}

/** With a scale factor, DWD gives one of its 0.25° values for each larger cell: not the centre
 *  of the cell but the value 0.125° to the north-west of it. */
export const inPlace = (grid) => ({ ...grid, xs: grid.xs.map((x) => x - 0.125), ys: grid.ys.map((y) => y + 0.125) });

const isTiff = (buffer) => buffer.byteLength > 8 && [0x4949, 0x4d4d].includes(new DataView(buffer).getUint16(0));

/** Read the file of scripts/pressure.py, which describes the format: start of the run and one
 *  field for each time. A damaged file is an error. */
export async function parsePressure(buffer) {
  const bytes = new Uint8Array(await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const end = bytes.indexOf(10), head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
  const { width: W, height: H, runs } = head, n = W * H, view = new DataView(bytes.buffer, end + 1);
  if (head.format !== 1 || !n || view.byteLength !== n * runs.length * 2) throw new Error("Pressão com formato diferente");
  const xs = Array.from({ length: W }, (_, i) => head.west + i * head.dx), ys = Array.from({ length: H }, (_, i) => head.south + i * head.dy);
  const fields = new Map(), now = new Int32Array(n), change = new Int32Array(n), start = Date.parse(head.start);
  runs.forEach((run, k) => {
    for (let i = 0; i < n; i++) {
      change[i] = view.getInt16((k * n + i) * 2, true) + (i % W ? change[i - 1] : i ? change[i - W] : 0);
      now[i] += change[i];
    }
    const t = start + k * head.hours * HOUR;
    fields.set(t, { t, run: Date.parse(run), xs, ys, values: Float32Array.from(now, (v) => v / 10) });
  });
  return { run: Date.parse(head.run), fields };
}

/** Position on an axis with unequal steps: [index, fraction], or null outside it. */
export function locate(axis, x) {
  if (!(x >= axis[0] && x <= axis.at(-1))) return null;
  let i = 0;
  while (i < axis.length - 2 && x > axis[i + 1]) i++;
  return [i, (x - axis[i]) / (axis[i + 1] - axis[i])];
}
/** Value between four points. Points without data (waves on land) are left out, and the
 *  result is NaN when they are most of the weight. */
export function blend(values, width, [i, fx], [j, fy]) {
  let total = 0, weight = 0;
  for (const [k, w] of [[j * width + i, (1 - fx) * (1 - fy)], [j * width + i + 1, fx * (1 - fy)],
    [(j + 1) * width + i, (1 - fx) * fy], [(j + 1) * width + i + 1, fx * fy]]) {
    if (!Number.isNaN(values[k])) { total += values[k] * w; weight += w; }
  }
  return weight >= 0.5 ? total / weight : NaN;
}
export function sample(grid, values, lon, lat) {
  const x = locate(grid.xs, lon), y = locate(grid.ys, lat);
  return x && y ? blend(values, grid.xs.length, x, y) : NaN;
}

/** Highs and lows of one hour: points above (or below) everything around them, within
 *  about 5° of latitude and 7° of longitude, and at least 2 hPa from the average of the
 *  edge of that area. */
export function centres({ xs, ys }, values) {
  const W = xs.length, H = ys.length, out = [];
  const a0 = Math.max(1, Math.round(7 / (xs[1] - xs[0]))), b0 = Math.max(1, Math.round(5 / (ys[1] - ys[0])));
  for (let j = b0; j < H - b0; j++) for (let i = a0; i < W - a0; i++) {
    const v = values[j * W + i];
    let sum = 0, n = 0, above = true, below = true;
    for (let b = -b0; b <= b0 && (above || below); b++) for (let a = -a0; a <= a0; a++) {
      if (!a && !b) continue;
      const w = values[(j + b) * W + i + a], first = b < 0 || (!b && a < 0); // of two equal points, the first counts
      if (first ? !(v > w) : !(v >= w)) above = false;
      if (first ? !(v < w) : !(v <= w)) below = false;
      if (Math.abs(a) === a0 || Math.abs(b) === b0) { sum += w; n++; }
    }
    if (!(above || below) || Math.abs(v - sum / n) < 2) continue;
    // Top of the parabola through the three points of each axis: the letter then moves
    // smoothly between points of the grid.
    const top = (p, q) => { const bend = p - 2 * v + q; return bend ? Math.max(-0.5, Math.min(0.5, (p - q) / 2 / bend)) : 0; };
    out.push({ high: above, lon: xs[i] + top(values[j * W + i - 1], values[j * W + i + 1]) * (xs[1] - xs[0]),
      lat: ys[j] + top(values[(j - 1) * W + i], values[(j + 1) * W + i]) * (ys[1] - ys[0]), value: Math.round(v) });
  }
  return out;
}

/** Hour of the grid closest to t, or -1 when t is outside the forecast. Rain and gusts are for
 *  the hour that ends at their time (`period`), so it is the end of the hour with t. */
export function hourIndex(grid, t, period = false) {
  const i = Math[period ? "ceil" : "round"]((t - grid.times[0]) / HOUR);
  return i >= 0 && i < grid.times.length ? i : -1;
}

/** A rain map covers the 3 h until its time. This is the end of the interval with t. */
export const mapTime = (t) => (Math.floor(t / STEP) + 1) * STEP;
/** Values of the model are for one time: the closest one. */
export const pressureTime = (t) => Math.round(t / STEP) * STEP;

/** Runs that can have values for a time, newest first. They start every 6 h, and the newest
 *  one can still be arriving. */
export function runsFor(newest, time) {
  const run = Math.min(newest, Math.floor(time / (6 * HOUR)) * 6 * HOUR);
  return [run, run - 6 * HOUR];
}

/** Times of the animation: one in each 3 h interval, from the current one to 72 h ahead. */
export function steps(now) {
  const first = Math.floor(now / STEP) * STEP + STEP / 2, out = [now];
  for (let t = first + STEP; t <= now + 72 * HOUR; t += STEP) out.push(t);
  return out;
}

const rainLayer = (region) => (region === "c" || region === "m" ? "Icon-eu_reg00625_fd_sl_TOTPREC03H" : "Icon_reg025_fd_sl_TOTPREC03H");
const PRESSURE = "Icon_reg025_fd_sl_PMSL", WIND = "Icon_reg025_fd_sl_UV10M", TEMPERATURE = "Icon_reg025_fd_sl_T2M";
export const modelOf = (key, region) => (key === "waves" ? MODEL.waves : !["pressure", "wind", "temp"].includes(key) && (region === "c" || region === "m") ? MODEL.eu : MODEL.global);

function mapUrl(layer, region, time) {
  return `${DWD}ows?${new URLSearchParams({ service: "WMS", version: "1.3.0", request: "GetMap", layers: layer, styles: "",
    crs: "EPSG:3857", ...mapBox(region), format: "image/png", transparent: "true", time: new Date(time).toISOString() })}`;
}
export const rainUrl = (region, t) => mapUrl(rainLayer(region), region, mapTime(t));

/** Colours of DWD for the classes of rain in 3 h. The last ones, above 40 mm, are one class here. */
const DWD_RAIN = ["c0c0c0", "fefec0", "fefe5b", "cff200", "a0d625", "36c969", "00d7d7", "00a6dd", "0000fe", "9730c2", "d926c7", "fe0000", "a00000", "606060"];
/** Rain map with the colours of LAYERS. The image has a palette, so only the palette is written
 *  again. Any other format or colour is refused: the legend would be wrong. */
export function recolour(buffer) {
  const v = new DataView(buffer), px = new Uint8Array(buffer), chunk = {};
  for (let at = 8; at < px.length; at += 12 + v.getUint32(at)) chunk[String.fromCharCode(...px.subarray(at + 4, at + 8))] ??= at;
  if (!chunk.PLTE || !chunk.tRNS) throw new Error("Chuva: formato diferente");
  const at = chunk.PLTE + 8, end = at + v.getUint32(chunk.PLTE), alpha = chunk.tRNS + 8, known = v.getUint32(chunk.tRNS);
  for (let i = 0; at + 3 * i < end; i++) {
    if (i < known && !px[alpha + i]) continue;
    const k = DWD_RAIN.indexOf([0, 1, 2].map((j) => px[at + 3 * i + j].toString(16).padStart(2, "0")).join(""));
    if (k < 0) throw new Error("Chuva: cor desconhecida");
    const color = parseInt((LAYERS.rain.colors[k + 1] ?? LAYERS.rain.colors.at(-1)).slice(1), 16);
    px.set([color >> 16, (color >> 8) & 255, color & 255], at + 3 * i);
  }
  let crc = -1; // checksum of the name and the content of the chunk
  for (let i = at - 4; i < end; i++) { crc ^= px[i]; for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  v.setUint32(end, ~crc >>> 0);
  return buffer;
}

// -------------------------------------------------------------------- loading

/** Rain maps in memory, with our colours; resolves with the addresses that worked. */
export const keepRain = (urls, done) => keep(urls, done, async (blob) => new Blob([recolour(await blob.arrayBuffer())], { type: "image/png" }));

const cache = new Map(); // one request per key, repeated after 1 h
function once(key, make) {
  const old = cache.get(key);
  if (old && Date.now() - old.at < HOUR) return old.promise;
  const entry = { at: Date.now(), promise: make() };
  cache.set(key, entry);
  entry.promise.then((value) => { entry.value = value; }, () => { if (cache.get(key) === entry) cache.delete(key); });
  return entry.promise;
}

/** Answer kept in the browser for up to 3 h, so that opening the page again does not count
 *  for the limits of Open-Meteo. Works without storage too. */
export async function stored(key, url) {
  let store = null;
  try {
    store = await caches.open("forecast-1");
    const old = await store.match(`/${key}`);
    const at = Number(old?.headers.get("X-Time"));
    if (old && Date.now() - at < 3 * HOUR) return Object.assign(await old.json(), { readAt: at });
  } catch { /* storage blocked */ }
  const text = await (await get(url)).text(), json = JSON.parse(text);
  // A wrong answer is not kept: it would stay for 3 h, even after the source is right again
  if (![json].flat().every((x) => Object.values(x ?? {}).some((v) => v?.time?.length))) throw new Error("Resposta sem valores");
  try { for (const r of (await store?.keys()) ?? []) if (!(Date.now() - Number((await store.match(r))?.headers.get("X-Time")) < 3 * HOUR)) await store.delete(r); } catch { /* the old ones stay */ }
  try { await store?.put(`/${key}`, new Response(text, { headers: { "X-Time": String(Date.now()) } })); } catch { /* no space */ }
  return Object.assign(json, { readAt: Date.now() });
}

/** Gusts or waves from Open-Meteo, for every hour of the time axis. */
export const loadGrid = (region, set) => once(`${region} ${set}`, async () => {
  const { points } = gridPoints(region);
  const hour = (t) => new Date(t).toISOString().slice(0, 13) + ":00";
  const query = new URLSearchParams({
    latitude: points.map((p) => p[0]).join(), longitude: points.map((p) => p[1]).join(),
    start_hour: hour(Date.now() - 4 * HOUR), end_hour: hour(Date.now() + 77 * HOUR), cell_selection: "nearest",
    ...(set === "waves" ? { hourly: "wave_height", models: "ecmwf_wam025" }
      : { hourly: "wind_gusts_10m", models: modelOf(set, region) === MODEL.eu ? "icon_seamless" : "icon_global" }),
  });
  const host = set === "waves" ? "https://marine-api.open-meteo.com/v1/marine" : "https://api.open-meteo.com/v1/forecast";
  const answer = await stored(`${region}-${set}`, `${host}?${query}`);
  return { ...parseGrid(answer, region, set), readAt: answer.readAt };
});

/** Extent and scale of the values asked for at DWD. Pressure is always for the whole Atlantic,
 *  with a margin, because the search for highs and lows needs what is around them. */
function coverage(set, region) {
  if (set === "pressure") return { layer: PRESSURE, box: [[12, -78], [72, 38]], scale: 0.25 };
  return { layer: set === "temp" ? TEMPERATURE : WIND, box: bounds(region), scale: region === "n" || region === "p" ? 0.5 : 1 };
}
const fieldKey = (set, region, t) => `dwd ${set} ${set === "pressure" ? "" : region} ${pressureTime(t)}`;

let file = { at: -Infinity, promise: null, held: null };
/** The file with the pressure of the newest run, or null when it is missing, damaged or too
 *  old. It is asked for again after 10 min, and a newer run replaces all values. */
export function loadPressure() {
  if (Date.now() - file.at < HOUR / 6) return file.promise;
  file.at = Date.now();
  file.promise = (async () => {
    let next = null;
    try { next = await parsePressure(await (await get(PRESSURE_FILE, { signal: AbortSignal.timeout(8e3) })).arrayBuffer()); }
    catch (e) { console.warn("Ficheiro da pressão indisponível, a pedir ao DWD:", e.message); }
    const old = file.held, fresh = (f) => f && Date.now() - f.run < FILE_AGE;
    if (!fresh(next) || (old && next.run <= old.run)) next = fresh(old) ? old : null;
    if (next !== old) {
      for (const t of old?.fields.keys() ?? []) cache.delete(fieldKey("pressure", "", t));
      for (const [t, value] of next?.fields ?? []) cache.set(fieldKey("pressure", "", t), { at: Date.now(), promise: Promise.resolve(value), value });
    }
    return (file.held = next);
  })();
  return file.promise;
}

/** Mean wind, temperature or pressure for the 3 h step closest to t: pressure from the file
 *  when it has that time, and the rest from DWD. */
export const loadField = (set, region, t) => once(fieldKey(set, region, t), async () => {
  const known = set === "pressure" && (await loadPressure())?.fields.get(pressureTime(t));
  if (known) return known;
  const { layer, box: [[s, w], [n, e]], scale } = coverage(set, region), time = pressureTime(t);
  // Without the time of the run, this service answers with the oldest run that it keeps.
  let buffer, run;
  for (run of runsFor(await loadRun(set, region), time)) {
    const url = `${DWD}wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=dwd__${layer}&subset=Long(${w},${e})&subset=Lat(${s},${n})`
      + `&subset=time(%22${new Date(time).toISOString()}%22)&subset=REFERENCE_TIME(%22${new Date(run).toISOString()}%22)&format=image/tiff${scale < 1 ? `&scaleFactor=${scale}` : ""}`;
    buffer = await (await get(url)).arrayBuffer();
    if (isTiff(buffer)) break; // otherwise it is a message: this run has no values for this time
  }
  const { bands, xs, ys } = scale < 1 ? inPlace(parseTiff(buffer)) : parseTiff(buffer);
  if (set === "pressure") return { t: time, run, xs, ys, values: bands[0] };
  if (set === "temp") return { t: time, run, xs, ys, temp: bands[0] };
  const [u, v] = bands.map((b) => b.map((x) => x * 3.6)); // m/s to km/h
  return { t: time, run, xs, ys, u, v, speed: u.map((x, i) => Math.hypot(x, v[i])) };
});
/** The same, only if it has already arrived. */
export const readyField = (set, region, t) => cache.get(fieldKey(set, region, t))?.value ?? null;
export async function preloadFields(jobs, done) {
  const queue = [...jobs];
  await Promise.all([1, 2, 3, 4, 5, 6].map(async () => { for (let j; (j = queue.shift());) { await loadField(...j).catch(console.error); done?.(); } }));
}
/** The two model times around t: the same one twice when t is a model time. */
export const around = (t) => [Math.floor(t / STEP) * STEP, Math.ceil(t / STEP) * STEP];
/** Values at any time, by linear interpolation between the model times around it, or null
 *  while they have not arrived. For wind, the two components are interpolated. */
function between(set, region, t) {
  const [a, b] = around(t).map((x) => readyField(set, region, x));
  if (!a || !b) return null;
  if (a === b) return a;
  const f = (t - a.t) / (b.t - a.t), out = { ...b, t }, mix = (x, y) => x.map((v, i) => v + (y[i] - v) * f);
  for (const k of ["values", "temp", "u", "v"]) if (a[k]) out[k] = mix(a[k], b[k]);
  if (out.u) out.speed = out.u.map((x, i) => Math.hypot(x, out.v[i]));
  return out;
}
export const pressureAt = (t) => between("pressure", "", t);
/** Wind or temperature at t, in steps of 10 min. The last answer is kept, because the map is
 *  painted again only when it gets another object. */
const last = {};
export function fieldAt(set, region, t) {
  const [a, b] = around(t = Math.round(t / 6e5) * 6e5).map((x) => readyField(set, region, x)), old = last[set];
  if (old && old.t === t && old.a === a && old.b === b) return old.value;
  const value = between(set, region, t);
  last[set] = { t, a, b, value };
  return value;
}

/** Start time of the model run behind a layer. */
export const loadRun = (key, region) => once(`run ${key} ${modelOf(key, region)}`, async () => {
  const layer = { rain: rainLayer(region), pressure: PRESSURE, wind: WIND, temp: TEMPERATURE }[key];
  if (layer) {
    const xml = await (await get(`${DWD}${layer}/ows?service=WMS&version=1.3.0&request=GetCapabilities`)).text();
    return Date.parse(xml.match(/name="REFERENCE_TIME" default="([^"]+)"/)[1]);
  }
  const name = { [MODEL.eu]: "dwd_icon_eu", [MODEL.global]: "dwd_icon", [MODEL.waves]: "ecmwf_wam025" }[modelOf(key, region)];
  return (await (await get(`https://api.open-meteo.com/data/${name}/static/meta.json`)).json()).last_run_initialisation_time * 1000;
});
