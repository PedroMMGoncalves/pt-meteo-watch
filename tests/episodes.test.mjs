// Offline tests of the archive page. Run: node --test tests/episodes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as x from "../site/js/episodes.js";
import { HOUR } from "../site/js/model.js";

const T = Date.parse("2026-12-31T06:00:00Z");
const e = { id: "PTO-agitacao-maritima-20261231T0600", area: "PTO", type: "Agitação Marítima", level_max: "orange", outcome: "open",
  start_first: T, start_last: T, end_last: T + 24 * HOUR };
const versions = [{ segments: [{ level: "yellow", start: T, end: T + 6 * HOUR }, { level: "orange", start: T + 6 * HOUR, end: T + 24 * HOUR }] }];
const state = (h, more = {}, checked = T + h * HOUR - HOUR / 2) => x.stateOf({ ...e, ...more }, versions, T + h * HOUR, checked);

test("CSV with commas, quotes and line breaks in the text", () => {
  assert.deepEqual(x.parseCsv('id,text\na,"um, ""dois""\ntrês"\nb,\n'), [{ id: "a", text: 'um, "dois"\ntrês' }, { id: "b", text: "" }]);
  assert.deepEqual(x.parseCsv("id,text\n"), []);
  assert.deepEqual(x.parseTable("id,seen,time\na,2026-12-31T06:00:00Z,\n"), [{ id: "a", seen: T, time: null }]);
});

test("the same open episode reads correctly before, during and after", () => {
  assert.deepEqual(state(-5), { key: "future", text: "Ainda não começou", note: "" });
  assert.equal(state(2).text, "Em vigor, amarelo");
  assert.equal(state(7).text, "Em vigor, laranja");
  assert.equal(state(25).text, "Terminado");
  assert.match(state(25).note, /ainda vai confirmar/);
  assert.match(state(7, {}, T).note, /última verificação do arquivo, qui 31 dez,\u00a006:00/);
  assert.equal(state(26, { outcome: "ended", last_seen: T + 23.5 * HOUR }).note, "");
  assert.match(state(40, { outcome: "ended", last_seen: T + 14 * HOUR }).note, /últimas 10 h antes do fim/);
});

test("withdrawn before the start or before the end", () => {
  assert.equal(state(3, { outcome: "withdrawn", last_seen: T - 3 * HOUR, outcome_seen: T - 2 * HOUR }).text, "Retirado antes de começar");
  assert.equal(state(3, { outcome: "withdrawn", last_seen: T, outcome_seen: T + HOUR }).text, "Retirado antes do fim");
});

test("lead time never says more than the checks know", () => {
  assert.equal(x.leadText("55.1", ""), "Pelo menos 55 h antes do início. Já estava publicado na primeira verificação do arquivo.");
  assert.equal(x.leadText("48.3", "52.4"), "Entre 48 h e 52 h antes do início.");
  assert.equal(x.leadText("12.1", "12.4"), "12 h antes do início.");
  assert.equal(x.leadText("-2.0", "1.0"), "Entre 1 h antes do início e 2 h depois do início.");
  assert.match(x.leadText("-2.0", ""), /desconhecida/);
});

test("times across the year and the clock change", () => {
  assert.equal(x.span(T, T + 24 * HOUR), "qui 31 dez,\u00a006:00 a sex 1 jan,\u00a006:00");
  assert.equal(x.span(Date.parse("2027-03-27T23:00Z"), Date.parse("2027-03-28T05:00Z")), "sáb 27 mar,\u00a023:00 a dom 28 mar,\u00a006:00");
  assert.equal(x.span(Date.parse("2027-07-01T06:00Z"), Date.parse("2027-07-01T12:00Z")), "qui 1 jul,\u00a007:00 às 13:00");
});

test("addresses", () => {
  assert.deepEqual(x.route(`#episodio=${e.id}`), { view: "episode", id: e.id, month: "2026-12" });
  assert.equal(x.route("#episodio=LSB-vento-20270101T0600-2").month, "2027-01");
  assert.deepEqual(x.route("#episodio=../x"), { view: "list", month: null });
  assert.deepEqual(x.route("#relatorio=2027-01"), { view: "report", month: "2027-01" });
  assert.deepEqual(x.route("#relatorio"), { view: "report", month: null });
  assert.equal(x.route("#comparacao").view, "compare");
  assert.equal(x.route("#mes=2027-01").month, "2027-01");
});

test("episodes are grouped by type and first day, areas from north to south", () => {
  const g = x.groupEpisodes([{ ...e, area: "FAR", level_max: "yellow" }, e, { ...e, start_first: T + 24 * HOUR, area: "LSB" }]);
  assert.deepEqual(g.map((k) => [k.day, k.level, k.episodes.map((n) => n.area)]), [["2027-01-01", "orange", ["LSB"]], ["2026-12-31", "orange", ["PTO", "FAR"]]]);
});

const row = (metric, more) => ({ id: e.id, metric, value: "5", unit: "mm", time: T, station: "S", level_reached: "", stations: "9", stations_with_data: "8", hours_present: "95", hours_expected: "100", through: T, ...more });
test("comparison with the criterion, in the agreed words", () => {
  const rain = { ...e, type: "Precipitação" }, say = (...rows) => x.measuredOf(rows, rain).verdict?.text;
  assert.equal(say(row("rain_1h", { level_reached: "yellow" }), row("rain_6h", { level_reached: "orange" })), "Critério laranja atingido numa estação");
  assert.equal(say(row("rain_1h"), row("rain_6h")), "Critério não observado nas estações");
  assert.equal(say(row("rain_1h", { hours_present: "50" })), "Dados insuficientes para comparar com o critério");
  assert.equal(say(), undefined);
  assert.equal(x.measuredOf([row("wind_mean")], e).verdict, null); // sea state is not measured
  assert.equal(x.measuredOf([row("wind_mean")], { ...e, type: "Vento" }).verdict, null); // gusts on the mainland
  assert.equal(x.measuredOf([row("wind_mean", { level_reached: "yellow" })], { ...e, type: "Vento", area: "ACE" }).verdict.key, "yellow");
  assert.equal(x.coverage(x.measuredOf([row("wind_mean")], e).list[0]), "8 de 9 estações com valores, 95\u00a0% das horas");
});

test("waves: highest inside the warning, and an error without values", () => {
  const time = Array.from({ length: 48 }, (_, h) => new Date(T + (h - 12) * HOUR).toISOString().slice(0, 16));
  const w = x.parseWaves({ hourly: { time, wave_height: time.map((_, h) => (h === 8 ? 9 : h / 10)), wave_peak_period: time.map(() => 15) } }, T, T + 12 * HOUR);
  assert.deepEqual([w.max.height, w.max.t, w.rows[0].t], [2.4, T + 12 * HOUR, T - 6 * HOUR]);
  assert.throws(() => x.parseWaves({ hourly: { time, wave_height: time.map(() => null) } }, T, T + HOUR));
  assert.match(x.wavesUrl("PTO", T, T + 24 * HOUR), /start_date=2026-12-31&end_date=2027-01-01/);
});

test("months without a report say why", () => {
  const index = { first_check: "2026-12-28T22:54:02Z" }, now = Date.parse("2027-01-10T00:00Z");
  assert.match(x.noReport("2026-12", index, now), /incompleto: o arquivo só começou a 28 de dezembro de 2026, às 22:54/);
  assert.match(x.noReport("2027-01", index, now), /ainda não terminou. O relatório é feito a partir de 2 de fevereiro de 2027/);
  assert.match(x.noReport("2026-10", index, now), /anterior ao arquivo/);
  assert.deepEqual(x.monthsSince(index, now), ["2027-01", "2026-12"]);
  assert.equal(x.missingDays({ days: 1, days_needed: 30 }), "Faltam 29 dias com dados suficientes (1 de 30).");
});
