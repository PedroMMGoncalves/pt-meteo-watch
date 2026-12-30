// Offline tests of the page of one day, of the pictures of past days and of the comparison of stations.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const dy = await import("../site/js/day.js"), pc = await import("../site/js/pictures.js"), cp = await import("../site/js/compare.js"), es = await import("../site/js/hourly.js");
const { route } = await import("../site/js/episodes.js"), { centres } = await import("../site/js/forecast.js");
const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

test("addresses of a day and of a comparison", () => {
  assert.deepEqual(route("#dia=2019-12-20&ver=wind_max&em=snirh-1"), { view: "day", at: "2019-12-20", measure: "wind_max", station: "snirh-1" });
  assert.deepEqual(route("#dia=2019-02-30&ver=x&em=<b>"), { view: "day", at: "", measure: "rain", station: "" });
  assert.deepEqual(route(dy.link("2019-12-20", "tmin", "1200501")), { view: "day", at: "2019-12-20", measure: "tmin", station: "1200501" });
  const list = [{ id: "snirh-1", year: "2017" }, { id: "ipma-535", year: "1901" }], to = route(cp.link(list, "temp"));
  assert.deepEqual([to.view, cp.parseList(to.list), to.measure], ["side", list, "temp"]);
  assert.equal(cp.parseList("x:1,snirh-1:2001,snirh-1:2002,snirh-1:2003,snirh-1:2004,../a:2000").length, 3);
});
test("days around one, and those of a storm", () => {
  assert.deepEqual(dy.around("2026-01-01", "2026-12-29"), ["2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03"]);
  assert.equal(dy.around("2026-12-29", "2026-12-29").at(-1), "2026-12-29");
  assert.deepEqual(dy.stormDays({ from: "2019-12-21", to: "2019-12-22" }, "wind_max"), ["2019-12-21", "2019-12-22"]);
  assert.deepEqual(dy.stormDays({ from: "2019-12-21", to: "2019-12-22" }, "rain"), ["2019-12-22", "2019-12-23"]); // read at 09:00
  assert.equal(dy.longDay("2019-12-20"), "Sexta-feira, 20 de dezembro de 2019");
});
test("values of a day across two years, with the doubtful last", () => {
  const year = (y, a, b) => dy.parseYear(`id,variable,values\ns1,rain,${a}\ns2,rain,${b}\n`, y), blank = Array(364).fill("-").join(" ");
  const rows = dy.snirhRows([...year(2018, `${blank} 5`, `${blank} 90?`), ...year(2019, "7 1", "- 2")], "rain", ["2018-12-31", "2019-01-01"]);
  assert.deepEqual(rows.map((r) => r.values), [[5, 7], [90, null]]);
  assert.deepEqual(dy.ranked(rows, "rain", 0).map((r) => [r.id, r.v, r.q]), [["s1", 5, false], ["s2", 90, true]]);
  assert.deepEqual(dy.ranked(rows, "rain", "t").map((r) => [r.id, r.v]), [["s1", 12]]); // no sum with a day missing
});
test("place of a value in the history of the station", () => {
  const rows = Array.from({ length: 800 }, (_, i) => ({ date: new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10), rain: i % 100, tmin: 5 - (i % 10), doubt: "" }));
  rows[10] = { ...rows[10], rain: 900, doubt: "rain" };
  const p = dy.placeOf(rows, "rain", 98, []);
  assert.deepEqual([p.rank, p.days, p.record[0], p.years.length], [9, 799, 99, 2]); // 2002 has less than 300 days
  assert.equal(dy.placeOf(rows, "rain", 99, []).rank, 1);
  assert.equal(dy.placeOf(rows, "tmin", -4, []).rank, 1);
  assert.equal(dy.placeOf(rows, "rain", 99, [p.record[1]]).record[1] === p.record[1], false);
  assert.match(dy.placeHtml(p, "rain", 98), /insuficiente/);
  assert.doesNotMatch(dy.placeHtml({ years: Array.from({ length: 6 }, (_, i) => [-i, `200${i}-01-01`]) }, "tmin", -3), /NaN|undefined/);
});
test("colours of the satellite rain", () => {
  const data = new Uint8ClampedArray([0, 118, 78, 255, 88, 0, 0, 255, 1, 2, 3, 255, 0, 118, 78, 0]);
  assert.equal(pc.recolour(data), 2);
  assert.deepEqual([...data.slice(0, 3)], [0x9f, 0xb4, 0xc4]); // 0.1 mm/h
  assert.deepEqual([...data.slice(4, 7)], [0xe0, 0x5a, 0xe0]); // more than 30 mm/h
  assert.deepEqual([data[11], data[15]], [0, 0]); // unknown colour and transparent
  assert.ok(pc.isBlank(new Uint8ClampedArray(4000)) && !pc.isBlank(new Uint8ClampedArray(4000).fill(200)));
});
test("addresses of the pictures", () => {
  assert.match(pc.dayUrl("2019-12-19", [-36, 30, 12, 58], 960), /BBOX=-36,30,12,58&WIDTH=960&HEIGHT=560.*TIME=2019-12-19$/);
  assert.match(pc.rainUrl("2019-12-19", 6, [-10, 36, -6, 42], 400), /TIME=2019-12-19T06:00:00Z$/);
  assert.match(pc.infraredUrl("2026-01-28", 6, pc.WIDE, 960), /&bbox=-36,30,12,58&width=960&height=560&time=2026-01-28T06:00:00Z$/);
});
test("pressure: blocks of 14 days, isobars and the low", () => {
  const b = pc.blockOf("2019-12-19", "2026-12-24");
  assert.ok(b.from <= "2019-12-19" && b.to >= "2019-12-19" && Date.parse(b.to) - Date.parse(b.from) === 13 * 864e5);
  assert.equal(pc.blockOf("2026-12-24", "2026-12-24").to, "2026-12-24");
  assert.equal(pc.blockOf("1940-01-03", "2026-12-24").from >= pc.SINCE.pressure, true);
  const first = 1e9, points = [pc.GRID, pc.NEAR].flatMap((g) => g.ys.flatMap((y) => g.xs.map((x) => 970 + 1.5 * Math.hypot(y - 41, x + 9))));
  const data = pc.parsePressure(points.map((v) => ({ hourly: { time: [first, first + 3600], pressure_msl: [v, null] } })));
  assert.equal(pc.pressureAt(data, first * 1000 + 36e5), null);
  const values = pc.pressureAt(data, first * 1000), html = pc.chartHtml(values, [[[40, -9], [41, -9]]], 960);
  const grid = pc.joined(values), low = centres(grid, grid.values).filter((c) => !c.high);
  assert.equal(low.length, 1);
  assert.ok(Math.abs(low[0].lat - 41) < 0.6 && Math.abs(low[0].lon + 9) < 0.6 && low[0].value <= 972); // between the points of the wide grid
  assert.match(html, />B<\/text>/);
  assert.doesNotMatch(html, /NaN|undefined/);
  assert.throws(() => pc.parsePressure({ error: true }));
});
test("months, usual values and totals of a comparison", () => {
  const rows = [];
  for (let y = 1981; y <= 2010; y++) for (let m = 1; m <= 12; m++) { const days = new Date(Date.UTC(y, m, 0)).getUTCDate(); rows.push({ period: `${y}-${String(m).padStart(2, "0")}`, rain: y === 1990 ? 300 : 10, days_rain: y === 1991 ? days - 1 : days, temp: y < 1995 ? 10 : null, days_temp: days - 5, doubt: "" }); }
  assert.deepEqual([cp.yearOf(rows, "1991", "rain")[0], cp.yearOf(rows, "1981", "temp")[0]], [null, 10]); // rain needs every day
  assert.equal(cp.usualOf(rows, "rain").years, 29);
  assert.equal(cp.usualName(cp.usualOf(rows, "rain")), "normal 1981-2010");
  assert.match(cp.usualName(cp.usualOf(rows, "temp")), /média de 14 anos/);
  assert.equal(cp.usualOf(rows.slice(0, 60), "rain"), null);
  assert.equal(cp.total(cp.yearOf(rows, "1981", "rain"), "rain"), 120);
  assert.equal(cp.total(cp.yearOf(rows, "1991", "rain"), "rain"), null);
  assert.equal(cp.yearsOf(rows, "temp")[0], "1994");
  const series = [{ id: "a", name: "A <b>", year: "2005", values: cp.yearOf(rows, "2005", "rain"), usual: cp.usualOf(rows, "rain") }, { id: "b", name: "B", year: "1991", values: cp.yearOf(rows, "1991", "rain"), usual: null }];
  for (const m of ["rain", "tmax"]) assert.doesNotMatch(cp.chartHtml(series, m, true) + cp.tableHtml(series, m, true), /NaN|undefined|<b>/);
  assert.match(cp.notesHtml(series, "rain", new Map([["a", { state: "less", change: -30 }]])), /cerca de 30 %/);
  assert.doesNotMatch(cp.notesHtml([{ ...series[0], year: "1995" }], "rain", new Map([["a", { state: "less", change: -30 }]])), /30 %/);
});
test("the map keeps every station inside", () => {
  const features = json("site/data/areas.json").features, at = new Map([["x", { name: "X", lat: 40, lon: -8 }]]);
  const html = dy.mapHtml([{ id: "x", v: 12, q: false }], at, "rain", "c", features, "x", false);
  assert.match(html, /1 estações|estações/);
  assert.doesNotMatch(html, /NaN|undefined/);
  const [x, y] = dy.project("c", -9.6, 42.2);
  assert.deepEqual([x, y], [0, 0]);
});

test("the message about too many requests says when to try again", () => {
  assert.match(pc.limitText('{"reason":"Hourly API request limit exceeded. Please try again in the next hour."}'), /na próxima hora/);
  assert.match(pc.limitText('{"reason":"Daily API request limit exceeded. Please try again tomorrow."}'), /amanhã/);
  assert.match(pc.limitText('{"reason":"Minutely API request limit exceeded. Please try again in one minute."}'), /um minuto/);
});

test("hourly estimates: same hours as the measured value, source by date and drawing", () => {
  const t0 = Date.parse("2026-01-26") / 1000, time = Array.from({ length: 96 }, (_, i) => t0 + i * 3600);
  const rain = time.map((_, i) => (i >= 34 && i <= 57 ? 1 : 0)); // from 27/1 10:00 to 28/1 09:00
  const hours = es.parseEstimate({ hourly: { time, precipitation: rain, temperature_2m: time.map((_, i) => i % 24), wind_speed_10m: time.map(() => 20), wind_gusts_10m: time.map((_, i) => (i === 50 ? 99 : 30)) } });
  assert.equal(es.sameAs(hours, "rain", "S", "2026-01-28"), 24);
  assert.equal(es.sameAs(hours, "rain", "I", "2026-01-28"), 10);
  assert.deepEqual([es.sameAs(hours, "tmax", "S", "2026-01-28"), es.sameAs(hours, "tmin", "S", "2026-01-28"), es.sameAs(hours, "wind_max", "S", "2026-01-28")], [23, 0, 20]);
  assert.equal(es.sameAs(hours, "rain", "S", "2026-01-26"), null); // part of its hours are before the list
  const days = ["2026-01-27", "2026-01-28"], shown = es.drawn(hours, days), html = es.hoursHtml(shown, days);
  assert.equal(shown.length, 48);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  assert.match(html, /99 km\/h/);
  assert.deepEqual([es.hourAt(0, 48), es.hourAt(1, 48), es.hourAt(es.xOf(20, 48) / 700, 48)], [0, 47, 20]);
  assert.match(es.readout(hours[50], hours[49].t), /28\/1, 02:00 UTC.*previsto.*99/);
  const place = { lat: 40, lon: -8 };
  assert.match(es.estimateUrl(place, days, "2026-12-30"), /archive-api.*start_date=2026-01-26&end_date=2026-01-28.*era5_seamless/);
  assert.match(es.estimateUrl(place, ["2026-12-26", "2026-12-30"], "2026-12-30"), /\/\/api\..*icon_seamless/);
  assert.match(pc.pressureUrl({ from: "2026-12-25", to: "2026-12-30" }, true), /\/\/api\..*icon_seamless/);
  assert.throws(() => es.parseEstimate({ error: true }));
});
