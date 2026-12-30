// Offline tests of the pages of the storms with a name.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { doubtHtml, factsHtml, listHtml, photosHtml, trusted } = await import("../site/js/storms.js");
const { route } = await import("../site/js/episodes.js");

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")), towns = json("site/data/towns.json");
const photo = { town: "0605", parish: "", title: "Muro <b>", credit: "", publisher: "Jornal", archived: "2018-10-14", page: "https://arquivo.pt/wayback/1/x", image: "https://arquivo.pt/wayback/1im_/x", place_from: "text" };

test("addresses of the storms", () => {
  assert.deepEqual(route("#tempestade=leslie"), { view: "storm", id: "leslie", at: "", measure: "rain", station: "" });
  assert.equal(route("#tempestades").view, "storms");
  assert.equal(route("#tempestade=../x").view, "list");
});
test("photos come only from Arquivo.pt and their text is escaped", () => {
  const html = photosHtml([photo, { ...photo, title: "Outra", image: "https://example.org/a.jpg" }, { ...photo, title: "Script", page: "javascript:alert(1)" }], towns, "2026-12-29");
  assert.match(html, /29\/12\/2026/);
  assert.doesNotMatch(html, /<img/); // the photos open at Arquivo.pt
  assert.match(html, /Muro &#60;b&#62;/);
  assert.doesNotMatch(html, /Outra|Script|example\.org/);
});
test("doubtful values stay out of the lists and are named", () => {
  const storm = { doubtful: [{ id: "snirh-1", variable: "rain", text: "Serra, com 298 mm" }] };
  assert.deepEqual([["snirh-1", "rain"], ["snirh-1", "wind_max"], ["snirh-2", "rain"]].map(([id, variable]) => trusted(storm)({ id, variable })), [false, true, true]);
  assert.match(doubtHtml(storm), /Serra, com 298 mm/);
  assert.equal(doubtHtml({}), "");
});
test("the files of the storms are complete", () => {
  const index = json("data/storms/index.json"), codes = new Set(towns.map((t) => t.code));
  assert.deepEqual(readdirSync(new URL("../data/storms", import.meta.url)).filter((f) => f !== "index.json").sort(), index.map((s) => `${s.id}.json`).sort());
  for (const s of index) {
    const storm = json(`data/storms/${s.id}.json`);
    assert.deepEqual([storm.name, storm.from, storm.to], [s.name, s.from, s.to]);
    assert.ok(storm.photos.every((p) => codes.has(p.town) && p.title && p.publisher));
    assert.equal((photosHtml(storm.photos, towns, storm.accessed).match(/Ver fotografia</g) ?? []).length, storm.photos.length);
    assert.doesNotMatch(listHtml(index) + factsHtml(storm), /undefined|NaN/);
  }
});
