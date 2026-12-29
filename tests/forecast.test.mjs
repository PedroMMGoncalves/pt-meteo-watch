// Offline tests of the forecast grids, map times and stations close to a criterion.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { centres, gridPoints, hourIndex, LAYERS, mapTime, parseGrid, parseTiff, pressureTime, rainUrl, sample, steps } = await import("../site/js/forecast.js");
const { frameAt, frames, PRODUCTS } = await import("../site/js/satellite.js");
const { contours, labels, refine } = await import("../site/js/isobars.js");
const { analysisTime, COLD, covers, fits, forecastAt, frontAt, OCCLUDED, toChart, WARM } = await import("../site/js/fronts.js");
const { nearCriteria } = await import("../site/js/measured.js");
const { HOUR, fromLink, toLink } = await import("../site/js/model.js");

const T = Date.parse("2026-12-29T12:00:00Z");
const hourly = (o) => ({ hourly: { time: ["2026-12-29T12:00", "2026-12-29T13:00"], ...o } });
const answer = (region, make) => gridPoints(region).points.map(([lat, lon]) => hourly(make(lat, lon)));

test("every region stays within the limits of the free service", () => {
  for (const r of ["n", "p", "c", "a", "m"]) {
    const { xs, ys, points } = gridPoints(r);
    assert.ok(points.length <= 310, `${r}: ${points.length}`);
    for (const axis of [xs, ys]) assert.ok(axis.every((v, i) => !i || v > axis[i - 1]), `${r} is not increasing`);
  }
});

test("values are interpolated between points, and only inside the forecast", () => {
  const g = parseGrid(answer("m", (lat, lon) => ({ wind_gusts_10m: [lon, lat] })), "m", "gusts");
  assert.ok(Math.abs(sample(g, g.gusts[0], -17.2, 32.7) + 17.2) < 1e-4);
  assert.ok(Math.abs(sample(g, g.gusts[1], -17.2, 32.7) - 32.7) < 1e-4);
  assert.ok(Number.isNaN(sample(g, g.gusts[0], 5, 32.7)));
  assert.deepEqual([hourIndex(g, T + 20 * 60e3), hourIndex(g, T + 40 * 60e3), hourIndex(g, T + 3 * HOUR), hourIndex(g, T - HOUR)], [0, 1, -1, -1]);
});

/** Tiled GeoTIFF as sent by GeoServer: 3 x 2 cells of 1°, tiles of 2 x 2, two bands. */
function tiff({ bits = 64 } = {}) {
  const v = new DataView(new ArrayBuffer(1024)), tags = [[256, 3, [3]], [257, 3, [2]], [258, 3, [bits, bits]], [259, 3, [1]], [277, 3, [2]],
    [322, 3, [2]], [323, 3, [2]], [324, 4, [512, 576]], [34264, 12, [1, 0, 0, -10, 0, -1, 0, 40, 0, 0, 0, 0, 0, 0, 0, 1]]];
  v.setUint16(0, 0x4d4d); v.setUint16(2, 42); v.setUint32(4, 8); v.setUint16(8, tags.length);
  let free = 200;
  tags.forEach(([tag, type, list], i) => {
    const p = 10 + i * 12, size = { 3: 2, 4: 4, 12: 8 }[type], set = { 3: "setUint16", 4: "setUint32", 12: "setFloat64" }[type];
    v.setUint16(p, tag); v.setUint16(p + 2, type); v.setUint32(p + 4, list.length);
    let at = p + 8;
    if (list.length * size > 4) { v.setUint32(at, free); at = free; free += list.length * size; }
    list.forEach((x, k) => v[set](at + k * size, x));
  });
  for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) for (let c = 0; c < 2; c++) {
    v.setFloat64([512, 576][Math.floor(x / 2)] + ((y * 2 + (x % 2)) * 2 + c) * 8, x === 2 && y === 1 ? 1e9 : (c ? -1 : 1) * (y * 10 + x));
  }
  return v.buffer;
}
test("DWD values: position, order of rows, tiles and missing values", () => {
  const { bands: [u, w], xs, ys } = parseTiff(tiff());
  assert.deepEqual([xs, ys], [[-9.5, -8.5, -7.5], [38.5, 39.5]]);
  assert.deepEqual([...u], [10, 11, NaN, 0, 1, 2]); // south first
  assert.equal(w[1], -11);
  assert.throws(() => parseTiff(tiff({ bits: 32 })));
});

test("pressure centres: one high and one low, no letters on flat pressure", () => {
  const xs = Array.from({ length: 60 }, (_, i) => -60 + i), ys = Array.from({ length: 40 }, (_, i) => 25 + i);
  const bump = (lon, lat, x, y, a) => a * Math.exp(-((x - lon) ** 2 + (y - lat) ** 2) / 60);
  const field = (a) => Float32Array.from(ys.flatMap((y) => xs.map((x) => 1015 + bump(-40, 50, x, y, -a) + bump(-20, 38, x, y, a))));
  assert.deepEqual(centres({ xs, ys }, field(25)).map((c) => [c.high, Math.round(c.lon), Math.round(c.lat), c.value]), [[true, -20, 38, 1040], [false, -40, 50, 990]]);
  assert.deepEqual(centres({ xs, ys }, field(1)), []);
  assert.deepEqual(centres({ xs, ys }, field(0)), []);
});

test("fronts: colours, projection check and validity", () => {
  assert.deepEqual([[0, 0, 255], [255, 0, 0], [238, 130, 238], [133, 146, 163], [200, 200, 200], [0, 0, 0]].map((c) => frontAt(...c)), [COLD, WARM, OCCLUDED, 0, 0, 0]);
  const [x, y] = toChart(10, 90);
  assert.ok(Math.abs(x - 2791.4) < 0.1 && Math.abs(y + 617.2) < 0.1); // the pole
  assert.equal(fits(() => [133, 146, 163]), false); // no land where it should be
  assert.equal(analysisTime(Date.parse("2026-12-28T10:40:04Z")), Date.parse("2026-12-28T06:00:00Z"));
  assert.deepEqual([covers(T, T + 4 * HOUR, T + 4 * HOUR), covers(T, T + 6 * HOUR, T + 4 * HOUR), covers(T, T + 13 * HOUR, T + 13 * HOUR)], [true, false, false]);
});

test("waves have no value on land, and an incomplete answer is an error", () => {
  const g = parseGrid(answer("m", (lat, lon) => ({ wave_height: [lon < -17 ? 3 : null, null] })), "m", "waves");
  assert.equal(sample(g, g.height[0], -18.2, 32), 3);
  assert.ok(Number.isNaN(sample(g, g.height[0], -15.2, 32)));
  assert.throws(() => parseGrid([hourly({ wave_height: [1, 1] })], "m", "waves"));
});

test("a rain map ends the 3 h interval that has the cursor", () => {
  assert.deepEqual([mapTime(T), mapTime(T + 2.9 * HOUR), mapTime(T + 3 * HOUR)], [T + 3 * HOUR, T + 3 * HOUR, T + 6 * HOUR]);
  assert.equal(pressureTime(T + HOUR), T);
  assert.match(rainUrl("c", T), /Icon-eu_.*time=2026-12-29T15%3A00/);
  assert.match(rainUrl("a", T), /layers=Icon_reg025/); // ICON-EU ends east of the Azores
  const ends = steps(T + HOUR).map(mapTime);
  assert.deepEqual([ends[0], ends[1], new Set(ends).size === ends.length], [T + 3 * HOUR, T + 6 * HOUR, true]);
  for (const l of Object.values(LAYERS)) assert.equal(l.colors.length, l.from.length + 1);
});

test("overlays use the only background over which EUMETSAT draws them", () => {
  const overlays = Object.values(PRODUCTS).filter((p) => p.layers.length > 1);
  assert.equal(overlays.length, 4);
  for (const p of overlays) assert.equal(p.layers[0], "mtg_fd:ir105_hrfi");
});

test("a daily image does not follow the cursor", () => {
  assert.equal(frameAt("sentinel", T, T - 24 * HOUR), T - 24 * HOUR);
  assert.deepEqual(frames("sentinel", T, T - 24 * HOUR), [T - 24 * HOUR]);
});

test("stations close to a criterion: without a warning first, sensor errors left out", () => {
  const rows = (field, values) => values.map((v, i) => ({ t: T - (values.length - 1 - i) * HOUR, temp: null, wind: null, rain: null, [field]: v }));
  const stations = new Map([["PTO", [{ id: "1", name: "A" }, { id: "2", name: "B" }, { id: "3", name: "C" }, { id: "4", name: "D" }]],
    ["BRG", [{ id: "5", name: "E" }]], ["ACE", [{ id: "6", name: "F" }]]]);
  const series = new Map([["1", rows("rain", [0, 0, 0, 0, 0, 12])], ["2", rows("rain", [0, 0, 0, 0, 0, 8])], ["3", rows("rain", [0, 0, 0, 0, 0, 3])],
    ["4", rows("temp", [-60, 5, 5])], ["5", rows("rain", [6, 6, 6, 6, 6, 6])], ["6", rows("wind", [70, 20, 20, 20, 20])]]);
  const warnings = [{ area: "PTO", type: "Precipitação", level: "yellow", start: T - HOUR, end: T + HOUR }];
  const list = nearCriteria(stations, series, warnings, T);
  assert.deepEqual(list.map((x) => [x.station, x.hours, x.value, x.level, x.warned]),
    [["E", 6, 36, "yellow", false], ["A", 1, 12, "yellow", true], ["B", 1, 8, null, true]]);
});

test("a shared link keeps the forecast", () => {
  const view = { main: "n", product: "ir", dots: "off", forecast: "gusts", isobars: true, fronts: true, t: null };
  assert.deepEqual(fromLink(`#${toLink(view)}`, { ir: 1 }, T, LAYERS), { main: "n", product: "ir", dots: "off", forecast: "gusts", isobars: true, fronts: true });
  assert.deepEqual(fromLink("#previsao=constructor&isobaras=x", {}, T, LAYERS), {});
});

test("isobars: a round low gives closed circles, and the finer grid keeps the values", () => {
  const xs = Array.from({ length: 41 }, (_, i) => i - 20), ys = xs, W = xs.length;
  const values = Float32Array.from({ length: W * W }, (_, k) => 990 + Math.hypot(xs[k % W], ys[Math.floor(k / W)]));
  const fine = refine({ xs, ys }, values, [[-15, -15], [15, 15]], 4);
  const at = (x, y) => fine.values[fine.ys.indexOf(y) * fine.xs.length + fine.xs.indexOf(x)];
  assert.ok(Math.abs(at(3, 4) - 995) < 1e-3 && Math.abs(at(3.5, 0) - 993.5) < 0.05);
  const [ring] = contours(fine, 5).filter((c) => c.level === 1000);
  assert.deepEqual(ring.line[0], ring.line.at(-1));
  assert.ok(ring.line.every(([lat, lon]) => Math.abs(Math.hypot(lat, lon) - 10) < 0.05));
  assert.ok(labels(contours(fine, 5), [[-15, -15], [15, 15]], 5).some((l) => l.level === 1000));
});

test("forecast fronts: the closest chart, and none when all are far", () => {
  const charts = [{ valid: "2026-12-30T00:00Z" }, { valid: "2026-12-30T12:00Z" }], at = (t) => forecastAt(charts, Date.parse(t))?.valid;
  assert.deepEqual([at("2026-12-29T18:00Z"), at("2026-12-30T07:00Z"), at("2026-12-31T01:00Z")], ["2026-12-30T00:00Z", "2026-12-30T12:00Z", undefined]);
  assert.equal(forecastAt(null, 0), null);
});
