import assert from "node:assert/strict";
import test from "node:test";

globalThis.window = { innerWidth: 1280 };
globalThis.devicePixelRatio = 1;
const st = await import("../site/js/stats.js");
const { route } = await import("../site/js/episodes.js");
const HOUR = 3600e3;

const rows = st.parseRows("idEstacao,temp,tmin_mean,tmax_mean,tmin_day,rain,rain_hours,wind\n1,10.5,5,15,2027-01-03,12,744,10\n2,,,,,3,700,\n3,12,8,16,2027-01-04,0,744,1\n");
const stations = new Map([["1", { area: "LSB" }], ["2", { area: "LSB" }], ["3", { area: "MCN" }]]);

test("blank values are null and wind is in km/h", () => {
  assert.equal(rows[0].wind, 36);
  assert.equal(rows[1].temp, null);
  assert.equal(rows[0].tmin_day, "2027-01-03");
});

test("stations of a region or a district are sorted, without values last", () => {
  assert.deepEqual(st.ranked(rows, stations, "c", "temp", true).map((r) => r.idEstacao), ["1", "2"]);
  assert.deepEqual(st.ranked(rows, stations, "m", "temp", true).map((r) => r.idEstacao), ["3"]);
  assert.deepEqual(st.ranked(rows, stations, "LSB", "rain", true).map((r) => r.idEstacao), ["2", "1"]);
});

test("rain with missing hours is a lower limit", () => {
  assert.equal(st.isWhole(rows[0], 744), true);
  assert.equal(st.isWhole(rows[1], 744), false);
  assert.deepEqual(["2026", "2028", "2026-12", "2028-02", "2026-12-28"].map(st.daysIn), [365, 366, 31, 29, 1]);
  assert.equal(st.hoursOf("2027-01", ["2026-12-31", "2027-01-01", "2027-01-02"]), 48);
});

test("the usual value is compared as IPMA calculates it, and only for months", () => {
  const normals = { stations: { 1: { temp: [11.5] } } };
  assert.equal(st.anomaly(rows[0], "2027-01", normals), -1.5);
  assert.equal(st.anomaly(rows[0], "2027-01-03", normals), null);
  assert.equal(st.anomaly(rows[1], "2027-01", normals), null);
  assert.equal(st.anomaly(rows[2], "2027-01", normals), null);
});

test("silent stations, and those without one variable", () => {
  const list = st.parseStations(`idEstacao,name,area,lon,lat,listed,any,temp,rain,wind,pressure
1,A,LSB,-9,38,1,2027-01-03T12:00,2027-01-03T12:00,2027-01-01T12:00,2027-01-03T12:00,
2,B,LSB,-9,38,1,2027-01-02T11:00,,,,
3,C,LSB,-9,38,1,,,,,
4,D,LSB,-9,38,0,,,,,
`);
  assert.deepEqual(st.silent(list).map((s) => s.id), ["2", "3"]);
  assert.deepEqual(st.partial(list, "rain").map((s) => s.id), ["1"]);
  assert.deepEqual(st.partial(list, "temp"), []);
  assert.equal(st.since(Date.parse("2027-01-02T11:00Z")), "sem dados desde 2 de janeiro, 11:00");
});

test("hours in a row that fail the same test are one line", () => {
  const f = (time, value, test = "stuck") => ({ time, idEstacao: "1", variable: "wind", value, test, action: "excluded" });
  const out = st.joinFlags([f("2027-01-01T03:00", 2), f("2027-01-01T01:00", 1), f("2027-01-01T02:00", 1), f("2027-01-01T09:00", 5)]);
  assert.deepEqual(out.map((o) => [(o.to - o.from) / HOUR, o.lo, o.hi]), [[0, 18, 18], [2, 3.6, 7.2]]);
});

test("links of the statistics", () => {
  assert.deepEqual(route("#estatisticas=2027-01&area=LSB"), { view: "stats", period: "2027-01", area: "LSB", by: null });
  assert.equal(route("#estatisticas=2027-13&area=<x>").period, null);
  assert.equal(route("#estatisticas=2027-13&area=<x>").area, "c");
  assert.equal(route("#estacoes").view, "stations");
});
