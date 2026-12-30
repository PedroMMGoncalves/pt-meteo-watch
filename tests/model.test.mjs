// Offline tests of the page logic. Run: node --test tests/model.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as m from "../site/js/model.js";

const T = Date.parse("2026-12-28T13:00:00Z");
const raw = (area, level, start, end, type = "Vento") => ({ idAreaAviso: area, awarenessTypeName: type,
  awarenessLevelID: level, startTime: start, endTime: end, text: "" });
const A = ["2026-12-28T12:00:00", "2026-12-29T15:00:00"];
const B = ["2026-12-29T00:00:00", "2026-12-29T12:00:00"];

test("unreadable warnings fail instead of looking calm", () => {
  for (const bad of [[], {}, null, [raw("PTO", "purple", ...A)], [raw("PTO", "red", "x", "y")]]) {
    assert.throws(() => m.parseWarnings(bad));
  }
  assert.deepEqual(m.parseWarnings([raw("PTO", "green", ...A)]), []);
});

test("in force comes before a higher level that has not started", () => {
  const w = m.parseWarnings([raw("PTO", "yellow", ...A), raw("PTO", "red", ...B)]);
  assert.deepEqual(m.summary(w, T), { state: "on", level: "yellow" });
  assert.deepEqual(m.summary(w, T + 12 * m.HOUR), { state: "on", level: "red" });
  assert.equal(m.stateAt(w[0], w[0].end), "past");
});

test("headline counts areas, not warnings", () => {
  const w = m.parseWarnings([raw("PTO", "orange", ...A), raw("PTO", "yellow", ...A, "Neve"),
    raw("AVR", "yellow", ...A), raw("GDA", "yellow", ...B)]);
  assert.equal(m.headline(w, T).title, "Aviso laranja em 1 área e amarelo em 1 área");
  assert.deepEqual([m.headline(w, T).later, m.headline(w, T).next], ["1 área", []]); // the yellow to come is not above them
  const later = m.parseWarnings([raw("GDA", "yellow", ...B)]);
  assert.equal(m.headline(later, T).title, "Sem avisos em vigor");
  assert.deepEqual(m.headline(later, T).next, [{ level: "yellow", start: later[0].start }]);
  assert.equal(m.headline(later, T, false).title, "Sem avisos");
  const worse = m.parseWarnings([raw("PTO", "yellow", ...A), raw("GDA", "orange", ...B)]);
  assert.deepEqual(m.headline(worse, T).next.map((r) => r.level), ["orange"]);
  assert.equal(m.headline([], T).title, "Sem avisos em vigor nem previstos");
  assert.equal(m.headline([], T, false).title, "Sem avisos em vigor nem previstos");
  assert.deepEqual([m.at(T, T), m.at(T + 24 * m.HOUR, T)], ["às 13:00", "ter às 13:00"]);
  assert.equal(m.headline([], T).calm, true);
});

test("an old or incomplete list of warnings is never good", () => {
  const all = Object.keys(m.AREAS).map((a) => raw(a, "green", ...A)), at = (h) => new Date(T - h * m.HOUR).toUTCString();
  assert.equal(m.doubtOf(m.aboutFile(all, at(1), T), T), "");
  assert.match(m.doubtOf(m.aboutFile(all, at(4), T), T), /desatualizados/);
  assert.match(m.doubtOf(m.aboutFile(all, null, T), T + 4 * m.HOUR), /desatualizados/);
  assert.match(m.doubtOf(m.aboutFile(all, null, T + 90 * m.HOUR), T + 90 * m.HOUR), /desatualizados/); // all have ended
  assert.match(m.doubtOf(m.aboutFile(all.slice(1), at(1), T), T), /incompleta, sem /);
  assert.match(m.doubtOf(m.aboutFile(all.slice(0, 1), at(1), T), T), /24 das 25 áreas/);
});

test("equal warnings are grouped and each area has one row", () => {
  const w = m.parseWarnings([raw("GDA", "yellow", ...B), raw("AVR", "orange", ...A),
    raw("PTO", "orange", ...A), raw("PTO", "yellow", ...B)]);
  assert.deepEqual(m.groupWarnings(w, T).map((g) => g.areas), [["PTO", "AVR"], ["PTO", "GDA"]]);
  assert.deepEqual(m.areaRows(w).map((r) => [r.area, r.warnings.length]), [["PTO", 2], ["AVR", 1], ["GDA", 1]]);
});

test("a phenomenon keeps one lane until two of its warnings overlap", () => {
  const w = (type, start, end) => ({ type, start, end });
  assert.deepEqual(m.lanes([w("Mar", 0, 6), w("Mar", 6, 12), w("Vento", 8, 9), w("Mar", 10, 14), w("Mar", 12, 20)]), [0, 0, 1, 2, 0]);
  assert.equal(m.period(T, T + m.HOUR), "seg 13:00 às 14:00");
  assert.equal(m.period(T, T + 24 * m.HOUR), "seg 13:00 a ter 13:00");
});

test("answer for one area in plain words", () => {
  const w = m.parseWarnings([raw("PTO", "yellow", ...A), raw("PTO", "orange", ...B, "Neve"), raw("AVR", "red", ...A)]);
  const a = m.areaAnswer(w, ["PTO"], T);
  assert.deepEqual([a.state, a.level, a.title, a.next.map((r) => m.riseText(r, T))], ["on", "yellow", "Aviso amarelo em vigor", ["Laranja: amanhã, a partir das 00:00"]]);
  assert.equal(m.areaAnswer(w, ["PTO"], T + 48 * m.HOUR).title, "Sem avisos em vigor nem previstos");
  const before = m.areaAnswer(w, ["PTO"], T - 3 * m.HOUR);
  assert.deepEqual([before.title, before.next.map((r) => m.riseText(r, T))], ["Sem avisos em vigor", ["Amarelo: hoje, a partir das 12:00", "Laranja: amanhã, a partir das 00:00"]]);
  assert.equal(m.plainClock(T + 12 * m.HOUR, T), "amanhã à 01:00");
  assert.equal(m.listed(["vento", "neve", "chuva"]), "vento, neve e chuva");
  assert.equal(m.plainClock(T + 72 * m.HOUR, T), "quinta às 13:00");
});

test("the whole mainland is named once", () => {
  const mainland = Object.keys(m.AREAS).slice(0, 18);
  assert.equal(m.areaList([...mainland, "MPS"]), "Todo o continente (18 distritos); Porto Santo");
  assert.equal(m.areaList(["PTO", "AVR"]), "Porto; Aveiro");
});

test("time axis is reversible and continuous at now", () => {
  for (const h of [-3, -1, 0, 1, 40, 72]) assert.ok(Math.abs(m.toTime(m.toPos(T + h * m.HOUR, T), T) - T - h * m.HOUR) < 1);
  assert.equal(m.toPos(T, T), m.NOW_POS);
  assert.equal(m.midnights(T).length, 3);
});

test("times are shown in mainland time, summer time included", () => {
  assert.equal(m.fullClock(T), "seg 28, 13:00");
  assert.equal(m.clock(Date.parse("2027-07-01T12:00:00Z")), "13:00");
  assert.equal(m.local(Date.parse("2027-06-30T23:30:00Z")).date, "2027-07-01");
});

test("changes between snapshots", () => {
  const snap = (h, ...w) => ({ t: T + h * m.HOUR, warnings: m.parseWarnings([raw("BJA", "green", ...A), ...w]) });
  const list = m.changes([
    snap(-20, raw("PTO", "yellow", ...A)),
    snap(0, raw("PTO", "orange", ...A), raw("AVR", "yellow", ...B), raw("BRG", "yellow", ...B)),
    snap(1, raw("PTO", "orange", ...A), raw("AVR", "yellow", B[0], "2026-12-29T18:00:00")),
    snap(30),
  ], T - m.HOUR);
  assert.deepEqual(list.map((c) => `${c.areas} ${c.what}`), [
    "PTO,AVR terminou",
    "BRG retirado antes do fim", "AVR período alterado",
    "BRG,AVR novo aviso amarelo", "PTO subiu de amarelo a laranja"]);
});

test("run log gives the last successful warnings check", () => {
  const csv = "fetched_at,dataset,status\n2026-12-28T10:17:00Z,warnings,ok,\"a, b\"\n2026-12-28T11:17:00Z,warnings,error,\n2026-12-28T11:43:00Z,stations,ok,\n";
  assert.deepEqual(m.okRuns(csv), [Date.parse("2026-12-28T10:17:00Z")]);
  assert.deepEqual(m.okRuns("fetched_at,dataset\n"), []);
});

test("past warnings come from the archive, and only when it was checked", () => {
  const h = (n) => T + n * m.HOUR;
  const snaps = [{ t: h(0), warnings: ["a"] }, { t: h(2), warnings: [] }];
  const runs = [h(0), h(1), h(2), h(8)];
  assert.deepEqual(m.archivedAt(snaps, runs, h(1.5)), { warnings: ["a"], checked: h(1) });
  assert.deepEqual(m.archivedAt(snaps, runs, h(2.5)), { warnings: [], checked: h(2) });
  assert.equal(m.archivedAt(snaps, runs, h(-1)), null); // before the archive
  assert.equal(m.archivedAt(snaps, runs, h(6)), null); // no check for 4 h
});

test("station colours use fixed classes and no data has no colour", () => {
  for (const s of Object.values(m.SCALES)) assert.equal(s.colors.length, s.from.length + 1);
  const { temp, rain } = m.SCALES;
  assert.equal(m.colorOf(temp, -3), temp.colors[0]);
  assert.equal(m.colorOf(temp, 0), temp.colors[1]);
  assert.equal(m.colorOf(temp, 41), temp.colors.at(-1));
  assert.equal(m.colorOf(rain, 0), rain.colors[0]);
  assert.equal(m.colorOf(rain, null), null);
});

test("stations: latest record, no-data value and gaps", () => {
  const f = (time, temp) => ({ geometry: { coordinates: [-8.6, 41.2] }, properties: { idEstacao: 1, localEstacao: "Porto",
    time, temperatura: temp, humidade: 80, intensidadeVentoKM: 5, idDireccVento: 9, precAcumulada: 0, pressao: -99 } });
  const s = m.parseStations({ features: [f("2026-12-28T12:00:00", 12), f("2026-12-28T11:00:00", 9)] }).get("1");
  assert.deepEqual([s.temp, s.press, m.windDir(s.dir)], [12, null, "N"]);
  const at = (time) => m.recordAt(s, Date.parse(`2026-12-28T${time}Z`))?.temp;
  assert.deepEqual([at("11:30:00"), at("12:30:00"), at("10:30:00"), at("15:00:00")], [9, 12, undefined, undefined]);
  assert.deepEqual(m.series({ "2026-12-28T12:00": { 1: null }, "2026-12-28T11:00": { 1: { temperatura: 9 } } }, "1").map((x) => x.temp), [9, null]);
});

test("area outlines: all 25, and known towns fall in the right one", () => {
  const { features } = JSON.parse(readFileSync(new URL("../site/data/areas.json", import.meta.url), "utf8"));
  assert.deepEqual(features.map((f) => f.properties.code).sort(), Object.keys(m.AREAS).sort());
  for (const [code, lon, lat] of [["AVR", -8.6535, 40.6413], ["LSB", -9.1286, 38.766], ["FAR", -7.9331, 37.0146],
    ["BGC", -6.7606, 41.8076], ["MCS", -16.9084, 32.6485], ["MRM", -16.9427, 32.7596], ["MCN", -17.0445, 32.8], ["MPS", -16.34, 33.07],
    ["AOR", -25.6677, 37.7415], ["ACE", -27.22, 38.67], ["AOC", -31.13, 39.45]]) {
    assert.equal(m.areaAt([lon, lat], features), code);
  }
});

test("minus has the width of plus, zero has no sign and columns keep their decimals", () => {
  assert.deepEqual([m.fmt(-0.5), m.fmt(-0.04), m.fmt(0), m.fmt(13), m.fmt(null)], ["−0,5", "0", "0", "13", "–"]);
  assert.deepEqual([m.fmtColumn(13), m.fmtColumn(-0.04), m.fmtColumn(12.26), m.fmtColumn(7, 0), m.fmtColumn("")], ["13,0", "0,0", "12,3", "7", "–"]);
});

test("the headline names each rise in level, in order", () => {
  const w = (level, h, area = "PTO") => ({ area, type: "Agitação Marítima", level, start: T + h * m.HOUR, end: T + (h + 6) * m.HOUR });
  const say = (list, from) => m.rises(list, T, from).map((r) => m.riseText(r, T));
  assert.deepEqual(say([w("orange", 20), w("yellow", 14), w("yellow", 26)]), ["Amarelo: amanhã, a partir das 03:00", "Laranja: amanhã, a partir das 09:00"]);
  assert.deepEqual(say([w("yellow", 12), w("orange", 12), w("red", 40)]), ["Laranja: amanhã, a partir da 01:00", "Vermelho: quarta, a partir das 05:00"]);
  assert.deepEqual(say([w("yellow", 14), w("orange", 20)], 1), ["Laranja: amanhã, a partir das 09:00"]);
  assert.deepEqual(say([w("yellow", 14)], 2), []);
});

test("outerLines keeps the outline and drops the sides shared by two areas", () => {
  const area = (r) => ({ geometry: { type: "Polygon", coordinates: [r] } });
  const lines = m.outerLines([area([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), area([[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]])]);
  assert.equal(lines.reduce((n, l) => n + l.length - 1, 0), 6);
  assert.ok(!lines.some((l) => l.some((p, i) => i && p[0] === 1 && l[i - 1][0] === 1)));
});
