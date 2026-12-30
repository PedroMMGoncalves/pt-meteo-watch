import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const hz = await import("../site/js/hazards.js");
const { peopleOf } = await import("../site/js/event.js");
const { noticesHtml } = await import("../site/js/panel.js");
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
test("notices: the newest first, only addresses of ANEPC, titles escaped", () => {
  const n = (date, title, url = "https://prociv.gov.pt/x/") => ({ date, title, url });
  const html = noticesHtml({ read_at: "2026-12-30T04:00Z", notices: [n("2026-11-01", "antigo"), n("2026-12-18", "<b>novo"), n("2026-12-20", "outro", "https://example.org/")] }, T + 2 * H);
  assert.ok(html.indexOf("&lt;b&gt;novo") < html.indexOf("antigo") && !html.includes("example.org"));
  assert.match(noticesHtml(null, T), /Não foi possível/);
  assert.match(noticesHtml({ read_at: "2026-12-28T04:00Z", notices: [] }, T), /mais de um dia/);
});
