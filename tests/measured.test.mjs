// Offline tests of the comparison with IPMA's criteria. Run: node --test tests/measured.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { comparable, measure, reached } from "../site/js/measured.js";
import { AREAS, HOUR } from "../site/js/model.js";

const T = Date.parse("2026-12-28T00:00:00Z");
const key = (h) => new Date(T + h * HOUR).toISOString().slice(0, 16);
/** Observations of station 1 from hour 0; null is an hour without a report. */
const obs = (field, values) => Object.fromEntries(values.map((v, h) => [key(h), { 1: v === null ? null : { [field]: v } }]));
const S = [{ id: "1", name: "Porto" }];
const warn = (type, from = 0, to = 48) => ({ type, start: T + from * HOUR, end: T + to * HOUR });
const run = (type, area, field, values, w = warn(type)) => measure(w, area, S, obs(field, values), T + 23 * HOUR);

test("criteria limits follow IPMA's classes", () => {
  assert.deepEqual([9.9, 10, 20, 20.5, 40, 40.1].map((v) => reached(v, [10, 20, 40])), [null, "yellow", "yellow", "orange", "orange", "red"]);
  assert.deepEqual([2, 1, -1, -2, -3, -3.1].map((v) => reached(v, [1, -1, -3], true)), [null, "yellow", "yellow", "orange", "orange", "red"]);
});

test("rain: highest hour and highest complete 6 h total", () => {
  const [h1, h6] = run("Precipitação", "PTO", "precAcumulada", [0, 5, 12, 8, 6, 4, 7, 0, 0]);
  assert.deepEqual([h1.best.value, h1.best.t, h1.level], [12, T + 2 * HOUR, "yellow"]);
  assert.deepEqual([h6.best.value, h6.level], [42, "orange"]);
});

test("a missing hour never gives a 6 h total", () => {
  const [h1, h6] = run("Precipitação", "PTO", "precAcumulada", [5, 5, 5, null, 5, 5, 5, -99, 5]);
  assert.equal(h1.best.value, 5);
  assert.equal(h6.best, null);
  assert.equal(h6.level, null);
});

test("only hours inside the warning count", () => {
  const w = warn("Precipitação", 2, 4);
  assert.equal(run("Precipitação", "PTO", "precAcumulada", [50, 50, 60, 2, 3, 50], w)[0].best.value, 3); // hour 2 is the rain before the start
});

test("wind is compared in the Azores only, cold uses the lowest value", () => {
  assert.equal(run("Vento", "ACE", "intensidadeVentoKM", [30, 76])[0].level, "orange");
  const mainland = run("Vento", "PTO", "intensidadeVentoKM", [30, 95])[0];
  assert.deepEqual([mainland.best.value, mainland.limits, mainland.level], [95, null, null]);
  const cold = run("Tempo Frio", "BGC", "temperatura", [2, -8, 0])[0];
  assert.deepEqual([cold.best.value, cold.level], [-8, "orange"]);
});

test("every area has temperature criteria in the right order", () => {
  for (const area of Object.keys(AREAS)) {
    const [heat] = run("Tempo Quente", area, "temperatura", [20]), [cold] = run("Tempo Frio", area, "temperatura", [20]);
    assert.ok(heat.limits[0] < heat.limits[1] && heat.limits[1] < heat.limits[2], area);
    assert.ok(cold.limits[0] > cold.limits[1] && cold.limits[1] > cold.limits[2], area);
  }
  assert.deepEqual(["Neve", "Agitação Marítima", "Trovoada", "Nevoeiro"].map(comparable), [false, false, false, false]);
});
