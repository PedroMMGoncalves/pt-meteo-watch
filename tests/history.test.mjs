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
  assert.deepEqual(route("#historico=snirh-1&em=1997-11"), { view: "history", id: "snirh-1", at: "1997-11", area: "c", full: false });
  assert.deepEqual(route("#historico&area=LRA"), { view: "history", id: null, at: "", area: "LRA", full: false });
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

test("estimated months are marked, never replace measured ones, and complete the year", () => {
  const own = h.parseRows("period,rain,days_rain,temp\n" + Array.from({ length: 11 }, (_, i) => `2001-${String(i + 1).padStart(2, "0")},10,${new Date(Date.UTC(2001, i + 1, 0)).getUTCDate()},`).join("\n") + "\n2001,110,334,");
  const filled = h.parseRows("period,rain,rain_estimated,temp,temp_estimated\n" + Array.from({ length: 12 }, (_, i) => `2001-${String(i + 1).padStart(2, "0")},${i === 11 ? "50,1" : "99,0"},,`).join("\n"));
  const all = h.complete(own, filled), by = new Map(all.map((r) => [r.period, r]));
  assert.equal(by.get("2001-01").rain, 10);
  assert.equal(by.get("2001-12").rain, 50);
  assert.equal(by.get("2001").rain, 160);
  assert.equal(h.slots(h.steps(all, "2001"), "rain")[11].measured.estimated, true);
  const method = [{ variable: "rain", method: "ratio", rmse: 20 }];
  assert.match(h.stationHtml(leiria, all, "2001", ["2001"], { full: true, method }), /≈ 50.*/);
  assert.doesNotMatch(h.stationHtml(leiria, own, "2001", ["2001"], { method }), /≈/);
});

test("drought index and yearly counts", () => {
  const rows = h.parseRows("period,spi1,spi3,spi6,spi12,estimated_12\n" + Array.from({ length: 130 }, (_, i) => `${1990 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")},,,,${i === 50 ? -2.5 : 0.5},0`).join("\n"));
  assert.match(h.droughtHtml(rows), /−2,5, foi em março de 1994.*Só com chuva medida/);
  assert.equal(h.droughtHtml(rows.slice(0, 100)), "");
  assert.match(h.countsHtml(h.parseRows("year,days_rain,rain_10,rain_20,rain_50,dry_run,days_temp,frost,tropical,hot\n2010,365,20,5,1,60,0,,,")), /50 mm ou mais/);
});

test("what is known about a gauge: lost rain, shifted dates and rare days", () => {
  const loss = { state: "less", change: -28, from: "2002", to: "2018", years: 14, references: 3 };
  assert.match(h.lossHtml(loss), /cerca de 28 % a menos.*3 séries longas.*14 anos entre 2002 e 2018/);
  assert.match(h.lossHtml({ ...loss, state: "steady", change: 3, references: 1 }), /Sem perda.*uma série longa/);
  assert.match(h.lossHtml({ ...loss, state: "unsure", change: -12 }), /pode registar menos.*12 %/);
  assert.match(h.lossHtml(undefined), /Sem anos suficientes/);
  assert.match(h.lossHtml(null), /Não foi possível verificar/);
  const half = (from, to, days) => ({ from, to, days });
  assert.deepEqual(h.joinShifts([half("1934-01-01", "1934-06-30", 1), half("1933-07-01", "1933-12-31", 1), half("1934-07-01", "1934-12-31", -1)]),
    [half("1933-07-01", "1934-06-30", 1), half("1934-07-01", "1934-12-31", -1)]);
  assert.match(h.shiftHtml([half("1933-07-01", "1933-12-31", 1)]), /julho de 1933 a dezembro de 1933: um dia depois/);
  const [rare] = h.parseRows("id,years,from,to,p10,p10_low,p10_high,p50,p50_low,p50_high\nx,91,1916,2026,82,74,89,107,95,119\n");
  assert.match(h.rareHtml(rare), /probabilidade de 1 em 50 de ocorrer um dia com 107 mm ou mais/);
  assert.doesNotMatch(h.rareHtml(rare), /passou a medir menos/);
  assert.match(h.rareHtml({ ...rare, d2_p10: 99, d2_p10_low: 90, d2_p10_high: 108, d2_p50: 125, d2_p50_low: 110, d2_p50_high: 140, d3_p10: null }), /2 dias seguidos<\/td><td class="n">99<small>90 a 108/);
  assert.equal(h.shiftHtml([]) + h.rareHtml(undefined), "");
});

test("stations of a district or of a region", () => {
  assert.deepEqual(h.inPlace([ipma, leiria], "LRA").map((s) => s.id), ["snirh-1"]);
  assert.equal(h.inPlace([ipma, leiria], "c").length, 2);
  assert.equal(h.inPlace([ipma, leiria], "a").length, 0);
});

test("doubtful rain has a mark in the table and its value stays", () => {
  const rows = h.parseRows("date,rain,temp,doubt\n2019-12-20,297.5,,rain\n2019-12-21,3,,\n");
  const html = h.periodHtml({ id: "snirh-1", daily: 1 }, rows, "2019-12", ["2019"], []);
  assert.match(html, /297,5 \?/);
  assert.match(html, />3,0</);
  assert.match(html, /valor duvidoso/);
});

test("each doubtful variable of a day has its own mark", () => {
  assert.equal(h.doubtOf({ doubt: "tmax wind_max" }, "tmax"), true);
  assert.equal(h.doubtOf({ doubt: "tmax wind_max" }, "rain"), false);
  assert.equal(h.doubtOf({ doubt: "5" }, "rain"), true);
  assert.equal(h.doubtOf({ doubt: "5" }, "tmax"), false);
  assert.equal(h.doubtOf({ doubt: "" }, "rain"), false);
  assert.equal(h.doubtOf(undefined, "rain"), false);
});

test("the loss of rain of SNIRH since 2001 is said where the series has those years", () => {
  const rows = Array.from({ length: 240 }, (_, i) => ({ period: `${1990 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, spi12: i === 200 ? -3 : 0.5, estimated_12: 0 }));
  assert.match(h.droughtHtml(rows, true), /mais seca do que houve/);
  assert.match(h.droughtHtml(rows, true), /pode medir a menos/);
  assert.doesNotMatch(h.droughtHtml(rows), /mais seca do que houve/);
  assert.doesNotMatch(h.droughtHtml(rows.slice(0, 125), true), /mais seca do que houve/);
});

test("the sheet separates a gauge that cannot be compared from a file that was not read", () => {
  const s = { ...leiria, to: "2020-01-01", days_rain: 9000 };
  assert.match(h.stationHtml(s, [], "", [], { loss: undefined }), /Sem anos suficientes/);
  assert.match(h.stationHtml(s, [], "", [], { loss: null }), /Não foi possível verificar/);
});

test("the sheet shows one group of variables, and the comparison opens with the station", () => {
  const years = ["2001", "2003", "2004"], s = { ...leiria, tmax: 41, tmax_day: "2003-08-01", days_temp: 365 };
  assert.deepEqual(h.pick(rows, "", "temp"), { have: ["rain", "temp", "wind"], show: "temp", missing: "" });
  assert.deepEqual(h.pick(rows, "2004", "temp"), { have: [], show: "", missing: "" }); // no month of 2004
  assert.equal(h.pick(rows, "2001", "other").missing, "other");
  const rain = h.stationHtml(s, rows, "", years), temp = h.stationHtml(s, rows, "", years, { show: "temp" });
  assert.match(rain, /Chuva, mm<\/th>/);
  assert.doesNotMatch(rain, /Média, °C<\/th>|41\u00a0°C/);
  assert.match(temp, /Média, °C<\/th>.*41|41[^]*Média, °C<\/th>/);
  assert.doesNotMatch(temp, /Chuva, mm<\/th>|24 h que terminam/);
  assert.match(temp, /em=2003&ver=temp/);
  assert.equal(h.compareLink(s, rows, "rain"), "#comparar=snirh-1:2001"); // the only year with a complete month
  assert.equal(h.compareLink(s, rows, "wind"), "");
  assert.deepEqual(route("#historico=snirh-1&ver=temp"), { view: "history", id: "snirh-1", at: "", area: "c", full: false, show: "temp" });
  assert.equal("show" in route("#historico=snirh-1&ver=<b>"), false);
});

test("a chart starts in the first year with values, and gaps inside it stay", () => {
  const list = [null, 1, null, 2, null].map((v) => ({ measured: v && { v } }));
  assert.equal(h.trim(list).length, 3);
  assert.equal(h.trim(list, "2001").length, 5);
});

test("the quality of the data is one line that opens", () => {
  const html = h.qualityHtml({ state: "less", change: -28, from: "2002", to: "2018", years: 14, references: 3 }, true, []);
  assert.match(html, /<summary>.*cerca de 28 % menos chuva desde 2001.*<\/summary>.*3 séries longas/);
  assert.equal(h.qualityHtml(undefined, false, []), "");
});

test("a variable without whole years is shown by month, and never left out", () => {
  const own = h.parseRows("period,rain,days_rain,temp,tmin,tmax,days_temp\n2001-11,10,30,9,5,14,30\n2002-01,20,31,,,,0\n2002-02,5,28,3,4,2,28\n2001,,30,,,,30\n2002,,59,,,,28\n");
  assert.deepEqual(h.pick(own, "").have, ["rain", "temp"]);
  assert.deepEqual(h.monthSteps(own, ["temp"]).map((x) => [x.key, !!x.row]), [["2001-11", true], ["2001-12", false], ["2002-01", true], ["2002-02", true]]);
  const html = h.stationHtml(leiria, own, "", ["2001", "2002"], { show: "temp" });
  assert.match(html, /Mês a mês/);
  assert.match(html, /Novembro de 2001/);
  assert.match(html, /4,0 \?.*mínima maior|mínima maior[^]*4,0 \?/);
  assert.match(h.compareLink(leiria, own, "temp"), /:2002&ver=temp|:2001&ver=temp/);
  const loose = h.parseRows("period,rain,days_rain,temp,days_temp\n2001-01,,0,,15\n2001,,0,,15\n");
  assert.match(h.stationHtml(leiria, loose, "2001", ["2001"]), /só alguns dias.*em=2001-01/);
});
