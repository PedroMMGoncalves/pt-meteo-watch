import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const hz = await import("../site/js/hazards.js");
const { peopleOf } = await import("../site/js/event.js");
const { noticesHtml, noOccurrences, noFireIndex } = await import("../site/js/panel.js");
const T = Date.parse("2026-12-30T03:00Z"), H = 3600e3;
const file = (towns) => hz.parseGround({ read_at: "2026-12-30T04:00Z", from: "2026-12-30T03:00Z", step: 3, fallen_to: "2026-12-29", burnt_since: "2025-12-29", towns });
const town = (v, more = {}) => ({ rain: Array(33).fill(v), d7: 60, n7: 7, d30: 90, n30: 21, ...more });

test("rain of the 24 h after the chosen time, and nothing outside the forecast", () => {
  const g = file({ 1010: { ...town(0), rain: Array.from({ length: 33 }, (_, i) => i) } });
  assert.equal(hz.groundAt(g, T + H, T + H).rain.get("1010"), 28); // 0 to 7
  assert.equal(hz.groundAt(g, T + 3 * H, T).rain.get("1010"), 36); // 1 to 8
  assert.equal(hz.groundAt(g, T + 72 * H, T).rain.get("1010"), 220);
  assert.equal(hz.groundAt(g, T - H, T), null);
  assert.equal(hz.groundAt(g, T + 90 * H, T), null);
  assert.equal(hz.groundAt(g, T + 20 * H, T + 20 * H), null); // file too old
});
test("a municipality without a value is left out, not shown as dry", () => {
  const rain = Array(33).fill(5); rain[2] = null;
  assert.deepEqual([...hz.groundAt(file({ 1010: { ...town(1), rain }, 1009: town(1) }), T, T).rain.keys()], ["1009"]);
});
test("wet ground needs rain that is known and not doubtful", () => {
  assert.equal(hz.isWet(town(0)), true);
  assert.equal(hz.isWet(town(0, { x7: 1 })), false);
  assert.equal(hz.isWet(town(0, { n7: 3 })), false);
  assert.equal(hz.isWet({ rain: [] }), false);
});
test("the list joins rain to come with wet or burnt ground, the most rain first", () => {
  const g = file({ a: town(3), b: town(5, { d7: 0, burnt: 300 }), c: town(9, { d7: 0 }), d: town(1) });
  assert.deepEqual(hz.together(g, hz.groundAt(g, T, T)).map(([k]) => k), ["b", "a"]);
});
test("doubtful and short sums are said", () => {
  const text = hz.groundText(town(0, { x30: 1, burnt: 1234 }), undefined).join("|");
  assert.match(text, /24 h: sem valor/); assert.match(text, /90 mm \(21 dias com dados\), valor duvidoso/); assert.match(text, /1.?234 ha/);
});
test("residents are only added up when all the municipalities are known", () => {
  const rows = [{ code: "1", residents: "10", year: "2025" }, { code: "2", residents: "5", year: "2025" }];
  assert.deepEqual(peopleOf(rows, ["1", "2"]), { count: 15, year: "2025" });
  assert.equal(peopleOf(rows, ["1", "3"]), null);
  assert.equal(peopleOf(null, ["1"]), null);
});
test("notices: the newest first, only addresses of the service, titles escaped", () => {
  const n = (date, title, url = "https://prociv.gov.pt/x/") => ({ date, title, url });
  const c = { read_at: "2026-12-30T04:00Z", notices: [n("2026-11-01", "antigo"), n("2026-12-18", "<b>novo"), n("2026-12-20", "outro", "https://example.org/"), n("2026-07-01", "passado")] };
  const html = noticesHtml({ c }, T + 2 * H, "c");
  assert.ok(html.indexOf("&lt;b&gt;novo") < html.indexOf("antigo") && !html.includes("example.org") && !html.includes("passado"));
  assert.match(noticesHtml({}, T, "a"), /Não foi possível/);
  assert.match(noticesHtml({ c: { read_at: "2026-12-28T04:00Z", notices: [] } }, T, "c"), /mais de um dia/);
  const m = { read_at: "2026-12-30T04:00Z", notices: [n("2025-10-03", "ano passado", "https://procivmadeira.pt/x/")] };
  const sc = { read_at: "2026-12-30T04:00Z", notices: [n("2026-12-29", "Aviso 15", "https://www.cm-santacruz.pt/y"), n("2026-11-10", "Aviso 14", "https://www.cm-santacruz.pt/x"), n("2026-12-29", "outro", "https://example.org/")] };
  const mad = noticesHtml({ m, "m-santacruz": sc, "m-funchal": m }, T, "m");
  assert.ok(mad.indexOf("Aviso 15") < mad.indexOf("Anteriores (1)") && mad.indexOf("Anteriores (1)") < mad.indexOf("Aviso 14") && !mad.includes("example.org") && !mad.includes("ano passado"));
  assert.match(mad, /Câmara de Santa Cruz\. Publicado a 29\/12\/2026/);
  assert.match(mad, /Não foi possível ler: Câmara do Porto Santo/);
  assert.equal(mad.match(/<li><a href="https:[^"]+">[^<]+<\/a><\/li>/g).length, 11);
  assert.match(noticesHtml({ m }, T, "m"), /Nenhum aviso publicado nos últimos 7 dias nas páginas lidas/);
  const az = (k) => n("2026-12-28", `Comunicado ${k}`, "https://www.prociv.azores.gov.pt/alertas/x"), day = noticesHtml({ a: { read_at: "2026-12-30T04:00Z", notices: [az(47), az(46)] } }, T, "a");
  assert.ok(day.indexOf("Comunicado 47") < day.indexOf("Comunicado 46")); // same day: the order of the source
  const all = noticesHtml({ c, m, a: null }, T);
  assert.ok(["ANEPC", "Açores", "Madeira", "novo", "Nenhum aviso", "Não foi possível"].every((x) => all.includes(x)));
});
test("the islands: no data is not said as no occurrences", () => {
  for (const r of ["a", "m"]) assert.match(noOccurrences(r), /Sem dados públicos.*Isto não significa/);
  assert.match(noFireIndex("m"), /rcm\.md/);
  assert.doesNotMatch(noFireIndex("a"), /rcm\.md/);
});
