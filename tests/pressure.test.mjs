// Offline tests of the pressure file and of what the page does without it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { mock, test } from "node:test";
import zlib from "node:zlib";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const HOUR = 3600e3, RUN = Date.parse("2026-12-29T06:00:00Z");
const example = fs.readFileSync(new URL("pressure.gz", import.meta.url)); // written by scripts/pressure.py
const near = (a, b) => assert.ok(Math.abs(a - b) <= 0.0501, `${a} and ${b}`);
mock.method(console, "warn", () => {});

let copy = 0;
/** A new copy of the module, a clock and a network that answers with `file` (a status or bytes). */
async function page(file, now) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now });
  const asked = [], source = { file, asked };
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (url.includes("pressure.gz")) return typeof source.file === "number" ? new Response("", { status: source.file }) : new Response(source.file);
    if (url.includes("GetCapabilities")) return new Response('<Dimension name="REFERENCE_TIME" default="2026-12-29T06:00:00.000Z">');
    return new Response("<?xml version='1.0'?><ows:ExceptionReport/>");
  };
  return { source, fc: await import(`../site/js/forecast.js?${++copy}`) };
}
const { parsePressure, runsFor } = await import("../site/js/forecast.js");

test("the page reads what the script writes", async () => {
  const { run, fields } = await parsePressure(example);
  assert.equal(run, RUN);
  assert.deepEqual([...fields.keys()], [RUN - 3 * HOUR, RUN, RUN + 3 * HOUR]);
  assert.deepEqual([...fields.values()].map((f) => f.run), [RUN - 6 * HOUR, RUN, RUN]);
  [...fields.values()].forEach((f, k) => f.values.forEach((v, i) => near(v, 1000 + (k - 1) * 0.3 + 0.33 * i)));
  assert.deepEqual([fields.get(RUN).xs, fields.get(RUN).ys], [[-9.625, -8.625, -7.625], [38.625, 39.625]]);
});

test("a damaged file is an error", async () => {
  const plain = zlib.gunzipSync(example), end = plain.indexOf(10);
  const other = zlib.gzipSync(Buffer.concat([Buffer.from(plain.subarray(0, end).toString().replace('"format":1', '"format":2')), plain.subarray(end)]));
  for (const bad of [example.subarray(0, 150), Buffer.from("text"), Buffer.alloc(0), zlib.gzipSync(plain.subarray(0, -2)), other]) await assert.rejects(parsePressure(bad));
});

test("runs start every 6 h and never after the time asked", () => {
  assert.deepEqual(runsFor(RUN, RUN + 40 * HOUR), [RUN, RUN - 6 * HOUR]);
  assert.deepEqual(runsFor(RUN, RUN - 3 * HOUR), [RUN - 6 * HOUR, RUN - 12 * HOUR]);
});

test("with the file, one request gives every time, and DWD is not asked", async () => {
  const { fc, source } = await page(example, RUN + 5 * HOUR);
  await fc.loadField("pressure", "", RUN);
  const p = fc.pressureAt(RUN + 1.5 * HOUR);
  near(p.values[0], 1000.15);
  assert.equal(p.run, RUN);
  await fc.loadField("pressure", "", RUN + 3 * HOUR);
  assert.equal(source.asked.length, 1);
});

test("a missing, damaged or old file, or a time that it lacks, goes to DWD with the time of the run", async () => {
  for (const [file, now, time] of [[404, RUN + 5 * HOUR, RUN], [example.subarray(0, 150), RUN + 5 * HOUR, RUN], [example, RUN + 18 * HOUR, RUN], [example, RUN + 5 * HOUR, RUN + 6 * HOUR]]) {
    const { fc, source } = await page(file, now);
    await assert.rejects(fc.loadField("pressure", "", time), /sem valores/); // the invented DWD has none
    const runs = source.asked.filter((u) => u.includes("GetCoverage")).map((u) => u.match(/REFERENCE_TIME\(%22(.+?)%22/)[1]);
    assert.deepEqual(runs, ["2026-12-29T06:00:00.000Z", "2026-12-29T00:00:00.000Z"]);
  }
});

test("a file that becomes old is dropped, and one that fails to refresh is kept until then", async () => {
  const { fc, source } = await page(example, RUN + 5 * HOUR);
  await fc.loadPressure();
  source.file = 404;
  mock.timers.setTime(RUN + 6 * HOUR);
  assert.equal((await fc.loadPressure()).run, RUN);
  assert.ok(fc.pressureAt(RUN));
  mock.timers.setTime(RUN + 19 * HOUR);
  assert.equal(await fc.loadPressure(), null);
  assert.equal(fc.pressureAt(RUN), null);
});
