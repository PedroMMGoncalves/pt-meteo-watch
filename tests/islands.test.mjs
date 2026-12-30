// Offline tests of the radars of the islands: names, search of the newest image, classes, coverage.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { candidates, classOf, coverage, radarsIn, reached, SAMPLES, store, url } = await import("../site/js/islands.js");
const MIN = 60e3, at = (s) => Date.parse(`2026-12-29T${s}Z`), clock = (t) => new Date(t).toISOString().slice(11, 16);

test("names are in UTC, every 5 min, from the newest that can be published", () => {
  assert.match(url("azo", at("12:40")), /\/azo\/pcr_azo-2026-12-29T1240\.png$/);
  assert.match(url("pst", at("00:05")), /\/mad\/pcr_pst-2026-12-29T0005\.png$/);
  assert.deepEqual(candidates(at("12:47"), 15 * MIN, at("12:47")).map(clock), ["12:40", "12:35"]);
  assert.deepEqual(candidates(at("12:47"), 15 * MIN, at("14:00")).map(clock), ["12:45", "12:40", "12:35"]);
  assert.deepEqual([radarsIn("a"), radarsIn("m"), radarsIn("p"), radarsIn("c")], [["azo"], ["pst"], ["por", "azo", "pst"], ["por"]]);
  assert.match(url("por", at("18:45")), /\/por\/pcr-2026-12-29T1845\.png$/);
});

test("the search stops at the first image, is bounded and remembers what failed", async () => {
  const asked = [], there = new Set([url("azo", at("12:40"))]);
  const s = store(async (u) => { asked.push(u); if (!there.has(u)) throw new Error(); });
  const now = at("13:20"), age = 90 * MIN;
  assert.equal(s.pending("azo", now, age, now), true);
  assert.equal((await s.find("azo", now, age, now)).t, at("12:40"));
  assert.equal(asked.length, 9); // three at a time, from 13:15
  assert.deepEqual([s.pending("azo", now, age, now), s.due("azo", now, age, now)], [false, false]);
  await s.find("azo", now, age, now);
  assert.equal(asked.length, 9);
  // Five minutes later the recent names, which may only be late, and the new one are asked for.
  const later = now + 5 * MIN;
  there.add(url("azo", at("13:10")));
  assert.equal(s.due("azo", later, age, later), true);
  assert.equal((await s.find("azo", later, age, later)).t, at("13:10"));
  assert.equal(asked.length, 12);
  // Nothing at all: 12 names at most.
  asked.length = 0;
  assert.equal(await s.find("pst", now, age, now), null);
  assert.ok(asked.length <= 12);
  assert.equal(s.at("azo", at("13:41"), 30 * MIN, at("15:00")), null);
});

test("two searches at the same time ask for each image once", async () => {
  const asked = [], s = store(async (u) => { asked.push(u); });
  await Promise.all([s.find("azo", at("12:00"), 30 * MIN, at("13:00")), s.all("azo", [at("11:50"), at("12:00")], at("13:00"))]);
  assert.equal(new Set(asked).size, asked.length);
});

test("colours of IPMA get the class of their rain rate", () => {
  // Steps of the scale of IPMA (15 lines for each interval), with the rain rate in the middle.
  const scale = [[0.05, 0, 64, 253], [0.09, 0, 175, 209], [0.11, 0, 198, 198], [0.3, 0, 184, 186], [0.48, 0, 169, 173], [0.51, 0, 167, 170], [0.89, 0, 136, 109], [1.6, 0, 142, 71], [2.1, 0, 151, 54],
    [2.6, 0, 162, 50], [3.6, 0, 185, 41], [4.6, 0, 204, 30], [5.1, 0, 214, 22], [5.7, 0, 223, 15], [6.5, 10, 238, 17], [7.2, 21, 245, 25], [7.8, 35, 253, 33], [8.4, 88, 255, 34], [9.3, 187, 255, 32], [9.8, 232, 251, 25],
    [10.4, 255, 255, 30], [14, 255, 243, 16], [20, 255, 230, 1], [25, 255, 211, 0], [29.9, 255, 188, 0], [33, 255, 177, 0], [41, 255, 146, 0], [55, 249, 98, 2], [66, 244, 29, 0], [80, 219, 8, 24], [105, 198, 1, 62], [130, 207, 2, 77], [150, 246, 12, 142], [180, 228, 0, 177], [300, 255, 0, 255]];
  for (const [rate, ...c] of scale) assert.equal(classOf(...c), [0.1, 0.5, 2, 5, 10, 30].filter((x) => rate >= x).length, `${rate} mm/h`);
  assert.equal(classOf(0, 0, 0), null);
  assert.deepEqual(new Set(SAMPLES.map((c) => classOf(...c))), new Set([null, 0, 1, 2, 3, 4, 5, 6]));
});

test("the limit of the coverage leaves out what another radar covers", () => {
  const [circle] = coverage("pst");
  assert.equal(coverage("pst").length, 1);
  assert.deepEqual(circle[0].map((v) => Math.round(v * 10) / 10), [35.8, -16.3]);
  const points = coverage("azo").flat();
  assert.ok(points.length < 3 * 181 && !points.some(([lat, lon]) => Math.abs(lat - 38.7) < 0.5 && lon > -30 && lon < -25));
});

test("the image of IPMA replaces the European one where its radars reach", () => {
  const box = [[34, -14], [44, -4]], mask = reached("por", box, 100, 100), merc = (l) => Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360));
  const inside = (lat, lon) => mask[Math.floor(((merc(44) - merc(lat)) / (merc(44) - merc(34))) * 100) * 100 + Math.floor(((lon + 14) / 10) * 100)];
  assert.deepEqual([[41.15, -8.6], [38.7, -9.1], [37, -7.9], [41.8, -6.7]].map((p) => inside(...p)), [1, 1, 1, 1]); // Porto, Lisboa, Faro, Bragança
  assert.deepEqual([inside(43.5, -4.5), inside(40, -13.5)], [0, 0]);
});
