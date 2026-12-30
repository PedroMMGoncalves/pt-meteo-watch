// Offline tests of the archive pages of the stations: one list for the three networks and their sheets.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const sx = await import("../site/js/stations.js");
const mt = await import("../site/js/metar.js");
const { route } = await import("../site/js/episodes.js");

const features = JSON.parse(readFileSync(new URL("../site/data/areas.json", import.meta.url), "utf8")).features;
const today = [{ id: "1200562", name: "Beja", area: "BJA", lat: 38.03, lon: -7.87, last: 1, temp: 1, rain: 1, wind: null, pressure: null }];
const old = [{ id: "ipma-562", source: "IPMA", name: "Beja", area: "BJA", lat: 38, lon: -7.9, now: "1200562", from: "1901-01", to: "2018-12", days_rain: 40000 },
  { id: "snirh-1", source: "SNIRH", name: "Évora <b>", area: "EVR", lat: 38.5, lon: -7.9, now: "", from: "1980-01-01", to: "2026-12-28", days_rain: 9000, days_temp: 0, days_wind: 20 }];

test("addresses of the stations, with the old ones", () => {
  assert.deepEqual(route("#estacoes"), { view: "stations", area: "c", net: "T" });
  assert.deepEqual(route("#estacoes&area=LRA&rede=S"), { view: "stations", area: "LRA", net: "S" });
  assert.deepEqual(route("#estacao=LPPR&em=2026-12-28"), { view: "station", id: "LPPR", at: "2026-12-28" });
  assert.deepEqual(route("#estacao=1200562&em=x"), { view: "station", id: "1200562", at: "" });
  assert.equal(route("#estacao=<b>").view, "list");
  assert.equal(route("#estado").view, "state");
  assert.equal(route("#historico").id, null); // opens the list
});

test("the list joins the networks and does not repeat a station with a long series", () => {
  const all = sx.join(today, old);
  assert.deepEqual(all.filter((s) => s.net === "I").map((s) => [s.id, s.from]), [["1200562", "1901"]]);
  assert.equal(all.filter((s) => s.net === "A").length, 21);
  const html = sx.listHtml(all, { area: "c", net: "T" }, features);
  assert.match(html, /Évora &#60;b&#62;/);
  assert.match(html, /chuva, 25 anos; vento, 20 dias/);
  assert.match(html, /Lisboa/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.match(sx.listHtml(all, { area: "m", net: "S" }, features), /Sem estações desta rede/);
});

test("missing hours and days make a lower limit in the sheet of a station", () => {
  const day = (date, rain, n_rain, temp = 10) => ({ date, rain, n_rain, temp, tmin: 5, tmax: 15, wind: 3, wind_max: 20 });
  const record = sx.recordOf([day("2026-12-27", null, 1, null), day("2026-12-28", 4, 24)], [day("2026-12-29", 2.5, 10)], []);
  const month = record.periods.find((r) => r.period === "2026-12");
  assert.deepEqual([month.rain, month.days_rain, month.temp], [6.5, 1, null]);
  assert.equal(sx.periodOf(record, ""), "2026-12");
  assert.equal(sx.periodOf(record, "2031"), "2026-12");
  const html = sx.ipmaHtml(today[0], record, "2026-12", old[0], "");
  assert.match(html, /≥ 2,5/);
  assert.match(html, /Série longa, de 1901 a 2018/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.match(sx.ipmaHtml(today[0], sx.recordOf([], [], []), "", null, "sem dados"), /ainda não tem dias/);
});

test("the days of an aerodrome never show a missing gust as zero", () => {
  const days = mt.parseDays("date,station,wind_kt,gust_kt,gust_time,reports\n2026-12-28,LPPR,10,,,40\n2026-12-29,LPPR,9,18,12:30,48\n");
  assert.equal(days[0].gust, null);
  const html = sx.aerodromeHtml("LPPR", days, "2026-12-29", [], Date.parse("2026-12-30T10:00Z"));
  assert.match(html, /<strong>33 km\/h<\/strong>/);
  assert.match(html, /<td class="n">–<\/td>/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.throws(() => mt.parseDays("<html>"));
});

test("with few days there is only the table, and with more a chart of one variable", () => {
  const day = (d) => ({ date: `2027-01-${String(d).padStart(2, "0")}`, rain: d, n_rain: 24, temp: 10, tmin: 5, tmax: 15, wind: 3, wind_max: 20 });
  const show = (n, asked) => sx.ipmaHtml(today[0], sx.recordOf(Array.from({ length: n }, (_, i) => day(i + 1)), [], []), "2027-01", null, "", { s: old[1], km: 4.2 }, asked);
  assert.match(show(2), /2 dias de dados/);
  assert.doesNotMatch(show(2), /<svg|Extremos|data-show/);
  assert.match(show(2), /Chuva, mm<\/th>.*Média, °C<\/th>/);
  assert.match(show(2), /Estação do SNIRH a 4 km/);
  assert.match(show(12, "temp"), /<svg/);
  assert.doesNotMatch(show(12, "temp"), /Chuva, mm<\/th>|undefined|NaN/);
});
