import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

globalThis.window = { innerWidth: 1280 };
globalThis.devicePixelRatio = 1;
const es = await import("../site/js/estimate.js");

const places = Array.from({ length: 30 }, (_, i) => ({ lat: 38 + (i % 6) * 0.4, lon: -8.5 + Math.floor(i / 6) * 0.3, height: (i * 137) % 900 }));
const field = (p) => 15 - (p.lat - 39) * 1.5 + (p.lon + 8) * 0.5 - p.height * 0.0065;
const stations = places.map((p) => ({ ...p, v: field(p) }));
const all = ["lat", "lon", "height"];

test("a field that follows latitude, longitude and altitude is recovered", () => {
  const p = { lat: 39.13, lon: -7.9, height: 1500 };
  assert.ok(Math.abs(es.estimator(stations, all)(p) - field(p)) < 1e-6);
  assert.ok(es.rmse(es.hidden(stations, all)) < 1e-6);
});

test("the estimate comes close to a station that differs from the trend", () => {
  const some = stations.map((s, i) => (i === 8 ? { ...s, v: s.v + 4 } : s)), at = es.estimator(some, all);
  const near = at(some[8]) - field(some[8]), far = at(some[29]) - field(some[29]);
  assert.ok(near > 1 && far < 0.6, `${near} ${far}`);
});

test("a station far from all others is left out, and the error is of the others", () => {
  const x = es.prepare(stations.map((s, i) => (i === 3 ? { ...s, v: 45 } : s)), "temp", "c");
  assert.equal(x.out, 1);
  assert.equal(x.stations.length, 29);
  assert.ok(x.error < 0.01);
});

test("too few stations, or a variable without a method, give no map", () => {
  assert.equal(es.prepare(stations.slice(0, 9), "temp", "c"), null);
  assert.equal(es.prepare(stations, "wind", "c"), null);
  assert.equal(es.prepare(stations, "press", "m"), null);
  assert.equal(es.prepare(stations.map((s) => ({ ...s, height: undefined })), "temp", "c"), null);
});

test("the altitude file has all regions, and only land is filled", () => {
  const file = JSON.parse(readFileSync(new URL("../site/data/elevation.json", import.meta.url)));
  const g = es.parseGrid(file.grids.c), at = (lat, lon) => g.height[Math.round((lat - g.ys[0]) / 0.02) * g.xs.length + Math.round((lon - g.xs[0]) / 0.02)];
  assert.ok(at(40.32, -7.61) > 1500); // Serra da Estrela
  assert.ok(at(38.0, -7.9) < 350); // Beja
  assert.ok(Number.isNaN(at(39, -9.5))); // sea
  assert.ok(Math.max(...es.parseGrid(file.grids.a).height.filter((v) => v === v)) > 1900); // Pico
  const v = es.fill(g, { stations, terms: all });
  assert.equal(v.filter((x) => x === x).length, g.height.filter((x) => x === x).length);
  assert.ok(Object.keys(file.stations).length >= 227);
});

test("lines are cut where there is no land", () => {
  const grid = { xs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], ys: [0, 1], height: Float32Array.from({ length: 28 }, (_, k) => (k % 14 === 6 ? NaN : 1)) };
  const out = es.onLand([{ level: 1010, line: grid.xs.map((x) => [0, x]) }], grid);
  assert.deepEqual(out.map((o) => o.line.length), [6, 7]);
});

test("each class has a second shade, and its limits stay", () => {
  const x = es.halves({ from: [0, 5, 10], colors: ["#000000", "#101010", "#202020", "#404040"] });
  assert.deepEqual(x, { from: [0, 2.5, 5, 7.5, 10], colors: ["#000000", "#101010", "#181818", "#202020", "#303030", "#404040"] });
});
