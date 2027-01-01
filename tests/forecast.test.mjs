// Offline tests of the forecast grids, map times and stations close to a criterion.
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { centres, gridPoints, inPlace, hourIndex, LAYERS, mapTime, parseGrid, parseTiff, pressureTime, rainUrl, recolour, sample, steps } = await import("../site/js/forecast.js");
const { frameAt, frames, PRODUCTS } = await import("../site/js/satellite.js");
const { contours, labels, refine } = await import("../site/js/isobars.js");
const { across, chartAt, COLD, curve, moved } = await import("../site/js/fronts.js");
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
  assert.deepEqual([hourIndex(g, T + 20 * 60e3, true), hourIndex(g, T, true)], [1, 0]); // the gust of 12:00 to 13:00 has the time 13:00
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
  const view = { main: "n", product: "ir", dots: "off", forecast: "gusts", warned: false, isobars: true, fronts: true, t: null };
  assert.deepEqual(fromLink(`#${toLink(view)}`, { ir: 1 }, T, LAYERS), { main: "n", product: "ir", dots: "off", forecast: "gusts", warned: false, isobars: true, fronts: true });
  assert.ok(!toLink({ ...view, warned: true }).includes("avisos"), "warnings are shown unless the link says otherwise");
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

test("fronts: the last analysis up to now, then the closest chart", () => {
  const charts = [["2026-12-29T00:00Z", 0], ["2026-12-29T06:00Z", 0], ["2026-12-29T12:00Z", 24], ["2026-12-30T00:00Z", 24], ["2026-12-30T12:00Z", 48]].map(([valid, hours]) => ({ valid, hours }));
  const now = Date.parse("2026-12-29T13:00Z"), at = (t) => chartAt(charts, Date.parse(t), now)?.valid;
  assert.deepEqual([at("2026-12-29T05:00Z"), at("2026-12-29T13:00Z"), at("2026-12-28T22:00Z")], ["2026-12-29T00:00Z", "2026-12-29T06:00Z", "2026-12-29T00:00Z"]);
  assert.deepEqual([at("2026-12-29T14:00Z"), at("2026-12-30T07:00Z"), at("2026-12-31T01:00Z")], ["2026-12-29T12:00Z", "2026-12-30T12:00Z", undefined]);
  assert.equal(chartAt(null, 0, 0), null);
});

test("fronts move across the pressure gradient along them, and wait for the pressure", () => {
  // Pressure grows to the north: east wind behind and ahead of a front that runs south to north.
  const xs = Array.from({ length: 41 }, (_, i) => -40 + i), ys = Array.from({ length: 31 }, (_, i) => 30 + i);
  const grid = { xs, ys, values: Float32Array.from(ys.flatMap((y) => xs.map(() => 1010 - (y - 45)))) }; // 1 hPa per degree, lower to the north
  const wind = 100 / 111200 / (1.25 * 2 * 7.292e-5 * Math.sin((45 * Math.PI) / 180)) * 3.6;
  assert.ok(Math.abs(across(grid, 45, -20, [1, 0]) + wind) < 0.1); // to the right of north, which is east
  const chart = { valid: "2026-12-29T06:00Z", lines: { [COLD]: [{ line: [[42, -20], [43, -20], [44, -20], [45, -20], [46, -20]], symbols: [[44, -20, 90]] }] } };
  const at = (h, p = () => grid) => moved(chart, Date.parse(chart.valid) + h * HOUR, p);
  const [{ line, symbols: [[lat, lon, turn]] }] = at(6)[COLD];
  assert.ok(line.every((p) => p[1] > -20 && p[1] < -17)); // 6 h of west wind
  assert.ok(Math.abs(lat - 44) < 0.05 && lon > -20 && Math.abs(turn - 90) < 3);
  assert.ok(at(-6)[COLD][0].line.every((p) => p[1] < -20));
  assert.equal(at(6, () => null), null);
  // Fronts of two kinds that touch stay together.
  const pair = { ...chart, lines: { 1: chart.lines[1], 2: [{ line: [[46, -20], [46.5, -18], [46.5, -16]], symbols: [] }] } }, both = moved(pair, Date.parse(chart.valid) + 6 * HOUR, () => grid);
  assert.ok(Math.hypot(...both[1][0].line.at(-1).map((x, q) => x - both[2][0].line[0][q])) < 0.01);
  assert.equal(curve([[0, 0], [1, 1], [2, 0]], 4).length, 9);
});

test("rain maps get our colours, with a valid checksum, and other colours are refused", () => {
  const chunk = (name, bytes) => { const body = Buffer.concat([Buffer.from(name), Buffer.from(bytes)]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, sum]); };
  const png = (...colors) => { const b = Buffer.concat([Buffer.alloc(8), chunk("PLTE", colors.flat()), chunk("tRNS", [0, 255, 255]), chunk("IEND", [])]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
  const none = [255, 255, 255], colors = LAYERS.rain.colors.slice(1).map((c) => [...Buffer.from(c.slice(1), "hex")]);
  assert.deepEqual(Buffer.from(recolour(png(none, [0xc0, 0xc0, 0xc0], [0xfe, 0, 0]))), Buffer.from(png(none, colors[0], colors.at(-1))));
  assert.throws(() => recolour(png(none, [1, 2, 3], [0xfe, 0, 0])), /cor desconhecida/);
  assert.throws(() => recolour(new ArrayBuffer(8)), /formato/);
});

test("reduced grids of DWD go to the place of the values, 0.125° to the north-west", () => {
  const { xs, ys, bands } = inPlace({ xs: [-9.5, -8.5], ys: [38.5, 39.5], bands: [[1, 2, 3, 4]] });
  assert.deepEqual([xs, ys, bands], [[-9.625, -8.625], [38.625, 39.625], [[1, 2, 3, 4]]]);
});
