// Offline tests of the historical series.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const h = await import("../site/js/history.js");
const { route } = await import("../site/js/episodes.js");

const LIST = `id,source,code,name,area,lat,lon,altitude,status,now,from,to,days_rain,days_temp,days_wind,rain_year,years,rain_max,rain_max_day,tmax,tmax_day,tmin,tmin_day,excluded,daily
ipma-535,IPMA,535,"Lisboa, Geofísico",LSB,38.7,-9.1,77,,1200535,1856-01,2018-08,56522,59413,0,717,154,118.4,2008-02-18,42,2018-08-05,-1.5,1860-02-15,0,1
snirh-1,SNIRH,15E/01UG,Leiria <b>,LRA,39.7,-8.8,94,ativa,,1983-10-01,2026-03-10,900,0,300,,2,60,1997-11-03,,,,,12,1
`;
const MONTHS = `period,rain,days_rain,temp,tmin,tmax,days_temp,wind,days_wind
2001-01,100,31,10,5,15,31,2,31
2001-02,20,20,,,,0,,0
2001,120,51,,,,31,,31
2003,700,365,15,10,20,365,1,365
2004,600,350,,,,0,,0
`;
const rows = h.parseRows(MONTHS), [ipma, leiria] = h.parseRows(LIST);

test("addresses of the history", () => {
  assert.deepEqual(route("#historico=snirh-1&em=1997-11"), { view: "history", id: "snirh-1", at: "1997-11", area: "c" });
  assert.deepEqual(route("#historico&area=LRA"), { view: "history", id: null, at: "", area: "LRA" });
  assert.equal(route("#historico=<b>&em=1997-13").at, "");
});

test("years without values stay as gaps", () => {
  const s = h.steps(rows, "");
  assert.deepEqual(s.map((x) => [x.key, !!x.row]), [["2001", true], ["2002", false], ["2003", true], ["2004", true]]);
  assert.equal(h.steps(rows, "2001").length, 12);
  assert.equal(h.steps([{ date: "2004-02-29", rain: 1 }], "2004-02").at(-1).row.rain, 1);
});

test("rain with missing days is a lower limit, and a bar needs nine tenths of the days", () => {
  assert.equal(h.rainOf(rows[4], "2004").atLeast, true); // 2004 has 366 days
  assert.deepEqual(h.slots(h.steps(rows, ""), "rain").map((s) => s.measured?.v ?? null), [null, null, 700, 600]);
  assert.equal(h.slots(h.steps(rows, "2001"), "temp")[0].measured.hi, 15);
  assert.equal(h.slots(h.steps(rows, "2001"), "wind")[0].measured.v, 7.2);
});

test("page of a station: only its values, names made safe, days only where they exist", () => {
  const html = h.stationHtml(leiria, rows, "", ["2001", "2003", "2004"]);
  assert.match(html, /Leiria|15E\/01UG/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /≥ 120/);
  assert.match(html, /60\u00a0mm.*3 nov 1997/);
  assert.match(html, /retirou 12 valores/);
  assert.match(h.stationHtml(leiria, rows, "2001", ["2001"]), /em=2001-01/);
  assert.doesNotMatch(h.stationHtml({ ...ipma, daily: 0 }, rows, "2001", ["2001"]), /em=2001-01/);
});

test("stations of a district or of a region", () => {
  assert.deepEqual(h.inPlace([ipma, leiria], "LRA").map((s) => s.id), ["snirh-1"]);
  assert.equal(h.inPlace([ipma, leiria], "c").length, 2);
  assert.equal(h.inPlace([ipma, leiria], "a").length, 0);
});
