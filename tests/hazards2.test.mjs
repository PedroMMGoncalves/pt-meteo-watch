// Offline tests of the warnings of Spain, burnt areas, river discharge and dust.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const hz = await import("../site/js/hazards.js");
const { fromLink, HOUR } = await import("../site/js/model.js");
const file = (name) => JSON.parse(fs.readFileSync(new URL(`../site/data/${name}.json`, import.meta.url), "utf8"));

const T = Date.parse("2026-12-31T06:00:00Z");
const warning = (zone, level, start, end, type = 7) => ({ zone, type, level, start, end });
const spain = { read_at: "2026-12-31T05:30Z", until: "2027-01-01T22:59:59Z", warnings: [
  warning("ES850", "yellow", "2026-12-30T23:00:00Z", "2026-12-31T22:59:59Z", 1), warning("ES850", "orange", "2026-12-31T02:00:00Z", "2026-12-31T08:59:59Z"),
  warning("ES200", "yellow", "2026-12-31T12:00:00Z", "2026-12-31T20:59:59Z", 4)] };

test("warnings of Spain follow the time and the highest level comes first", () => {
  const f = hz.parseSpain(spain), at = (t) => [...hz.spainAt(f, t)].map(([z, l]) => [z, ...l.map((w) => w.level)]);
  assert.deepEqual(at(T), [["ES850", "orange", "yellow"]]);
  assert.deepEqual(at(T + 7 * HOUR), [["ES850", "yellow"], ["ES200", "yellow"]]);
  assert.deepEqual(at(T + 48 * HOUR), []);
});

test("an old file, or a day without publication, is not a day without warnings", () => {
  const f = hz.parseSpain(spain);
  assert.equal(hz.spainState(f, T, T), "ok");
  assert.equal(hz.spainState(f, T, T + 7 * HOUR), "old");
  assert.equal(hz.spainState(f, T, T + 25 * HOUR), "none");
  assert.equal(hz.spainState(f, f.until + 1, T), "none");
  assert.throws(() => hz.parseSpain({}));
  assert.throws(() => hz.parseSpain({ ...spain, warnings: [warning("ES850", "purple", spain.until, spain.until)] }));
});

test("every zone of Spain has a code, a name and an outline near the mainland", () => {
  const zones = file("spain").features;
  assert.equal(new Set(zones.map((f) => f.properties.code)).size, 23);
  for (const f of zones) {
    assert.ok(f.properties.name && /^ES\d{3}$/.test(f.properties.code));
    const points = f.geometry.coordinates.flat(2);
    assert.ok(points.length > 3 && points.every(([x, y]) => x > -10.5 && x < -4 && y > 35.5 && y < 44), f.properties.name);
  }
});

test("burnt areas are counted in the view", () => {
  const f = hz.parseBurnt({ read_at: "2026-12-29T14:00Z", since: "2025-12-29", min_ha: 10, fires: [
    { id: 1, date: "2026-08-01", ha: 100, rings: [[[40, -8], [40, -7.9], [40.1, -8]]] }, { id: 2, date: "2026-09-01", ha: 50, rings: [[[32.7, -17], [32.7, -16.9], [32.8, -17]]] }] });
  assert.deepEqual(hz.burntIn(f.fires, [[35, -18], [44, 2]]), { count: 1, ha: 100, last: "2026-08-01" });
  assert.equal(hz.plainDate("2026-08-01"), "01/08/2026");
  assert.throws(() => hz.parseBurnt({ fires: [{ ha: 0 }] }));
});

const points = file("rivers");
const days = Array.from({ length: 13 }, (_, i) => new Date(T + (i - 4) * 24 * HOUR).toISOString().slice(0, 10));
const river = (p, value) => ({ latitude: p.at[0] + 0.001, longitude: p.at[1] - 0.001, daily: { time: days, river_discharge: days.map((_, i) => value(i)), river_discharge_p25: days.map(() => 1), river_discharge_p75: days.map(() => 9) } });

test("rivers: the Sado is left out, and the usual values are in order", () => {
  assert.deepEqual(points.map((p) => p.river), ["Minho", "Douro", "Vouga", "Mondego", "Tejo", "Guadiana"]);
  for (const p of points) assert.ok(p.usual.length === 12 && p.usual.every(([a, b, c]) => a > 0 && a <= b && b <= c), p.river);
});

test("discharge is compared with the month, and another cell is refused", () => {
  const [low, , high] = points[4].usual[11], tejo = points.slice(4, 5);
  const read = (value) => hz.riverAt(hz.parseRivers([river(tejo[0], value)], tejo)[0], T);
  assert.equal(read(() => high * 1.2).state, "above");
  assert.equal(read(() => high * 1.05).state, "usual");
  assert.equal(read(() => low * 0.8).state, "below");
  const rising = read((i) => 100 + i);
  assert.deepEqual([rising.value, rising.top.value, rising.top.day], [104, 112, days[12]]);
  assert.equal(hz.riverAt(hz.parseRivers([river(tejo[0], () => 1)], tejo)[0], T + 40 * 24 * HOUR), null);
  assert.throws(() => hz.parseRivers([river({ at: [39.525, -8.425] }, () => 1)], tejo), /outra célula/);
  assert.equal(hz.flow(1013.4).replace(/\D/g, ""), "1010");
});

test("dust: one request of at most 100 points in each view, by the hour", () => {
  for (const r of ["n", "p", "c", "a", "m"]) assert.ok(hz.dustPoints(r).length <= 100, r);
  const at = hz.dustPoints("m"), time = ["2026-12-31T05:00", "2026-12-31T06:00", "2026-12-31T07:00"];
  const grid = hz.parseDust(at.map((_, i) => ({ hourly: { time, pm10: [i, i + 1, null], dust: [0, 0, 0] } })), at);
  assert.equal(hz.dustAt(grid, T + 0.4 * HOUR).points[3].pm10, 4);
  assert.equal(hz.dustAt(grid, T + HOUR).points[3].pm10, null);
  assert.equal(hz.dustAt(grid, T + 5 * HOUR), null);
  assert.throws(() => hz.parseDust([], at));
});

test("the colours of dust go from dark to light and are not those of the warnings", () => {
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const values = hz.DUST_SCALE.colors.map((c) => light(rgb(c)));
  assert.ok(values.every((v, i) => !i || v > values[i - 1] + 10));
  for (const c of hz.DUST_SCALE.colors.map(rgb)) assert.ok(c[2] >= c[1], "blue below green would tend to yellow, orange or red");
  assert.deepEqual([hz.dustColor(9.9), hz.dustColor(10), hz.dustColor(500)], [hz.DUST_SCALE.colors[0], hz.DUST_SCALE.colors[1], hz.DUST_SCALE.colors[6]]);
});

test("a link opens the new layers", () => {
  assert.equal(fromLink("#camada=caudal", {}, T, {}, hz.EXTRAS).extra, "caudal");
  assert.equal(fromLink("#camada=outra", {}, T, {}, hz.EXTRAS).extra, undefined);
});
