// Offline tests of the wind on the sea and of the images that need the sun.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { classOf, cycles, LAYERS, merge, SCALE } = await import("../site/js/seawind.js");
const { frameAt, frames, PRODUCTS, sunny } = await import("../site/js/satellite.js");
const at = (s) => Date.parse(`2026-12-${s}:00Z`), clock = (t) => new Date(t).toISOString().slice(8, 16);

test("colours of EUMETSAT give the class of their speed", () => {
  // middle of each Beaufort class, in m/s
  const list = [[0.2, 255, 255, 255], [1, 0xae, 0xf1, 0xf9], [2.5, 0x96, 0xf7, 0xdc], [4.5, 0x96, 0xf7, 0xb4], [6.5, 0x6f, 0xf4, 0x6f], [9, 0x73, 0xed, 0x12], [12, 0xa4, 0xed, 0x12], [15, 0xda, 0xed, 0x12], [19, 0xed, 0xc2, 0x12], [22, 0xed, 0x8f, 0x12], [26, 0xed, 0x63, 0x12], [30, 0xed, 0x29, 0x12], [35, 0xd7, 0x0f, 0x2b]];
  for (const [speed, ...c] of list) assert.equal(classOf(...c), SCALE.from.filter((v) => speed * 3.6 >= v).length, `${speed} m/s`);
});

test("the passes that saw the mainland and its sea, newest cycle first", () => {
  const box = [[28, -40], [48, 2]], latest = [at("30T13:54"), at("30T14:15")];
  const [morning, night] = cycles(latest, box, at("30T19:00"));
  for (const t of ["30T10:34", "30T08:54", "30T12:14"]) assert.ok(morning.some((p) => p.layer === LAYERS[0] && clock(p.t) === t), t);
  for (const t of ["29T21:14", "29T22:54"]) assert.ok(night.some((p) => clock(p.t) === t), t);
  assert.ok(morning.every((p) => p.t >= at("30T06:00")) && morning.length <= 10);
  // While most of the morning is not in, the night before is the newest cycle.
  assert.ok(cycles([at("30T07:14"), at("30T07:35")], box, at("30T11:00"))[0].every((p) => p.t < at("30T04:00")));
});

test("an older orbit does not draw over a newer one", () => {
  const w = 28, h = 14, px = (list) => { const d = new Uint8ClampedArray(w * h * 4); for (const [x, c] of list) d.set([...c, 255], x * 4); return d; };
  const out = new Uint8ClampedArray(w * h * 4), taken = new Set();
  assert.equal(merge(out, px([[2, [255, 255, 255]]]), taken, w, h), true);
  merge(out, px([[5, [0xd7, 0x0f, 0x2b]], [20, [0xd7, 0x0f, 0x2b]]]), taken, w, h);
  assert.deepEqual([out[2 * 4 + 3], out[5 * 4 + 3], out[20 * 4 + 3]], [255, 0, 255]);
  assert.equal(merge(out, px([]), taken, w, h), false);
});

test("at night the snow shows the last image with sun", () => {
  assert.deepEqual([sunny(at("30T19:00")), sunny(at("30T08:00")), sunny(at("30T12:00"))].map(clock), ["30T14:00", "29T14:00", "30T12:00"]);
  assert.equal(clock(frameAt("snow", at("30T19:00"), at("30T14:00"))), "30T14:00");
  assert.equal(frames("snow", at("30T19:00"), at("30T14:00")).length, 1);
  assert.equal(frames("geocolour", at("30T19:00"), at("30T18:30")).length, 16);
});

test("the daily check looks at every image of the page", () => {
  const script = readFileSync(new URL("../scripts/content.py", import.meta.url), "utf8");
  for (const layer of [...Object.values(PRODUCTS).flatMap((p) => p.layers), ...LAYERS]) assert.ok(script.includes(`"${layer}"`), layer);
});
