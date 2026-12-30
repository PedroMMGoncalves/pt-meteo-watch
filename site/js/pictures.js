// Pictures and pressure of a past day: satellite (NASA GIBS and EUMETSAT), rain estimated from
// satellites (IMERG, NASA) and sea level pressure (ERA5, through Open-Meteo). All are read by the
// browser from the source, without a key. The functions are pure and tested in tests/.
import { contours, labels, refine } from "./isobars.js";
import { centres } from "./forecast.js";
import { SCALE } from "./radar.js";

/** First day of each source. */
export const SINCE = { day: "2000-02-24", rain: "1998-01-01", infrared: "2020-10-01", pressure: "1940-01-02" };
const DAY = 864e5, GIBS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&STYLES=";
const hh = (hour) => String(hour).padStart(2, "0");
const part = ([w, s, e, n], width) => `&BBOX=${[w, s, e, n].join()}&WIDTH=${width}&HEIGHT=${Math.round((width * (n - s)) / (e - w))}`;
/** Daylight picture made of the passes of Terra (about 11:00) over those of Aqua (about 14:00). */
export const dayUrl = (day, box, width) => `${GIBS}${part(box, width)}&FORMAT=image/jpeg&LAYERS=MODIS_Aqua_CorrectedReflectance_TrueColor,MODIS_Terra_CorrectedReflectance_TrueColor&TIME=${day}`;
export const rainUrl = (day, hour, box, width) => `${GIBS}${part(box, width)}&FORMAT=image/png&TRANSPARENT=true&LAYERS=IMERG_Precipitation_Rate_30min&TIME=${day}T${hh(hour)}:00:00Z`;
export const infraredUrl = (day, hour, box, width) => `https://view.eumetsat.int/geoserver/wms?service=WMS&request=GetMap&version=1.1.1&srs=EPSG:4326&styles=&layers=msg_fes:ir108&format=image/jpeg${part(box, width).toLowerCase()}&time=${day}T${hh(hour)}:00:00Z`;

/** Colours of the picture of NASA by class of our rain scale: six digits each. They use yellow,
 *  orange and red, which this page keeps for warnings. */
const TABLE = [null, "00764e00784b007b48007e4500814200833e00863a008936008c32008e2e00912900942400971f00991a009c14009f0f00a20900a50303a70009aa0010ad0017b0001eb20026b5002db80035bb003dbd0045c000b1faeeaefaefaaf9efa7f8f0a4f8f1a1f7f29ef6f39bf5f498f4f495f1f392eef28febf18ce7f089e4ef86e0ee84dded81d9ec7ed5ea7cd1e979cde876c9e674c5e571c1e46fbde26db8e16ab4df68b0dd66abdc",
  "4ec30056c6005fc80068cb0072ce007bd10085d4008fd60099d900a3dc00aedf00b8e100c3e400cfe700daea00e6ec00efed00f2e600f5e000f7d900fad200fdca00ffc201ffb904ffb00663a7da61a2d85f9ed75d99d55b95d35990d1578ccf5587cd5383cb517ec94f7ac74d75c54f73c44d70c54c6dc64b6ac74a66c94963ca485fcb465ccc4558cd4454ce4350d0424cd14048d2",
  "ffa809ffa00cff980fff9011ff8814ff8117ff7a1aff731cff6c1fff6522ff5f25ff5927ff532aff4d2dff47303f44d33e40d43f3dd5413cd7433bd84539d94838da4a37db4d36dc5035de5334df5632e05931e15c30e25f2fe4",
  "ff4233ff342cff2626ff2020ff1a1aff1313ff0d0dff0707ff0101fa0000f30000ed0000632ee5662de66a2be76a25e86a1fe86b19e96d14e96f12e57010e1720fdd740dd9750cd5",
  "e70000e10000da0000d40000ce0000c80000c20000bb0000b50000af0000a90000a200009c00009600009000008a00008300007d0000770000710000770bd1780acc790ac77a0ac17a09bc7b09b77b09b27b09ac7a08a77a08a279089d78089877079276078d74078872068370067d6e06786c067369056e",
  "6a00006400005e00005800005200004b00004500003f00003900003300006605696305635e045d59045654044f4f044849034244033c3f03363a0330"];
const CLASS = new Map(TABLE.flatMap((text, k) => (text?.match(/.{6}/g) ?? []).map((c) => [parseInt(c, 16), k])));
/** Changes the colours of the pixels in place and returns how many have rain. */
export function recolour(data) {
  let wet = 0;
  for (let i = 0; i < data.length; i += 4) {
    const k = data[i + 3] ? CLASS.get((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) : 0;
    if (!k) { data[i + 3] = 0; continue; }
    const c = parseInt(SCALE.colors[k].slice(1), 16);
    data[i] = c >> 16; data[i + 1] = (c >> 8) & 255; data[i + 2] = c & 255; data[i + 3] = 215;
    wet++;
  }
  return wet;
}
/** Whether a picture has nothing: the source sends a black one when it has no passes. */
export function isBlank(data) {
  let light = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 60) light++;
  return light < data.length / 4 / 50;
}

// ------------------------------------------------------------------- pressure

/** Area of the chart. The pressure is asked for in two grids: a wide one of 4°, larger than the
 *  chart because highs and lows need what is around, and a closer one of 1.5° around Iberia, where
 *  a small and deep low would pass between the points of the first. */
export const WIDE = [-36, 30, 12, 58];
const axis = (from, step, n) => Array.from({ length: n }, (_, i) => from + step * i);
export const GRID = { xs: axis(-44, 4, 17), ys: axis(26, 4, 10) }, NEAR = { xs: axis(-15, 1.5, 11), ys: axis(34.5, 1.5, 9) };
const POINTS = [GRID, NEAR].flatMap(({ xs, ys }) => ys.flatMap((y) => xs.map((x) => [y, x])));
/** Both on one grid of 0.5°. The closer one enters little by little over its outer 1.5°. */
export function joined(values) {
  const all = ({ xs, ys }) => [[ys[0], xs[0]], [ys.at(-1), xs.at(-1)]], far = refine(GRID, values, all(GRID), 8), near = refine(NEAR, values.slice(GRID.xs.length * GRID.ys.length), all(NEAR), 3), W = near.xs.length;
  const [w, e, s, n] = [near.xs[0], near.xs.at(-1), near.ys[0], near.ys.at(-1)];
  far.ys.forEach((y, j) => { if (y >= s && y <= n) far.xs.forEach((x, i) => {
    if (x < w || x > e) return;
    const part = Math.min(1, Math.min(x - w, e - x, y - s, n - y) / 1.5), k = j * far.xs.length + i;
    far.values[k] += part * (near.values[Math.round((y - s) * 2) * W + Math.round((x - w) * 2)] - far.values[k]);
  }); });
  return far;
}
/** Open-Meteo counts up to 14 days as one request, so days are asked for in fixed blocks of 14. */
export function blockOf(day, last) {
  const from = Math.floor(Date.parse(day) / DAY / 14) * 14 * DAY, iso = (t) => new Date(t).toISOString().slice(0, 10), to = iso(from + 13 * DAY);
  return { from: iso(from) < SINCE.pressure ? SINCE.pressure : iso(from), to: to > last ? last : to };
}
/** Past days from the ERA5 reanalysis, or the last ones (`recent`) from the ICON model. */
export function pressureUrl({ from, to }, recent = false) {
  return `https://${recent ? "api.open-meteo.com/v1/forecast" : "archive-api.open-meteo.com/v1/archive"}?latitude=${POINTS.map((p) => p[0]).join()}&longitude=${POINTS.map((p) => p[1]).join()}&start_date=${from}&end_date=${to}&hourly=pressure_msl&models=${recent ? "icon_seamless" : "era5"}&timeformat=unixtime&timezone=GMT`;
}
/** What to say when Open-Meteo refuses for too many requests: it has a limit a minute, an hour and a day. */
export function limitText(reason = "") {
  const when = /daily/i.test(reason) ? "amanhã" : /hourly/i.test(reason) ? "na próxima hora" : "daqui a um minuto";
  return `Foi atingido o limite de pedidos ao Open-Meteo. Tente de novo ${when}.`;
}
/** {first: ms, series: one list of hourly values for each point} */
export function parsePressure(json) {
  if (!Array.isArray(json) || json.length !== POINTS.length) throw new Error("Pressão com formato diferente");
  return { first: json[0].hourly.time[0] * 1000, series: json.map((p) => p.hourly.pressure_msl) };
}
/** Values of one hour, or null when any is missing. */
export function pressureAt(data, t) {
  const i = (t - data.first) / 36e5, out = data.series.map((s) => s[i] ?? null);
  return out.includes(null) ? null : out;
}
/** Isobars, their values, highs and lows, over the coasts: the content of an svg of `width`. */
export function chartHtml(values, lines, width, step = 4) {
  const [w, s, e, n] = WIDE, k = width / (e - w), x = (lon) => ((lon - w) * k).toFixed(1), y = (lat) => ((n - lat) * k).toFixed(1), box = [[s, w], [n, e]];
  const path = (list) => list.map((p) => `${x(p[1])} ${y(p[0])}`).join("L"), coast = `<path class="coast" d="${lines.filter((l) => l.some((p) => p[0] > s && p[0] < n && p[1] > w && p[1] < e)).map((l) => `M${path(l)}`).join("")}"/>`;
  if (!values) return coast;
  const grid = joined(values), fine = refine(grid, grid.values, box, 2), list = contours(fine, step, 1.5), iso = `<path class="iso" d="${list.map((l) => `M${path(l.line)}`).join("")}"/>`;
  const around = centres(grid, grid.values).filter((c) => c.lon > w + 1 && c.lon < e - 1 && c.lat > s + 1 && c.lat < n - 1);
  return `${coast}${iso}${iso}${labels(list, box, step).filter((l) => !around.some((c) => Math.abs(c.lat - l.lat) < 1.6 && Math.abs(c.lon - l.lon) < 2)).map((l) => `<text class="isoval" x="${x(l.lon)}" y="${y(l.lat)}" dy="4">${l.level}</text>`).join("")}
    ${around.map((c) => `<g class="centre"><text x="${x(c.lon)}" y="${y(c.lat)}">${c.high ? "A" : "B"}</text><text class="value" x="${x(c.lon)}" y="${y(c.lat)}" dy="17">${c.value}</text></g>`).join("")}`;
}
