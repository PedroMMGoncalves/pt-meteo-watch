import assert from "node:assert/strict";
import test from "node:test";
globalThis.window ??= { innerWidth: 1000 };
globalThis.devicePixelRatio ??= 1;
const se = await import("../site/js/season.js"), { route } = await import("../site/js/episodes.js"), { rareHtml } = await import("../site/js/rank.js");

const row = { id: "snirh-1", season: 2026, to: "2026-12-31", missing: 0, total: 280, p25: 182, median: 200, p75: 237, rank: 3, years: 21, since: 2002, driest: 2017, driest_total: 99, wettest: 2006, wettest_total: 403, left_out: 0, doubt: "" };
const curve = Array.from({ length: 365 }, (_, i) => ({ day: "", total: i < 92 ? i * 3 : null, p25: i, median: i * 1.5, p75: i * 2, driest: i * 0.5, wettest: i * 4 }));
const stations = [{ id: "snirh-1", name: "Ladoeiro <b>", area: "CBO" }, { id: "snirh-2", name: "Serpa", area: "BJA" }];

test("place from the nearest end", () => {
  assert.equal(se.placeText(row), "3.º mais chuvoso de 21");
  assert.equal(se.placeText({ rank: 21, years: 21 }), "1.º mais seco de 21");
  assert.equal(se.placeText({ rank: null, years: 21 }), "–");
});
test("section of one station", () => {
  const html = se.sectionHtml(row, curve);
  assert.match(html, /280(,0)?\u00a0mm/);
  assert.match(html, /140 % deste valor/);
  assert.match(html, /Compara 20 épocas desta estação, desde 2002\/03/);
  assert.match(html, /2026\/27/);
  assert.doesNotMatch(html, /NaN|undefined|null|Total duvidoso/);
  assert.equal(se.sectionHtml(undefined, curve) + se.sectionHtml(row, null), "");
});
test("missing days make a lower limit, and a doubtful total has no place", () => {
  assert.match(se.sectionHtml({ ...row, missing: 3 }, curve), /≥\u00a0280.*faltam 3 dias/s);
  const html = se.sectionHtml({ ...row, doubt: "low", rank: null }, curve);
  assert.match(html, /Total duvidoso.*entupido/s);
  assert.doesNotMatch(html, /Lugar</);
});
test("table: names are escaped and doubtful stations go last and do not count", () => {
  const html = se.listHtml([{ ...row, id: "snirh-2", total: 900, doubt: "high", rank: null }, row, { ...row, id: "snirh-9" }], stations);
  assert.match(html, /1 de 1 estações acima do habitual/);
  assert.ok(html.indexOf("Ladoeiro") < html.indexOf("Serpa") && !html.includes("<b>"));
  assert.match(se.listHtml([], stations), /Nenhuma estação/);
  assert.equal(route("#epoca").view, "season");
});
test("rare rain of some days", () => {
  const html = rareHtml([{ id: "snirh-1", days: 3, from: "2026-12-15", to: "2026-12-17", value: 120, level: 10, limit: 110 }], stations);
  assert.match(html, /15 dez a 17 dez.*120.*1 em 10 ou menos \(110 mm\)/s);
  assert.match(rareHtml([], stations), /nenhuma estação/);
  assert.equal(rareHtml(null, stations), "");
});
