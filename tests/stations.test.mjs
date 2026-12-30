// Offline tests of the data beyond IPMA's stations: aerodromes, rain of 7 and 30 days, tide gauges and Spain.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const mt = await import("../site/js/metar.js");
const rs = await import("../site/js/rainsum.js");
const tg = await import("../site/js/gauge.js");
const es = await import("../site/js/spain.js");
const sn = await import("../site/js/snirh.js");
const { colorOf, fromLink, HOUR, SCALES } = await import("../site/js/model.js");
const { LAYERS } = await import("../site/js/forecast.js");

const T = Date.parse("2026-12-29T12:00:00Z"), at = (h) => new Date(T + h * HOUR).toISOString();
const HEAD = "time,station,type,wind_dir,wind_kt,gust_kt,raw,source\n";

test("gusts are in km/h and a report without gust is not zero", () => {
  const list = mt.parseReports(`${HEAD}2026-12-28T23:30,LPPT,METAR,180,55,65,x,awc\n`, `${HEAD}2026-12-29T11:30,LPPT,METAR,180,20,,x,awc\n2026-12-29T11:00,LPPT,SPECI,180,20,40,x,awc\n2026-12-29T11:30,LPPT,METAR,,,,x,awc\n`).get("LPPT");
  assert.equal(list.length, 3);
  assert.equal(Math.round(list[0].gust), 120);
  assert.deepEqual(mt.reportAt(list, T), { t: T - HOUR / 2, wind: null, gust: null }); // the correction, added later
  assert.equal(Math.round(mt.reportAt(list, T - 0.75 * HOUR).gust), 74); // follows the time cursor
  assert.equal(mt.reportAt(list, T - 3 * HOUR), null);
  assert.equal(Math.round(mt.highest(list, T).gust), 120);
  assert.equal(mt.highest(list.slice(2), T), null);
  assert.equal(mt.parseReports().size, 0);
  assert.throws(() => mt.parseReports("<html>"));
});

test("the new options are valid in a link and gusts have the colours of the forecast", () => {
  for (const k of ["gust", "rain7", "rain30", ...Object.keys(sn.FIELDS)]) assert.equal(fromLink(`#estacoes=${k}`, {}, T).dots, k);
  assert.deepEqual([SCALES.gust.from, SCALES.gust.colors], [LAYERS.gusts.from, LAYERS.gusts.colors]);
});

test("a colour is the same wind speed in every network and in the forecast", () => {
  const winds = [SCALES.wind, SCALES.gust, SCALES.snirh_wind, LAYERS.wind, LAYERS.gusts];
  for (const v of [0, 10, 34, 35, 64, 65, 89, 200]) assert.equal(new Set(winds.map((s) => colorOf(s, v))).size, 1);
  assert.equal(SCALES.wind.colors.length, SCALES.wind.from.length + 1);
});

test("a rain total with missing hours is a lower limit, never dry weather", () => {
  const sums = rs.parseSums("idEstacao,end,since,rain_7d,hours_7d,rain_30d,hours_30d\n1,2026-12-29T11:00,2026-12-27T23:00,2.7,37,2.7,37\n2,2026-12-29T11:00,2026-12-28T05:00,0.0,30,0.0,30\n3,2026-12-29T11:00,2026-12-01T00:00,,0,12.0,500\n");
  assert.equal(sums.get("1").rain7.enough, false);
  assert.equal(rs.sumText(sums.get("1").rain7), "pelo menos 2,7 mm, com 37 de 168 h (1,5 dias de 7)");
  assert.match(rs.sumText(sums.get("2").rain7), /^sem chuva nas horas medidas, com 30 de 168 h/);
  assert.equal(rs.sumText(sums.get("3").rain7), "sem dados");
  assert.equal(rs.sumText(undefined), "sem dados");
  assert.equal(rs.sumText({ value: 0, n: 168, hours: 168 }), "0 mm, com todas as horas");
  const c = rs.coverage(new Map([...sums].slice(0, 2)), "rain7");
  assert.deepEqual([c.whole, c.enough, c.count, Math.round(c.days * 24)], [false, 0, 2, 37]);
  assert.equal(rs.coverage(sums, "rain7").whole, true);
  assert.equal(rs.coverage(new Map(), "rain7"), null);
  assert.throws(() => rs.parseSums("a,b\n1,2"));
});

const M2 = 12.42 * HOUR, tide = (t, size = 1, late = 0) => size * Math.cos((2 * Math.PI * (t - T - late * 60e3)) / M2);
const hours = Array.from({ length: 34 }, (_, i) => T + (i - 28) * HOUR), model = hours.map((t) => tide(t));
/** A value each minute for 25 h; `of` gives the level. */
const gauge = (of, minutes = 1500) => Array.from({ length: minutes }, (_, i) => T - (minutes - i) * 60e3)
  .map((t, i) => ({ stime: new Date(t).toISOString().slice(0, 19).replace("T", " "), sensor: "rad", slevel: of(t, i) }));

test("the arbitrary zero of the gauge is removed and a rise in the last hours is seen", () => {
  const same = tg.compare(tg.averages(gauge((t) => 4.6 + tide(t)), "rad"), hours, model);
  assert.equal(same.state, "ok");
  assert.ok(Math.max(-same.lo, same.hi, Math.abs(same.diff)) < 0.01, JSON.stringify([same.lo, same.hi]));
  const storm = tg.compare(tg.averages(gauge((t) => 4.6 + tide(t) + (t > T - 5 * HOUR ? 0.4 : 0)), "rad"), hours, model);
  assert.equal(storm.state, "ok");
  assert.ok(Math.abs(storm.diff - 0.4) < 0.02, storm.diff);
  assert.equal(tg.side(storm.diff), "40 cm acima do modelo");
  assert.equal(tg.side(0.001), "menos de 1 cm");
});

test("spikes of the gauge are left out, and other sensors are ignored", () => {
  const rows = gauge((t, i) => (i % 10 === 3 ? 9 : i >= 700 && i < 710 ? 7 : 4.6 + tide(t)));
  rows.push(...rows.map((r) => ({ ...r, sensor: "prs", slevel: 0 })), { stime: null, sensor: "rad", slevel: 1 });
  const found = tg.compare(tg.averages(rows, "rad"), hours, model);
  assert.equal(found.state, "ok");
  assert.ok(Math.max(-found.lo, found.hi) < 0.03, JSON.stringify([found.lo, found.hi]));
});

test("a gauge that does not follow the open sea, or with few data, is not compared", () => {
  const lagos = tg.compare(tg.averages(gauge((t) => 0.3 + tide(t, 0.47, 115)), "rad"), hours, model);
  assert.equal(lagos.state, "unlike");
  assert.ok(Math.abs(lagos.ratio - 0.47) < 0.01 && Math.abs(lagos.late - 115) < 2, JSON.stringify(lagos));
  assert.match(tg.resultHtml(lagos, { id: "lgos", name: "Lagos" }), /Sem comparação.*47 %.*115 min de atraso/);
  assert.equal(tg.compare(tg.averages(gauge((t) => tide(t), 600), "rad"), hours, model).state, "few");
  assert.equal(tg.compare([], hours, model).state, "few");
  assert.throws(() => tg.averages({ error: 1 }, "rad"));
});

test("only municipalities with sea within 30 km have a gauge", () => {
  const towns = JSON.parse(fs.readFileSync(new URL("../site/data/towns.json", import.meta.url), "utf8"));
  const near = (id) => towns.filter((t) => tg.gaugeFor(t)?.id === id).map((t) => t.name).sort();
  assert.deepEqual({ casc: near("casc"), lgos: near("lgos"), pdas: near("pdas") }, {
    casc: ["Almada", "Cascais", "Mafra", "Oeiras", "Sintra"], lgos: ["Lagoa", "Lagos", "Portimão", "Silves", "Vila do Bispo"],
    pdas: ["Lagoa", "Ponta Delgada", "Ribeira Grande", "Vila Franca do Campo"] });
  assert.equal(tg.gaugeFor({ sea: null }), null);
});

test("stations of Spain: parts joined, wind in km/h, missing hours stay missing", () => {
  const part = (ranges, times, id = "0-20000-0-08330") => ({ "metocean:wigosId": id, domain: { axes: { x: { values: [-6.8] }, y: { values: [38.9] }, t: { values: times } } },
    ranges: Object.fromEntries(Object.entries(ranges).map(([k, values]) => [k, { values }])) });
  const [s, other] = es.parseSpain({ coverages: [part({ "air_temperature:1.5:point:PT0S": [7, 0], "wind_speed:10.0:point:PT10M": [10, null] }, [at(-1), at(0)]),
    part({ "precipitation_amount:1.5:sum:PT1H": [2.5] }, [at(-1)]), part({}, [at(0)], "0-20000-0-08999")] });
  assert.deepEqual([s.name, other.name], ["Badajoz", "Estação 08999"]);
  assert.deepEqual(s.hours, [{ t: T - HOUR, temp: 7, rain: 2.5, wind: 36 }, { t: T, temp: 0, rain: null, wind: null }]);
  assert.equal(es.valueAt(s, "temp", T, 2 * HOUR).temp, 0);
  assert.equal(es.valueAt(s, "rain", T, 2 * HOUR).rain, 2.5);
  assert.equal(es.valueAt(s, "rain", T, HOUR), null);
  assert.throws(() => es.parseSpain({}));
});

test("SNIRH stations show the date of their last day, and older values look different", () => {
  const list = sn.parseRecent("id,name,lat,lon,from,to,rain,rain_day,wind_max,wind_max_day,temp,tmin,tmax,temp_day\n"
    + "snirh-1,Leiria,39.7,-8.8,1983,2026,12.4,2026-12-28,10,2026-12-10,,,,\nsnirh-2,Velha,39,-8,1950,1990,,,,,,,,\n");
  const [a, b] = list.values();
  assert.equal(sn.lookOf(a, "snirh_rain", T), "full");
  assert.equal(sn.lookOf(a, "snirh_rain", T + 5 * 24 * HOUR), "ring"); // the download stopped
  assert.equal(sn.lookOf(a, "snirh_wind", T), "ring");
  assert.equal(sn.lookOf(b, "snirh_rain", T), "none");
  assert.match(sn.tip(a, "snirh_wind"), /36 km\/h em 10 dez/);
  assert.match(sn.tip(a, "snirh_rain"), /12,4 mm nas 24 h até às 09:00 de 28 dez/);
  assert.match(sn.panel(b), /Sem valores nos últimos 30 dias[^]*#historico=snirh-2/);
  assert.deepEqual(sn.datesOf([a, b], "snirh_rain"), [["2026-12-28", 1]]);
  assert.equal(fromLink("#estacao=snirh-920685728", {}, T).station, "snirh-920685728");
  assert.throws(() => sn.parseRecent("<html>"));
});

test("each variable knows its networks, and the old links keep their meaning", async () => {
  const nt = await import("../site/js/networks.js");
  assert.deepEqual(nt.ofField("gust"), { variable: "wind", net: "A" });
  assert.deepEqual(nt.ofField("snirh_rain"), { variable: "rain24", net: "S" });
  assert.deepEqual(nt.ofField("press"), { variable: "press", net: "I" });
  for (const field of Object.keys(SCALES)) { const { variable, net } = nt.ofField(field); assert.equal(nt.fieldOf(variable, net), field); }
  assert.deepEqual(["I", "A", "S", "T"].map((n) => nt.has("temp", n)), [true, false, true, true]);
  assert.deepEqual(["I", "A", "S", "T"].map((n) => nt.has("press", n)), [true, false, false, false]);
  assert.equal(fromLink("#estacoes=wind&redes=todas&estacao=LPPR", {}, T).all, true);
  assert.equal(fromLink("#estacao=LPPR", {}, T).station, "LPPR");
  assert.equal(fromLink("#estacao=<b>", {}, T).station, undefined);
});

test("a state is drawn without depending on the class colour", async () => {
  const nt = await import("../site/js/networks.js"), looks = nt.ORDER.map((k) => nt.styleOf(k, "#6FD3B5", 5));
  assert.equal(new Set(looks.map((s) => [s.radius, s.fill === "#6FD3B5", s.width].join())).size, 5);
  assert.equal(nt.styleOf("full", "#6FD3B5", 5, true).line, "#fff");
  for (const net of ["I", "A", "S", "E"]) assert.doesNotMatch(nt.shape(net, 10, 10, 5), /NaN/);
});

test("the list of stations: network, text without accents, nearest first", async () => {
  const nt = await import("../site/js/networks.js");
  const list = [{ net: "I", name: "Évora", lat: 38.5, lon: -7.9, value: "" }, { net: "S", name: "Vila Real", lat: 41.3, lon: -7.7, value: "1 mm" }, { net: "I", name: "Beja", lat: 38, lon: -7.9, value: "9 °C" }];
  assert.deepEqual(nt.pick(list, {}).map((s) => s.name), ["Beja", "Vila Real", "Évora"]);
  assert.deepEqual(nt.pick(list, { text: "evo" }).map((s) => s.name), ["Évora"]);
  assert.deepEqual(nt.pick(list, { net: "I", at: [41, -8] }).map((s) => s.name), ["Beja", "Évora"]); // a recent value before a closer station without one
  const ports = [{ net: "S", name: "Heliporto", value: "1" }, { net: "I", name: "Porto Moniz", value: "1" }, { net: "A", name: "Porto", also: "LPPR Francisco Sá Carneiro", value: "" }];
  assert.deepEqual(nt.pick(ports, { text: "porto" }).map((s) => s.name), ["Porto", "Porto Moniz"]);
  assert.deepEqual(nt.pick(ports, { text: "sa car" }).map((s) => s.name), ["Porto"]);
  assert.deepEqual(nt.pick(ports, { text: "lppr" }).map((s) => s.name), ["Porto"]);
});

test("the sheet of an aerodrome never reads a missing gust as zero", () => {
  const list = mt.parseReports(`${HEAD}2026-12-29T09:00,LPPT,METAR,180,20,,x,awc\n2026-12-29T11:30,LPPT,METAR,180,20,40,x,awc\n`).get("LPPT");
  const html = mt.panel("LPPT", list, T);
  assert.match(html, /Rajada mais alta: 74 km\/h/);
  assert.match(html, /<td>–<\/td>/);
  assert.equal(html.match(/M\d[\d.]* [\d.]+(?=[ML"])/g).length, 2); // the line stops between 9:00 and 11:30
  assert.match(mt.panel("LPOV", undefined, T), /Sem comunicados/);
  assert.doesNotMatch(html, /NaN|undefined/);
});

test("the closest long record: near enough, long enough and of SNIRH only", async () => {
  const { longRecord, longText } = await import("../site/js/networks.js");
  const s = (id, lat, from, to) => ({ id, name: `N ${id}`, lat, lon: -8, from, to }), at = { lat: 40, lon: -8 };
  const list = [s("ipma-1", 40, "1900", "2000"), s("snirh-1", 40.01, "2010", "2020"), s("snirh-2", 40.1, "1932-01", "2024-05"), s("snirh-3", 41, "1932", "2024")];
  assert.equal(longRecord(at, list).s.id, "snirh-2");
  assert.equal(longRecord(at, list.slice(3)), null);
  assert.match(longText(longRecord(at, list), "#x"), /a 11 km, de 1932 a 2024/);
});

test("the page and the history agree on the stations that continue a long series", async () => {
  const { readFileSync } = await import("node:fs");
  const { LONG } = await import("../site/js/series.js"), { OLD, longRecord, longText } = await import("../site/js/networks.js");
  const text = readFileSync(new URL("../scripts/build_history.py", import.meta.url), "utf8");
  const made = [...text.slice(text.indexOf("LONG = {"), text.indexOf("LISBON =")).matchAll(/"(\w+)": \("[^"]+", [-\d.]+, [-\d.]+, \d+, "(\d*)"\)/g)].map((m) => [m[1], m[2]]);
  assert.equal(made.length, 17);
  assert.deepEqual(made.filter(([, now]) => now).sort((a, b) => a[1] - b[1]), Object.entries(LONG).map(([now, [code]]) => [code, now]));
  assert.deepEqual(made.filter(([, now]) => !now).map(([code]) => `ipma-${code}`).sort(), OLD.map((s) => s.id).sort());
  assert.equal(LONG[1240546][0], "546"); // Serra do Pilar
  const evora = longRecord({ lat: 38.5365, lon: -7.8879 }, []);
  assert.match(longText(evora, "x"), /Évora<\/a> \(IPMA\), a 4 km, de 1871 a 2008\. Pode não ser a mesma estação/);
});
