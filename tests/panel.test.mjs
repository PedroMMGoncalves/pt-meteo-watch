import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fromLink, HOUR, toLink } from "../site/js/model.js";
import * as pl from "../site/js/place.js";

globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const pn = await import("../site/js/panel.js");

const towns = JSON.parse(readFileSync(new URL("../site/data/towns.json", import.meta.url), "utf8"));
const T = Date.parse("2026-12-29T23:00Z");
const w = (area, level, from, to, type = "Agitação Marítima") => ({ area, type, level, start: T + from * HOUR, end: T + to * HOUR, text: "" });

test("the three steps of a place agree with each other", () => {
  const leiria = pl.ofTown("1009", towns);
  assert.deepEqual(leiria, { region: "c", group: "Leiria", town: "1009" });
  assert.equal(pl.nameOf(leiria, towns), "Leiria, município");
  assert.deepEqual(pl.areasOf(leiria, towns), ["LRA"]);
  assert.deepEqual(pl.clean({ region: "a", group: "Leiria", town: "1009" }, towns), { region: "a", group: "", town: "" });
  assert.deepEqual(pl.clean(null, towns), pl.NONE);
  assert.equal(pl.areasOf(pl.NONE, towns), null);
  assert.equal(pl.areasOf({ region: "c", group: "", town: "" }, towns).length, 18);
  assert.equal(pl.areasOf({ region: "m", group: "Ilha da Madeira", town: "" }, towns).length, 3);
});

test("the area kept by the previous version becomes a place", () => {
  assert.deepEqual(pl.ofArea("LRA", towns), { region: "c", group: "Leiria", town: "" });
  assert.deepEqual(pl.ofArea("ACE", towns), { region: "a", group: "", town: "" }); // five islands
  assert.equal(pl.ofArea("", towns), null);
  assert.equal(pl.ofTown("", towns), null);
});

test("every municipality can be reached in three steps", () => {
  let count = 0;
  for (const region of ["c", "a", "m"]) for (const group of pl.groupsIn(towns, region)) count += pl.options({ region, group, town: "" }, towns).town.match(/<option/g).length - 1;
  assert.equal(count, 308);
});

test("areas with the same levels and times share a row, by phenomenon", () => {
  const list = [w("LRA", "yellow", 34, 37), w("LRA", "orange", 37, 58), w("LSB", "orange", 37, 58), w("LSB", "yellow", 34, 37), w("STB", "yellow", 37, 67), w("GDA", "yellow", -2, 4, "Neve")];
  const [snow, sea] = pn.phenomena(list, T);
  assert.equal(snow.type, "Neve"); // in force comes first
  assert.deepEqual(sea.rows.map((r) => r.areas), [["LRA", "LSB"], ["STB"]]);
  assert.equal(sea.rows[0].state, "future");
  assert.equal(pn.stepsText(sea.rows[0].steps), "Amarelo: qui 09:00 às 12:00. Laranja: qui 12:00 a sex 09:00");
  assert.equal(pn.stepsText([w("LRA", "yellow", 0, 1), w("LRA", "yellow", 5, 6)]), "Amarelo: ter 23:00 a qua 00:00. Amarelo: qua 04:00 às 05:00");
});

test("the summary never takes unknown warnings for none", () => {
  assert.match(pn.summaryHtml({ warnings: null, now: T, failed: true }), /Indisponíveis/);
  assert.match(pn.summaryHtml({ warnings: null, now: T }), /A ler…/);
  assert.match(pn.summaryHtml({ warnings: [], now: T }), /Nenhum/);
  assert.equal(pn.warningText([w("LRA", "yellow", 34, 37), w("LRA", "orange", 37, 58)], T), "Mar: amarelo e laranja previstos");
});

test("fire risk of several municipalities is the highest class", () => {
  const days = [{ date: "2026-12-29", values: new Map([["1009", 1], ["1010", 3]]) }];
  assert.equal(pn.fireText(days, T, [{ code: "1009" }, { code: "1010" }]), "Elevado, em 1 de 2 municípios");
  assert.equal(pn.fireText(days, T, [{ code: "1009" }]), "Reduzido");
  assert.equal(pn.fireText(null, T, [{ code: "1009" }]), "");
  const two = [{ code: "1009", name: "Leiria" }, { code: "1010", name: "Marinha Grande" }], one = pn.fireDay(days, T, two);
  assert.equal(one.value.replaceAll("\u00a0", " "), "Reduzido em 1 município, Elevado em 1");
  assert.match(one.note, /^Elevado: (Leiria|Marinha Grande)\.$/);
  assert.equal(pn.fireDay(days, T, two, 0).note, "");
  assert.deepEqual(pn.fireDay(days, T, two.slice(0, 1)), { value: "Reduzido", note: "" });
  assert.equal(pn.fireDay(null, T, two), null);
});

test("a link keeps the open tab", () => {
  const hash = toLink({ main: "c", product: "ir", dots: "off", tab: "mar", t: null });
  assert.equal(fromLink(`#${hash}`, { ir: {} }, T, {}, {}, pn.TABS).tab, "mar");
  assert.equal(fromLink("#painel=outro", {}, T, {}, {}, pn.TABS).tab, undefined);
});

test("text from a source is never read as HTML", async () => {
  const { fmt } = await import("../site/js/model.js");
  assert.equal(fmt("<img src=x onerror=alert(1)>"), "–");
  assert.equal(fmt(undefined), "–");
  assert.equal(fmt(1.25), "1,3");
  const bad = [{ type: "<img src=x onerror=1>", level: "yellow", start: 0, end: 10, area: "LRA" }];
  assert.doesNotMatch(pn.warningText(bad, 5), /<img/);
});

test("areas with the same warnings share a row, except those of the reader", () => {
  const w = (level, start) => ({ type: "Agitação Marítima", level, start, end: start + 5 }), rows = [{ area: "VCT", warnings: [w("yellow", 1)] }, { area: "BRG", warnings: [w("yellow", 1)] }, { area: "PTO", warnings: [w("orange", 1)] }];
  assert.deepEqual(pn.together(rows).map((g) => g.rows.map((r) => r.area)), [["VCT", "BRG"], ["PTO"]]);
  assert.deepEqual(pn.together(rows, ["BRG"]).map((g) => g.rows.length), [1, 1, 1]);
});

test("the small charts leave out missing hours and impossible values", () => {
  const H = 3600e3, now = 100 * H, rows = (f) => Array.from({ length: 24 }, (_, i) => ({ t: now - i * H, temp: 10, rain: 0, wind: 5, ...f(i) }));
  const list = [{ id: "a", rows: rows((i) => (i === 3 ? { wind: null, temp: 99 } : { rain: i === 5 ? 2 : 0 })) }, { id: "b", rows: rows(() => ({ temp: 4 })) }], top = { rain: [{ id: "a" }], wind: [{ id: "a" }] };
  const s = pn.sparks(list, top, now);
  assert.equal((s.rain.match(/<rect/g) ?? []).length, 1);
  assert.equal((s.wind.match(/M/g) ?? []).length, 2); // the line breaks at the gap
  assert.doesNotMatch(s.temp, /NaN/);
  assert.deepEqual(Object.keys(pn.sparks([], { rain: [], wind: [] }, now)), []);
});
