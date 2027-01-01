// Places in the history of a station, hours under warning, arrows, and heat and cold waves.
import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.window ??= { innerWidth: 1000 };
globalThis.devicePixelRatio ??= 1;
const rk = await import("../site/js/rank.js"), fo = await import("../site/js/force.js"), tr = await import("../site/js/trend.js"), wv = await import("../site/js/waves.js");
const { route } = await import("../site/js/episodes.js"), cp = await import("../site/js/compare.js");
const H = 3600e3, NOW = Date.parse("2027-01-01T12:00Z");

test("the arrow compares the last value with the one exactly 3 h before", () => {
  const rows = [9, 10, 11].map((h, i) => ({ t: Date.parse(`2027-01-01T${String(h).padStart(2, "0")}:00Z`), temp: 10 + i, press: 1010, wind: null }));
  const more = [{ t: Date.parse("2027-01-01T08:00Z"), temp: 14, press: 1009.8, wind: 20 }, ...rows];
  assert.equal(tr.change(more, "temp", NOW), -2);
  assert.match(tr.html(more, "temp", NOW), /↓.*a descer,.* −2\u00a0°C em 3\u00a0h/);
  assert.match(tr.html(more, "press", NOW), /→.*estável,.* \+0,2\u00a0hPa/);
  assert.equal(tr.html(more, "wind", NOW), "", "an old value has no arrow");
  assert.equal(tr.html(rows, "temp", NOW), "", "without the hour 3 h before");
  assert.equal(tr.html(null, "temp", NOW), "");
  assert.match(tr.html(more.map((r) => ({ ...r, temp: 5 })), "temp", NOW), /<\/span> 0\u00a0°C/);
});

const month = (y, m, rain, more = {}) => ({ period: `${y}-${m}`, rain, temp: 10 + (y % 7), days_rain: 31, days_temp: 31, doubt: "", ...more });
const S = { id: "snirh-1", source: "SNIRH", from: "1990-01" };
test("a month is placed among the same months of its station", () => {
  const rows = Array.from({ length: 27 }, (_, i) => month(2000 + i, "12", 100 + i));
  const text = (loss, at) => rk.cardsHtml(S, rows, null, at, loss).map(([, h]) => h).join("");
  assert.match(text({ state: "steady" }, "2026-12"), /1\.º de 27<\/strong><small>mais chuvoso, dezembros completos desde 2000/);
  assert.match(text({ state: "steady" }, "2001-12"), /2\.º de 27<\/strong><small>mais seco/);
  assert.match(text({ state: "less" }, "2026-12"), /1\.º de 25<.*desde 2002/, "only since 2002 in a gauge that measures less");
  assert.match(text(undefined, "2026-12"), /1\.º de 25</);
  assert.doesNotMatch(text({ state: "less" }, "2001-12"), /Chuva/);
  assert.equal(rk.cardsHtml(S, rows.slice(0, 9), null, "2001-12", { state: "steady" }).length, 0, "nine years are few");
  const gap = rows.map((r) => (r.period === "2026-12" ? { ...r, days_rain: 30 } : r));
  assert.doesNotMatch(rk.cardsHtml(S, gap, null, "2026-12", { state: "steady" }).join(""), /Chuva/, "a month with a day missing has no place");
});

test("the wettest day of a month is placed among the days of that month", () => {
  const days = Array.from({ length: 12 }, (_, y) => Array.from({ length: 31 }, (_, d) => ({ date: `${2010 + y}-12-${String(d + 1).padStart(2, "0")}`, rain: d === 4 ? y : 0, tmax: null, tmin: null, doubt: "" }))).flat();
  const html = rk.cardsHtml(S, [], days, "2019-12", { state: "steady" })[0][1];
  assert.match(html, /Dia mais chuvoso: 9\u00a0mm<\/span><strong>3\.º/);
  assert.match(html, /dia 5, entre 372 dias de 12 dezembros, desde 2010/);
  assert.equal(rk.cardsHtml(S, [], days, "2010-12", { state: "steady" }).length, 0, "a month without rain has no wettest day");
});

test("the list of recent days is by place and has no code of others", () => {
  const rows = [{ id: "snirh-1", date: "2026-12-17", variable: "rain", value: 30, rank: 9, years: 20, from: 2002 }, { id: "snirh-2", date: "2026-12-18", variable: "rain", value: 50, rank: 2, years: 20, from: 2002 }];
  const html = rk.listHtml(rows, [{ id: "snirh-1", name: "A", area: "LSB" }, { id: "snirh-2", name: "<b>", area: "" }], "2026-12-31");
  assert.ok(html.indexOf("&lt;b&gt;") < html.indexOf(">A</a>"));
  assert.match(html, /17 dez<[\s\S]*20, desde 2002/);
  assert.match(html, /Nenhum valor nos últimos 30 dias/);
});

test("hours under warning are added by area, without counting an hour twice", () => {
  const rows = fo.parseHours("date,area,type,yellow,orange,red,unconfirmed\n2027-01-01,PTO,,5,3,0,0\n2027-01-01,PTO,Vento,8,0,0,0\n2027-01-01,PTO,Neve,0,3,0,0\n2027-01-02,PTO,,0,0.4,0,2\n2027-01-01,AVR,,24,0,0,0\n");
  const all = fo.byArea(rows);
  assert.deepEqual(all.map((a) => [a.area, Math.round(a.total * 10) / 10, a.days]), [["AVR", 24, 1], ["PTO", 8.4, 2]]);
  assert.deepEqual(fo.byArea(rows, "Vento").map((a) => a.total), [8]);
  assert.deepEqual(fo.typesOf(rows), ["Neve", "Vento"]);
  assert.match(fo.tableHtml(all), /Sem horas de aviso: .*Lisboa/);
  assert.match(fo.notesHtml(all), /2 destas horas/);
  assert.match(fo.eventHtml(rows, ["PTO"], "2027-01-02", "2027-01-02"), /&lt; 1/);
  assert.equal(fo.eventHtml(rows, ["LSB"], "2027-01-01", "2027-01-02"), "");
  assert.deepEqual(route("#horas=2027-01&fenomeno=Agita%C3%A7%C3%A3o"), { view: "hours", period: "2027-01", type: "Agitação" });
  assert.equal(route("#horas").period, null);
  assert.equal(route("#extremos").view, "ranks");
});

test("waves are drawn in their days, and a series without enough years says so", () => {
  const waves = [{ id: "snirh-1", kind: "heat", from: "2022-07-07", to: "2022-07-18", days: "12", peak: "41" }, { id: "snirh-1", kind: "cold", from: "2021-12-28", to: "2022-01-03", days: "7", peak: "-3" }];
  const base = [{ id: "snirh-1", kind: "heat" }, { id: "snirh-1", kind: "cold" }], series = [{ id: "snirh-1", name: "A", year: "2022" }, { id: "snirh-2", name: "B", year: "2022" }];
  const found = wv.wavesOf(series, "temp", waves, base);
  assert.deepEqual(found.map((s) => s.list.length), [2, 0]);
  assert.deepEqual(wv.wavesOf(series, "tmax", waves, base)[0].list.map((w) => w.kind), ["heat"]);
  assert.equal(wv.at("2022-01-01", "2022"), 50);
  assert.equal(wv.at("2022-12-31", "2022", true), 914);
  assert.equal(wv.at("2021-12-28", "2022"), 50);
  assert.match(wv.tableHtml(found, "temp"), /28 dez 2021[\s\S]*Sem anos suficientes para as calcular: B/);
  assert.equal(wv.lanesSvg(wv.wavesOf(series, "temp", [], base)), "");
  const values = Array(12).fill(10);
  const svg = cp.chartHtml(series.map((s) => ({ ...s, values })), "temp", false, { svg: wv.lanesSvg(found), height: 40, keys: wv.keyHtml(found) });
  assert.match(svg, /viewBox="0 -40 920 360"/);
  assert.match(svg, /Onda de calor<\/li>/);
});
