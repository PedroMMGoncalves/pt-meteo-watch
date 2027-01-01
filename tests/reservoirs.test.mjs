import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
globalThis.window ??= { innerWidth: 1000 };
globalThis.devicePixelRatio ??= 1;
const rv = await import("../site/js/reservoirs.js"), { route } = await import("../site/js/episodes.js"), { AREAS } = await import("../site/js/model.js");

const NOW = Date.parse("2027-01-01T12:00:00Z"), usual = Array.from({ length: 12 }, (_, i) => [30000 + i, 40000, 50000 + i]);
const list = ["1", "2", "3", "4", "5"].map((uid) => ({ uid, name: `Nome ${uid} <b>`, river: "Rio <i>", area: "BJA", at: [38, -8], since: 1990, max: 100000, usual: uid === "2" ? null : usual }));
const csv = "uid,date,volume,before_date,before\n1,2026-12-31,60000,2026-12-24,55500\n2,2026-12-28,20000,,\n3,2026-12-31,900000,2026-12-24,40000\n4,2026-10-01,40000,,\n";
const rows = rv.join(list, csv, NOW);

test("volume against the maximum and the usual values of the month", () => {
  const [a, b] = rows;
  assert.deepEqual([a.pct, a.state, a.change, a.days, a.usual[2]], [60, "above", 4500, 7, 50011]);
  assert.deepEqual([b.pct, b.state, b.change, b.days], [20, null, null, null]);
  assert.equal(rv.words(a)[0], "60\u00a0%");
  assert.match(rv.words(a)[1], /^60\u00a0hm³ em 31\/12, \+4,5\d?\u00a0hm³ em 7 dias\. Acima do habitual$|^60,0\u00a0hm³ em 31\/12, \+4,50\u00a0hm³ em 7 dias\. Acima do habitual$/);
});
test("an impossible value is shown as doubtful, and an old or missing one is not shown", () => {
  assert.equal(rows[2].doubt, true);
  assert.equal(rows[2].pct, null);
  assert.match(rv.words(rows[2])[1], /a confirmar/);
  assert.deepEqual([rows[3].volume, rows[4].volume], [null, null]);
});
test("table and tips have no raw HTML of the source", () => {
  for (const html of [rv.listHtml(rows), ...rows.map(rv.tip)]) {
    assert.doesNotMatch(html, /Nome \d <b>|Rio <i>|NaN|undefined|null/);
  }
  assert.match(rv.listHtml(rows), /1 acima do habitual, 0 dentro e 0 abaixo/);
  assert.match(rv.listHtml(rows), /2 albufeiras não têm valor/);
  assert.match(rv.listHtml([]), /Sem valores/);
});
test("the list of the site is complete", () => {
  const file = JSON.parse(fs.readFileSync(new URL("../site/data/reservoirs.json", import.meta.url), "utf8"));
  assert.ok(file.length > 70);
  for (const r of file) {
    assert.ok(/^\d+$/.test(r.uid) && r.name && r.area in AREAS && r.max > 0 && r.at[0] > 36.9 && r.at[0] < 42.2, r.name);
    for (const [a, b, c] of r.usual ?? []) assert.ok(a > 0 && a <= b && b <= c && c <= r.max, r.name);
  }
});
test("on the map the larger ones come first and do not cover each other", () => {
  const at = { a: { x: 0, y: 0 }, b: { x: 30, y: 10 }, c: { x: 30, y: 40 } }, three = [{ uid: "b", max: 1 }, { uid: "c", max: 2 }, { uid: "a", max: 9 }];
  assert.deepEqual(rv.apart(three, (r) => at[r.uid]).map((r) => r.uid), ["a", "c"]);
});
test("route", () => assert.equal(route("#albufeiras").view, "dams"));
