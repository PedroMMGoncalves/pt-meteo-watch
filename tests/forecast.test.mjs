// Offline tests of the forecast grids, map times and stations close to a criterion.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { gridPoints, hourIndex, LAYERS, mapTime, parseGrid, pressureTime, rainUrl, sample, steps } = await import("../site/js/forecast.js");
const { frameAt, frames, PRODUCTS } = await import("../site/js/satellite.js");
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

test("wind direction is where it blows from, and values are interpolated", () => {
  const g = parseGrid(answer("m", (lat, lon) => ({ wind_speed_10m: [20, 20], wind_direction_10m: [270, 0], wind_gusts_10m: [lon, lat] })), "m", "wind");
  assert.ok(Math.abs(sample(g, g.u[0], -17.2, 32.7) - 20) < 1e-4); // west wind moves east
  assert.ok(Math.abs(sample(g, g.v[1], -17.2, 32.7) + 20) < 1e-4); // north wind moves south
  assert.ok(Math.abs(sample(g, g.gusts[0], -17.2, 32.7) + 17.2) < 1e-4);
  assert.ok(Math.abs(sample(g, g.gusts[1], -17.2, 32.7) - 32.7) < 1e-4);
  assert.ok(Number.isNaN(sample(g, g.u[0], 5, 32.7)));
  assert.deepEqual([hourIndex(g, T + 20 * 60e3), hourIndex(g, T + 40 * 60e3), hourIndex(g, T + 3 * HOUR), hourIndex(g, T - HOUR)], [0, 1, -1, -1]);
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
  const view = { main: "n", product: "ir", dots: "off", forecast: "gusts", isobars: true, t: null };
  assert.deepEqual(fromLink(`#${toLink(view)}`, { ir: 1 }, T, LAYERS), { main: "n", product: "ir", dots: "off", forecast: "gusts", isobars: true });
  assert.deepEqual(fromLink("#previsao=constructor&isobaras=x", {}, T, LAYERS), {});
});
