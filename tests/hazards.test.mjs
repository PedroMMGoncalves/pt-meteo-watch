// Offline tests of the municipal forecast, fire risk, earthquakes and flood zones.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const ex = await import("../site/js/extra.js");
const tw = await import("../site/js/town.js");
const { AREAS, areaAt, nextStart, fromLink, HOUR, toLink } = await import("../site/js/model.js");

const T = Date.parse("2026-12-29T12:00:00Z");
const times = Array.from({ length: 82 }, (_, i) => T + (i - 3) * HOUR);
const iso = times.map((t) => new Date(t).toISOString().slice(0, 16));
const weather = { hourly: { time: iso, precipitation: times.map((_, i) => (i === 3 ? 9 : i === 10 ? 4 : 0)), wind_gusts_10m: times.map((_, i) => (i === 20 ? 88 : 30)) } };
const tide = (t) => Math.cos((2 * Math.PI * (t - T - 5.3 * HOUR)) / (12.42 * HOUR)) - 0.4;
const sea = { hourly: { time: iso, wave_height_meteofrance_wave: times.map((_, i) => (i === 21 ? 6.2 : 3)), sea_level_height_msl_meteofrance_currents: times.map(tide) } };
const towns = JSON.parse(fs.readFileSync(new URL("../site/data/towns.json", import.meta.url), "utf8"));
const shapes = JSON.parse(fs.readFileSync(new URL("../site/data/municipalities.json", import.meta.url), "utf8")).features;
const areaName = (a) => AREAS[a];

test("all 308 municipalities have a point and known warning areas", () => {
  assert.equal(towns.length, 308);
  assert.equal(new Set(towns.map((t) => t.code)).size, 308);
  for (const t of towns) assert.ok(t.areas.length && t.areas.every((a) => a in AREAS) && t.at.every(Number.isFinite), t.name);
  assert.ok(towns.filter((t) => t.code > "31").every((t) => t.sea));
  assert.deepEqual(towns.filter((t) => ["1105", "0502"].includes(t.code)).map((t) => [t.name, Boolean(t.sea)]), [["Castelo Branco", false], ["Cascais", true]]);
  assert.equal(shapes.length, 278);
});

test("the forecast point is inside the outline of its municipality", () => {
  const wrong = towns.filter((t) => t.code < "31" && areaAt([t.at[1], t.at[0]], shapes) !== t.code).map((t) => t.name);
  assert.ok(wrong.length <= 3, wrong.join()); // seats next to a border can cross the simplified line
});

test("rain before the current hour does not count for the peak", () => {
  const d = tw.parseTown(weather, null), w = tw.windowOf(d.times, T + 20 * 60e3);
  assert.equal(w.from, T);
  assert.deepEqual(tw.peak(d.rain, d.times, w.hours.slice(1)), { v: 4, t: times[10] });
  assert.equal(tw.peak([null, null], [1, 2], [0, 1]), null);
  assert.equal(tw.periods(d, T)[2].rain, 4);
});

test("tide times are close to the true ones, although the data are hourly", () => {
  const found = tw.tides(times, times.map(tide)), high = found.filter((k) => k.high);
  const first = high.find((k) => k.t > T);
  assert.ok(Math.abs(first.t - (T + 5.3 * HOUR)) < 3 * 60e3);
  assert.ok(found.every((k, i) => !i || k.high !== found[i - 1].high));
});

test("missing sea data leaves the weather, and missing weather is an error", () => {
  assert.equal(tw.parseTown(weather, null).waves, null);
  assert.equal(tw.parseTown(weather, { hourly: { ...sea.hourly, wave_height_meteofrance_wave: times.map(() => null) } }).waves, null);
  assert.throws(() => tw.parseTown({ hourly: { time: iso } }, sea));
});

test("the municipal view separates no warnings from unknown warnings", () => {
  const town = towns.find((t) => t.name === "Cascais"), d = tw.parseTown(weather, sea);
  assert.match(tw.townHtml(town, d, [], areaName, T, "weather"), /^<svg/);
  const unknown = tw.townHtml(town, d, null, areaName, T, "weather");
  assert.match(unknown, /Avisos indisponíveis/);
  assert.doesNotMatch(unknown, /Sem avisos/);
  const html = tw.townHtml(town, d, [{ area: "LSB", type: "Vento", level: "orange", start: T - HOUR, end: T + 9 * HOUR }], areaName, T, "weather");
  assert.match(html, /máximo 88 km\/h/);
  const atSea = tw.townHtml(town, d, [], areaName, T, "sea");
  assert.match(atSea, /máximo 6,2 m/);
  assert.doesNotMatch(atSea, /Rajadas|NaN|undefined/);
  assert.match(tw.townHtml({ ...town, sea: undefined }, d, [], areaName, T, "sea"), /não tem costa/);
  assert.match(html, /Vento, laranja/);
  assert.doesNotMatch(html, /NaN|undefined/);
});

test("fire risk is read by day, and an unknown class is an error", () => {
  const day = (rcm) => ({ dataPrev: "2026-12-30", dataRun: "2026-12-29", local: { "0101": { data: { rcm } } } });
  const days = [ex.parseFire(day(4))];
  assert.equal(ex.fireAt(days, T + 24 * HOUR).values.get("0101"), 4);
  assert.equal(ex.fireAt(days, T), null);
  assert.throws(() => ex.parseFire(day(0)));
  assert.throws(() => ex.parseFire({}));
});

test("earthquakes: unknown magnitudes are kept, old ones only when felt", () => {
  const q = (days, magnitud, sensed) => ({ time: new Date(T - days * 24 * HOUR).toISOString().slice(0, 19), lat: "38.1", lon: "-27.0", magnitud, sensed, depth: 6, degree: null, local: null, obsRegion: "SE Terceira" });
  const list = ex.parseQuakes({ data: [q(1, "-99.0", null), q(20, "3.2", true), q(20, "2.0", false), q(2, "1.6", null)] });
  assert.deepEqual(ex.recentQuakes(list, T).map((x) => x.mag), [null, 1.6, 3.2]);
  assert.throws(() => ex.parseQuakes({}));
});

test("earthquakes: size grows with magnitude, colour fades with age, and the filter keeps felt ones", () => {
  assert.ok([1, 2, 3, 4, 5, 6].every((v) => ex.quakeRadius(v + 1) / ex.quakeRadius(v) > 1.45));
  assert.equal(ex.quakeRadius(null), ex.quakeRadius(0));
  const q = (hours, mag, felt) => ({ t: T - hours * HOUR, mag, felt });
  assert.equal(new Set([1, 30, 100, 400].map((h) => ex.quakeColor(q(h), T))).size, 4);
  assert.deepEqual(ex.recentQuakes([q(5, 1.4), q(5, 3.1), q(5, null), q(300, 2, true)], T, 3).map((x) => x.mag), [2, 3.1]);
});

test("neighbours and plate boundaries cover the maps, without Portugal", () => {
  const lines = JSON.parse(fs.readFileSync(new URL("../site/data/lines.json", import.meta.url), "utf8"));
  const near = (list, lat, lon, d) => list.flat().some(([a, b]) => Math.hypot(a - lat, b - lon) < d);
  assert.ok(near(lines.coast, 43.4, -8.4, 0.3), "Galicia");
  assert.ok(near(lines.coast, 36.1, -5.4, 0.3), "Gibraltar");
  assert.ok(!near(lines.coast, 39.36, -9.4, 0.1), "Peniche comes from CAOP");
  assert.ok(near(lines.plates.flatMap((p) => p.lines), 39.4, -29.8, 1), "Azores triple junction");
});

test("flood zones ask only for the 100-year flood", () => {
  const q = new URL(ex.floodUrl(ex.FLOODS[0], [1.4, 2, 3, 4], [800.4, 600])).searchParams;
  assert.equal(q.get("layerDefs"), `{"1":"pretorno='T0100'"}`);
  assert.deepEqual([q.get("bbox"), q.get("size")], ["1,2,3,4", "800,600"]);
});

test("a link keeps the municipality and the extra layer", () => {
  const link = toLink({ main: "c", product: "ir", dots: "off", extra: "sismos", town: "1105", t: null });
  const back = fromLink(link, { ir: 1 }, T, {}, ex.EXTRAS);
  assert.deepEqual([back.extra, back.town], ["sismos", "1105"]);
  assert.deepEqual(fromLink("camada=x&concelho=<b>", {}, T, {}, ex.EXTRAS), {});
});

test("the next warning is the first that starts after the chosen time", () => {
  const list = [{ start: T + 5 * HOUR }, { start: T + 2 * HOUR }, { start: T - HOUR }];
  assert.equal(nextStart(list, T), T + 2 * HOUR);
  assert.equal(nextStart(list, T + 2 * HOUR), T + 5 * HOUR);
  assert.equal(nextStart(list, T + 9 * HOUR), null);
});

test("the readout of a municipality names the hour that the rain covers", async () => {
  const { readout } = await import("../site/js/town.js"), t = Date.parse("2026-12-29T10:00:00Z");
  assert.equal(readout({ times: [t, t + 36e5], rain: [0, 5], gusts: [20, 30], waves: null }, t + 36e5).replace(/\u00a0/g, " "), "ter 10:00 às 11:00: chuva 5 mm, rajadas 30 km/h");
});

test("the period of the highest waves is said, and missing without it", () => {
  const T0 = Date.parse("2026-12-30T00:00Z"), times = Array.from({ length: 80 }, (_, i) => T0 + i * 36e5);
  const data = { times, rain: times.map(() => 0), gusts: times.map(() => 10), waves: times.map((_, i) => (i === 30 ? 5 : 2)), level: null, period: times.map((_, i) => (i === 30 ? 15.8 : 9)) };
  const town = { areas: ["LRA"], sea: [39.8, -9.1] }, html = tw.townHtml(town, data, [], (a) => a, T0, "sea");
  assert.ok(html.includes("Período nas ondas mais altas: 16 s") && html.includes("Período, s") && html.includes("ECMWF"));
  assert.match(tw.readout(data, times[30], "sea"), /ondas 5 m, período 16 s/);
  const without = tw.townHtml(town, { ...data, period: null }, [], (a) => a, T0, "sea");
  assert.ok(!/Período|ECMWF/.test(without));
});
