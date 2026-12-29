// Model forecast: DWD maps (rain, pressure) and Open-Meteo values (wind, gusts, waves).
// The functions above "loading" are pure and tested in tests/.
import { HOUR } from "./model.js";
import { get, mapBox } from "./satellite.js";

const DWD = "https://maps.dwd.de/geoserver/dwd/";
export const MODEL = { eu: "ICON-EU", global: "ICON", waves: "ECMWF WAM" };
const STEP = 3 * HOUR; // interval of the maps and of the animation

/** kind "map" is an image made by DWD; kind "grid" is drawn here from values.
 *  The yellow, orange and red of the warnings are used only where DWD paints the map. */
export const LAYERS = {
  rain: { name: "Chuva em 3 h", unit: "mm", kind: "map", from: [0.1, 2, 5, 10, 15, 20, 25, 30, 40],
    colors: [null, "#C0C0C0", "#FEFEC0", "#FEFE5B", "#CFF200", "#A0D625", "#36C969", "#00D7D7", "#00A6DD", "#0000FE"] },
  wind: { name: "Vento médio", unit: "km/h", kind: "grid", set: "wind", field: "speed", from: [10, 20, 35, 50, 65],
    colors: ["#5E7078", "#BDEBDD", "#6FD3B5", "#22B08D", "#8A5CF0", "#E05AE0"] },
  gusts: { name: "Rajadas", unit: "km/h", kind: "grid", set: "wind", field: "gusts", from: [20, 35, 50, 70, 90, 110],
    colors: ["#5E7078", "#BDEBDD", "#6FD3B5", "#22B08D", "#6C8CF5", "#8A5CF0", "#E05AE0"] },
  waves: { name: "Altura das ondas", short: "ondas", unit: "m", kind: "grid", set: "waves", field: "height", from: [1, 2, 3, 4, 5, 7],
    colors: ["#2F5F78", "#4C8DB5", "#6FC3F0", "#B5E6F2", "#F4F1F7", "#B98CF0", "#E05AE0"] },
};

const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
/** Points asked for in each region, at most about 300: the free service counts requests
 *  per minute. Over the mainland they are 0.5° apart, and wider over the sea. */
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

/** Turn the answer for a list of points into one array of values per hour.
 *  Wind is stored as components, because directions cannot be averaged. */
export function parseGrid(json, region, set) {
  const { xs, ys, points } = gridPoints(region);
  if (!Array.isArray(json) || json.length !== points.length) throw new Error("Previsão incompleta");
  const times = json[0].hourly.time.map((t) => Date.parse(`${t}Z`));
  const table = (value) => times.map((_, h) => Float32Array.from(json, (p) => value(p.hourly, h) ?? NaN));
  if (set === "waves") return { xs, ys, times, height: table((p, h) => p.wave_height[h]) };
  const part = (f) => table((p, h) => {
    const v = p.wind_speed_10m[h], d = p.wind_direction_10m[h];
    return v === null || d === null ? NaN : -v * f((d * Math.PI) / 180);
  });
  return { xs, ys, times, u: part(Math.sin), v: part(Math.cos),
    speed: table((p, h) => p.wind_speed_10m[h]), gusts: table((p, h) => p.wind_gusts_10m[h]) };
}

/** Position on an axis with unequal steps: [index, fraction], or null outside it. */
function locate(axis, x) {
  if (!(x >= axis[0] && x <= axis.at(-1))) return null;
  let i = 0;
  while (i < axis.length - 2 && x > axis[i + 1]) i++;
  return [i, (x - axis[i]) / (axis[i + 1] - axis[i])];
}
/** Value between four points. Points without data (waves on land) are left out, and the
 *  result is NaN when they are most of the weight. */
function blend(values, width, [i, fx], [j, fy]) {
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

/** Hour of the grid closest to t, or -1 when t is outside the forecast. */
export function hourIndex(grid, t) {
  const i = Math.round((t - grid.times[0]) / HOUR);
  return i >= 0 && i < grid.times.length ? i : -1;
}

/** A rain map covers the 3 h until its time. This is the end of the interval with t. */
export const mapTime = (t) => (Math.floor(t / STEP) + 1) * STEP;
/** Pressure is a value at one time: the closest map. */
export const pressureTime = (t) => Math.round(t / STEP) * STEP;

/** Times of the animation: one in each 3 h interval, from the current one to 72 h ahead. */
export function steps(now) {
  const first = Math.floor(now / STEP) * STEP + STEP / 2, out = [now];
  for (let t = first + STEP; t <= now + 72 * HOUR; t += STEP) out.push(t);
  return out;
}

const rainLayer = (region) => (region === "c" || region === "m" ? "Icon-eu_reg00625_fd_sl_TOTPREC03H" : "Icon_reg025_fd_sl_TOTPREC03H");
const PRESSURE = "Icon_reg025_fd_sl_PMSL";
export const modelOf = (key, region) => (key === "waves" ? MODEL.waves : key !== "pressure" && (region === "c" || region === "m") ? MODEL.eu : MODEL.global);

function mapUrl(layer, region, time) {
  return `${DWD}ows?${new URLSearchParams({ service: "WMS", version: "1.3.0", request: "GetMap", layers: layer, styles: "",
    crs: "EPSG:3857", ...mapBox(region), format: "image/png", transparent: "true", time: new Date(time).toISOString() })}`;
}
export const rainUrl = (region, t) => mapUrl(rainLayer(region), region, mapTime(t));
export const pressureUrl = (region, t) => mapUrl(PRESSURE, region, pressureTime(t));

// -------------------------------------------------------------------- loading

const cache = new Map(); // one request per region and set of values, repeated after 1 h
function once(key, make) {
  const old = cache.get(key);
  if (old && Date.now() - old.at < HOUR) return old.promise;
  const entry = { at: Date.now(), promise: make() };
  cache.set(key, entry);
  entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return entry.promise;
}

export const loadGrid = (region, set) => once(`${region} ${set}`, async () => {
  const { points } = gridPoints(region);
  const hour = (t) => new Date(t).toISOString().slice(0, 13) + ":00";
  const query = new URLSearchParams({
    latitude: points.map((p) => p[0]).join(), longitude: points.map((p) => p[1]).join(),
    start_hour: hour(Date.now() - 4 * HOUR), end_hour: hour(Date.now() + 74 * HOUR), cell_selection: "nearest",
    ...(set === "waves" ? { hourly: "wave_height", models: "ecmwf_wam025" }
      : { hourly: "wind_speed_10m,wind_direction_10m,wind_gusts_10m", models: modelOf(set, region) === MODEL.eu ? "icon_seamless" : "icon_global" }),
  });
  const host = set === "waves" ? "https://marine-api.open-meteo.com/v1/marine" : "https://api.open-meteo.com/v1/forecast";
  return parseGrid(await (await get(`${host}?${query}`)).json(), region, set);
});

/** Start time of the model run behind a layer. */
export const loadRun = (key, region) => once(`run ${key} ${modelOf(key, region)}`, async () => {
  if (key === "rain" || key === "pressure") {
    const xml = await (await get(`${DWD}${key === "rain" ? rainLayer(region) : PRESSURE}/ows?service=WMS&version=1.3.0&request=GetCapabilities`)).text();
    return Date.parse(xml.match(/name="REFERENCE_TIME" default="([^"]+)"/)[1]);
  }
  const name = { [MODEL.eu]: "dwd_icon_eu", [MODEL.global]: "dwd_icon", [MODEL.waves]: "ecmwf_wam025" }[modelOf(key, region)];
  return (await (await get(`https://api.open-meteo.com/data/${name}/static/meta.json`)).json()).last_run_initialisation_time * 1000;
});
