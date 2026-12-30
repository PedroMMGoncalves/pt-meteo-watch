// Offline tests of the radar composite: projection, file list, header and classes.
import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { classOf, frameAt, HEIGHT, levels, mainland, NONE, parseList, project, rainIn } = await import("../site/js/radar.js");

test("projection matches PROJ and the corner of the composite", () => {
  for (const [lon, lat, x, y] of [[-9.14, 38.72, 289558.9, 3686741.96], [20, 60, 2506362.87, 1502963.13], [-10.4345768386404, 31.7462153182675, 0, HEIGHT]]) {
    const [a, b] = project(lon, lat);
    assert.ok(Math.abs(a - x) < 0.1 && Math.abs(b - y) < 0.1, `${lon} ${lat}`);
  }
});

test("only rain rate images are listed, and the last one before the time is used", () => {
  const key = (t, what) => `<Key>2026/12/29/OPERA/COMP/OPERA@20261229T${t}@0@${what}</Key>`;
  const list = parseList(key("1230", "RATE.h5") + key("1230", "RATE.tiff") + key("1230", "DBZH.tiff") + key("1245", "RATE.tiff"));
  assert.deepEqual(list.map((f) => new Date(f.t).toISOString().slice(11, 16)), ["12:30", "12:45"]);
  const at = (t) => frameAt(list, Date.parse(`2026-12-29T${t}Z`));
  assert.deepEqual([at("12:44"), at("13:00"), at("13:20"), at("12:00")], [list[0], list[1], null, null]);
  assert.equal(frameAt(null, 0), null);
});

test("no radar, no rain and rain are different", () => {
  assert.deepEqual([-9999000, NaN, 0, 0.05, 0.1, 3, 200].map(classOf), [NONE, 0, 0, 0, 1, 3, 6]);
});

test("the header gives the tiles of each level, and another format is refused", () => {
  const tags = [[256, 1024], [257, 512], [258, 32], [259, 8], [277, 2], [284, 1], [322, 512], [324, [900, 950]], [325, [50, 60]], [339, 3]];
  const make = (change = {}) => {
    const v = new DataView(new ArrayBuffer(400));
    v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
    tags.forEach(([id, value], i) => {
      const p = 10 + i * 12, list = [change[id] ?? value].flat();
      v.setUint16(p, id, true); v.setUint16(p + 2, 4, true); v.setUint32(p + 4, list.length, true);
      if (list.length > 1) { v.setUint32(p + 8, 200 + i * 8, true); list.forEach((x, k) => v.setUint32(200 + i * 8 + 4 * k, x, true)); } else v.setUint32(p + 8, list[0], true);
    });
    return v.buffer;
  };
  assert.deepEqual(levels(make()), [{ w: 1024, h: 512, tile: 512, bands: 2, offsets: [900, 950], sizes: [50, 60] }]);
  assert.throws(() => levels(make({ 259: 5 })));
});

test("the radars of the mainland in the composite are counted", () => {
  const count = (text) => mainland(new TextEncoder().encode(text));
  assert.equal(count("nodes: 'esahr','ptfar','ptflr','ptsmg'"), 1);
  assert.equal(count("'ptfar','ptlis','ptlis','ptxxx'"), 3);
  assert.equal(count("'esahr'"), 0);
});

test("rain is told by area, and places without radar are not dry", () => {
  const classes = Int8Array.from([0, 0, 1, 3, 0, 2, NONE, NONE]);
  const r = rainIn(classes, [["A", [0, 1]], ["B", [2, 3]], ["C", [4, 5]], ["D", [6, 7]]]);
  assert.deepEqual(r, { wet: [{ code: "B", share: 1 }, { code: "C", share: 0.5 }], hidden: 0.25 });
  assert.deepEqual(rainIn(classes, [["D", [6, 7]]]), { wet: [], hidden: 1 });
});
