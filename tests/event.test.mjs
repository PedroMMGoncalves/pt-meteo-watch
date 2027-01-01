// Offline tests of the report of an event.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const ev = await import("../site/js/event.js");
const { route } = await import("../site/js/episodes.js");
const NOW = Date.parse("2026-12-29T22:00:00Z"), t = (s) => Date.parse(s);
const year = (n, values) => Array.from({ length: n }, (_, i) => values[i] ?? "-").join(" ");

test("the address has a place and valid days, and the choice is checked", () => {
  assert.deepEqual(route("#evento&area=LRA&de=2026-01-27&a=2026-01-29"), { view: "event", area: "LRA", from: "2026-01-27", to: "2026-01-29" });
  assert.deepEqual(route("#evento&area=<b>&de=2026-02-30&a=2026-03-01"), { view: "event", area: "", from: "", to: "" });
  assert.equal(route("#evento&area=c&de=2026-01-29&a=2026-01-27").from, "");
  assert.equal(ev.problem({ area: "LRA", from: "2026-01-01", to: "2026-01-31" }, NOW), "");
  assert.match(ev.problem({ area: "LRA", from: "2026-01-01", to: "2026-02-01" }, NOW), /no máximo 31/);
  assert.match(ev.problem({ area: "LRA", from: "1931-01-01", to: "2026-02-01" }, NOW), /no máximo 31/);
  assert.match(ev.problem({ area: "LRA", from: "2027-01-01", to: "2027-01-01" }, NOW), /ainda não começou/);
  assert.equal(ev.spanName("2026-01-27", "2026-01-29"), "27 a 29 de janeiro de 2026");
  assert.equal(ev.spanName("2025-12-31", "2026-01-01"), "31 de dezembro de 2025 a 1 de janeiro de 2026");
});

test("days of SNIRH: the rain is dated by the next morning, also across a year", () => {
  const rows = [...ev.parseYear(`id,variable,values\ns1,rain,${year(365, { 0: 90, 363: 5, 364: 40 })}\ns1,wind_max,${year(365, { 364: 20 })}\n`, 2025), ...ev.parseYear(`id,variable,values\ns1,rain,${year(365, { 0: 12 })}\n`, 2026)];
  const got = ev.fromYears(rows, "2025-12-30", "2025-12-31");
  assert.deepEqual(got.rain[0].values, [40, 12]);
  assert.equal(got.rain[0].sum, 52);
  assert.equal(got.rain[0].day, "2025-12-31");
  assert.deepEqual(got.wind_max[0].values, [null, 72]);
  assert.equal(ev.fromYears(rows, "2025-06-01", "2025-06-02").rain.length, 0);
  assert.equal(ev.fromYears(rows, "2025-12-31", "2026-01-01").rain[0].whole, false); // one day missing: a lower limit
});

test("days of IPMA with missing hours are a lower limit, and other places are left out", () => {
  const day = (rain, rain_hours) => ({ idEstacao: "1", rain, rain_hours, tmin: 3, tmax: 9, wind_max: 30 });
  const got = ev.fromDays([{ day: "2026-12-28", rows: [day(2, 24), { ...day(99, 24), idEstacao: "2" }] }, { day: "2026-12-29", rows: [day(3, 20)] }, { day: "2026-12-30", rows: null }], new Set(["1"]));
  assert.equal(got.rain.length, 1);
  assert.deepEqual([got.rain[0].sum, got.rain[0].whole], [5, false]);
});

test("warnings and occurrences of the place that belong to the days", () => {
  const e = (area, a, b, level_max, outcome = "ended") => ({ id: `${area}-x`, area, type: "Vento", start_first: t(a), start_last: t(a), end_last: t(b), level_max, outcome, outcome_seen: t(b) });
  const list = [e("LRA", "2026-12-28T10:00Z", "2026-12-29T00:00Z", "yellow"), e("LRA", "2026-12-29T10:00Z", "2026-12-29T20:00Z", "red"), e("LSB", "2026-12-29T10:00Z", "2026-12-29T20:00Z", "red"), e("LRA", "2026-12-29T10:00Z", "2026-12-29T20:00Z", "red", "merged")];
  assert.deepEqual(ev.warningsOf(list, ["LRA"], "2026-12-29", "2026-12-29").map((k) => k.level_max), ["red"]);
  const row = (event, number, municipality, started_at) => ({ seen_at: "2026-12-29T15:00:00Z", event, number, code: "3301", type: "Queda de Árvore", municipality, started_at });
  const towns = [{ code: "1009", name: "Leiria", areas: ["LRA"] }, { code: "1106", name: "Lisboa", areas: ["LSB"] }];
  const got = ev.occurrencesOf([row("open", "1", "Leiria", "2026-12-29T14:00:00Z"), row("closed", "1", "Leiria", "2026-12-29T14:00:00Z"), row("open", "2", "Lisboa", "2026-12-29T14:00:00Z"), row("open", "3", "Leiria", "2026-11-01T14:00:00Z")], towns, ["LRA"], "2026-12-29", "2026-12-29");
  assert.equal(got.length, 1);
  assert.equal(got[0].kind, "Queda de árvores ou estruturas, vento e neve");
  assert.equal(ev.midnight("2026-07-01"), t("2026-06-30T23:00Z"));
});

test("the tables escape names, mark records and lower limits, and the CSV has every value", () => {
  const snirh = ev.fromYears(ev.parseYear(`id,variable,values\ns1,rain,${year(365, { 27: 10, 28: 80 })}\ns2,rain,${year(365, { 28: 5 })}\n`, 2026), "2026-01-27", "2026-01-28");
  const d = { area: "LRA", from: "2026-01-27", to: "2026-01-28", names: new Map([["s1", { name: "A, <b>" }]]), snirh, ipma: {}, gusts: [], warnings: null, occurrences: null, mainland: true,
    records: { rain: new Map([["s1", { day: "2026-01-29", since: "1980", years: 46 }]]) } };
  const html = ev.variableHtml("rain", d);
  assert.ok(html.includes("A, &#60;b&#62;") && html.includes("o mais alto da série, desde 1980") && html.includes("≥ 5"));
  assert.match(ev.variableHtml("tmin", d), /Sem medições/);
  assert.match(ev.warningsHtml(d), /não abrange/);
  assert.match(ev.summaryHtml(d), /80.mm/);
  assert.doesNotMatch(ev.summaryHtml(d), /muito mais forte/); // no wind to doubt
  const wind = { ...d, snirh: { wind_max: [{ id: "s1", best: 75, day: "2026-01-28", values: [75], sum: 75 }] } };
  assert.match(ev.summaryHtml(wind), /Vento mais forte nas estações.*75.km.h.*pode ter sido muito mais forte/s);
  const known = ev.summaryHtml({ ...wind, gusts: [{ name: "Monte Real", reports: 40, gust: 176, t: t("2026-01-28T05:00Z") }] });
  assert.ok(/Rajada mais forte.*176.km.h.*Monte Real/s.test(known) && !known.includes("muito mais forte"));
  assert.equal(ev.csvOf(d), 'rede;estacao;variavel;unidade;data;valor;duvidoso\r\nSNIRH;A, <b>;chuva;mm;2026-01-28;10;\r\nSNIRH;A, <b>;chuva;mm;2026-01-29;80;\r\nSNIRH;s2;chuva;mm;2026-01-29;5;\r\n');
});

test("doubtful rain keeps its value, comes last and makes no headline", () => {
  const rows = ev.parseYear(`id,variable,values\na,rain,${year(365, ["-", "298?", "3"])}\nb,rain,${year(365, ["-", "50", "2"])}\nc,tmin,${year(365, ["-3.5"])}\n`, 2019);
  assert.deepEqual(rows[0].values.slice(0, 3), [null, 298, 3]);
  assert.equal(rows[2].values[0], -3.5);
  const got = ev.fromYears(rows, "2019-01-01", "2019-01-02").rain;
  assert.deepEqual(ev.sorted(got, "rain").map((r) => [r.id, r.best, !!r.doubt]), [["b", 50, false], ["a", 298, true]]);
});

test("days before the archive keep their column, and the values stay under their dates", () => {
  const day = { idEstacao: "1", rain: 1, rain_hours: 24, tmin: 3, tmax: 9, wind_max: 30 };
  const files = ev.daysOf("2026-12-26", "2026-12-29").map((d) => ({ day: d, rows: d < "2026-12-28" ? null : [day] }));
  const got = ev.fromDays(files, new Set(["1"]));
  assert.deepEqual(got.wind_max[0].values, [null, null, 30, 30]);
  assert.equal(got.wind_max[0].day, "2026-12-28");
  assert.equal(got.rain[0].whole, false);
  assert.equal(ev.spanName("2026-12-28", "2026-12-29"), "28 e 29 de dezembro de 2026");
});

test("a municipality has the stations and aerodromes near it, and says when one stopped", () => {
   assert.equal(route("#evento&area=1010&de=2026-01-27&a=2026-01-29").area, "1010");
  assert.ok(ev.isTown("1010") && !ev.isTown("LRA"));
  assert.ok(Math.abs(ev.kmTo([39.75, -8.93], 39.831, -8.887) - 9.7) < 0.3);
  const head = "time,station,type,wind_dir,wind_kt,gust_kt,raw,source\n", line = (h, wind, gust) => `2026-01-28T${h}:00,LPMR,,,${wind},${gust},x,iem\n`;
  const text = head + line("04", 21, 36) + line("05", 68, 95) + line("06", "", "") + line("12", "", "");
  const [g] = ev.gustsOf([text], [{ id: "LPMR", name: "Monte Real", km: 9.7 }, { id: "LPPT", name: "Lisboa", km: 120 }], "2026-01-28", "2026-01-28");
  assert.deepEqual([Math.round(g.gust), g.stopped, g.reports], [176, t("2026-01-28T05:00Z"), 4]);
  assert.match(ev.variableHtml("wind_max", { snirh: {}, ipma: {}, gusts: [g], names: new Map(), from: "2026-01-28", to: "2026-01-28" }), /176 km\/h.*a 10 km\. Deixou de medir o vento depois de/);
});

test("the values of IPMA for a municipality are marked when the rate cannot happen", () => {
  const rows = ev.parseMunicipal("date,code,rain,rain_max,rate_max,tmin,tmean,tmax\n2026-12-17,0101,251.45,255.60,816.00,9,11,13\n2026-12-18,0101,2,3,5,,,\n");
  assert.equal(rows[0].code, "0101");
  const html = ev.municipalHtml(rows, "Matosinhos");
  assert.ok(html.includes("251,5 ?") && html.includes("duvidosa") && !html.includes("2,0 ?"));
  assert.ok(!ev.municipalHtml([rows[1]], "x").includes("duvidosa"));
  assert.equal(ev.municipalHtml([], "x"), "");
});

test("notes about a gauge in the days of the report", () => {
  const marks = { rare: [{ id: "a", p10: 60, p50: 100 }], loss: [{ id: "a", state: "less", change: -28 }], shift: [{ id: "a", from: "2003-01-01", to: "2003-06-30", days: -1 }] };
  const days = ["2003-02-01", "2003-02-02"], r = { id: "a", best: 70 };
  assert.equal(ev.notesOf(r, days, marks).length, 3);
  assert.match(ev.notesOf(r, days, marks)[0], /60 mm, valor com probabilidade de 1 em 10/);
  assert.match(ev.notesOf({ ...r, best: 120 }, days, marks)[0], /probabilidade de 1 em 50/);
  assert.deepEqual(ev.notesOf({ ...r, best: 120, doubt: true }, ["1990-01-01"], marks), []);
  assert.deepEqual(ev.notesOf({ id: "b", best: 500 }, days, marks), []);
  assert.deepEqual(ev.notesOf(r, days, undefined), []);
  const long = { rare: [{ id: "a", p10: 60, p50: 100, d2_p10: 80, d2_p50: 130, d3_p10: null, d3_p50: null }] }, two = { id: "a", best: 50, values: [10, 50, 40, null, 45] };
  assert.match(ev.notesOf(two, days, long)[0], /2 dias seguidos: 90 mm\. O valor de 80 mm tem probabilidade de 1 em 10/);
  assert.deepEqual(ev.notesOf({ ...two, values: [50, null, 40] }, days, long), []); // the days have to be in a row
  assert.deepEqual(ev.rarest({ best: 70, values: [70, 65] }, long.rare[0]), { n: 2, sum: 135, level: 50, limit: 130 });
});
