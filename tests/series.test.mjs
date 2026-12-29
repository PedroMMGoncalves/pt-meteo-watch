// Offline tests of the series of one station.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 }; // satellite.js reads the size of the window
globalThis.devicePixelRatio = 1;
const { chart, legend, measuredText, nearest, normals, parseModel, parseTable, slotAt, slots, summary, table } = await import("../site/js/series.js");

const NOW = Date.parse("2027-01-10T14:00Z");
const DAILY = `date,temp,tmin,tmax,n_temp,filled_temp,rain,n_rain,wind,wind_max,n_wind,filled_wind
2027-01-07,10.0,6.0,14.0,24,0,3.2,24,2.0,4.0,24,0
2027-01-08,11.0,7.0,15.0,21,3,1.0,20,,,17,0
`;
const OPEN = `idEstacao,date,temp,tmin,tmax,n_temp,filled_temp,rain,n_rain,wind,wind_max,n_wind,filled_wind
1,2027-01-08,99,99,99,24,0,99,24,9,9,24,0
1,2027-01-09,12.0,8.0,16.0,24,0,,0,3.0,5.0,24,0
1,2027-01-10,,,,14,0,0.2,14,,,14,0
`;
const usual = { temp: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22], rain: Array(12).fill(100) };
const data = (more) => ({ daily: parseTable(DAILY), open: parseTable(OPEN), periods: [], model: null, ...more });

test("blanks are null, not zero, and wind becomes km/h", () => {
  const [a, b] = parseTable(DAILY);
  assert.equal(a.wind, 7.2);
  assert.equal(b.wind, null);
});

test("days end yesterday, and a closed day replaces the open one", () => {
  const s = slots("d7", "temp", data(), usual.temp, NOW);
  assert.deepEqual(s.map((x) => x.key.slice(8)), ["03", "04", "05", "06", "07", "08", "09"]);
  assert.deepEqual(s.map((x) => x.measured?.v ?? null), [null, null, null, null, 10, 11, 12]);
  assert.equal(s[5].measured.filled, 3);
  assert.match(measuredText(s[5].measured, "°C"), /3 h estimadas/);
});

test("rain with missing hours is a lower limit and has no usual value for one day", () => {
  const s = slots("d7", "rain", data(), usual.rain, NOW);
  assert.equal(s[4].measured.atLeast, false);
  assert.equal(measuredText(s[5].measured, "mm"), "pelo menos 1 mm medidos (20 de 24 h)");
  assert.equal(s[6].measured, null); // no rain gauge that day: not zero
  assert.ok(s.every((x) => x.usual === null));
  assert.match(summary(s, "rain", "d7", usual.rain, " (normal do IPMA)"), /pelo menos 4,2 mm em 2 dias, com horas em falta\. Habitual no mês inteiro: 100 mm em jan/);
});

test("filled, incomplete, modelled and usual values have different shapes and names", () => {
  const model = new Map([["2027-01-04", { temp: 9, rain: 5, wind: 10 }]]);
  const t = slots("d7", "temp", data({ model }), usual.temp, NOW), r = slots("d7", "rain", data({ model }), usual.rain, NOW);
  assert.match(chart(t, "temp", "x"), /<circle[^>]*fill="#182631"/); // hollow
  assert.match(chart(t, "temp", "x"), /stroke-dasharray="2 3"/);
  assert.match(chart(r, "rain", "x"), /fill="url\(#atleast\)"/);
  for (const name of ["Medida", "Medida, com horas estimadas", "Reanálise (modelo)", "Normal"]) assert.ok(legend(t, "temp", "Normal", "d7").includes(`</svg>${name}</li>`), name);
  assert.ok(legend(r, "rain", "", "d7").includes("Medida, faltam horas"));
  assert.match(table(r, "rain", "d7"), /≥ 1 \(20 de 24 h\)/);
});

test("months of the reanalysis need every day", () => {
  const model = new Map();
  for (let t = Date.UTC(2026, 9, 1); t < Date.UTC(2026, 11, 25); t += 864e5) model.set(new Date(t).toISOString().slice(0, 10), { temp: 10, rain: 1, wind: 5 });
  const periods = parseTable("period,temp,tmin,tmax,days_temp,filled_temp,rain,n_rain,wind,days_wind,filled_wind\n2026-12,9,5,13,31,0,80,700,2,31,0\n2026,,,,31,0,80,700,,31,0");
  const s = slots("m12", "rain", data({ model, periods }), usual.rain, NOW);
  assert.equal(s.length, 12);
  assert.deepEqual(s.slice(-3).map((x) => x.model), [31, 30, null]);
  assert.equal(s.at(-1).measured.atLeast, true);
  const y = slots("years", "rain", data({ periods }), usual.rain, NOW);
  assert.equal(y[0].measured.hours, 8760);
  assert.equal(y[0].usual, 1200);
});

test("normals of the reanalysis need 30 years", () => {
  const time = [], temperature_2m_mean = [], precipitation_sum = [], wind_speed_10m_mean = [];
  for (let t = Date.UTC(1991, 0, 1); t < Date.UTC(2021, 0, 1); t += 864e5) { time.push(new Date(t).toISOString().slice(0, 10)); temperature_2m_mean.push(new Date(t).getUTCMonth()); precipitation_sum.push(2); wind_speed_10m_mean.push(10); }
  const n = normals(parseModel({ daily: { time, temperature_2m_mean, precipitation_sum, wind_speed_10m_mean } }));
  assert.equal(n.temp[6], 6);
  assert.equal(n.rain[0], 62);
  assert.throws(() => normals(parseModel({ daily: { time: time.slice(0, 400), temperature_2m_mean, precipitation_sum } })));
});

test("nothing measured is said, and an empty chart is not drawn", () => {
  const s = slots("d7", "temp", { daily: [], open: [], periods: [], model: null }, null, NOW);
  assert.equal(chart(s, "temp", "x"), "");
  assert.match(summary(s, "temp", "d7", null, ""), /Sem valores medidos/);
});

test("closest station and position of the pointer", () => {
  assert.equal(nearest([41, -8], [{ id: "a", lat: 41.5, lon: -8 }, { id: "b", lat: 41, lon: -8.1 }]).station.id, "b");
  assert.equal(nearest([41, -8], []), null);
  assert.deepEqual([slotAt(0, 7), slotAt(379, 7)], [0, 6]);
});
