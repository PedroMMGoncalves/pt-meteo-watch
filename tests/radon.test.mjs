import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

Object.assign(globalThis, { window: { innerWidth: 1280 }, devicePixelRatio: 1 }); // read by satellite.js
const { count, parishAt, parse } = await import("../site/js/radon.js");
const json = (f) => JSON.parse(readFileSync(new URL(`../site/data/${f}`, import.meta.url), "utf8")), { features } = parse(json("radon.json")), towns = json("towns.json");
const at = (lat, lon) => parishAt([lon, lat], features)?.properties;

test("every parish of the mainland and of Madeira has one class", () => {
  assert.deepEqual(count(features.filter((f) => f.properties.town < "31")), [320, 750, 1812]);
  assert.deepEqual(count(features.filter((f) => f.properties.town > "31")), [54, 0, 0]);
  assert.deepEqual([...new Set(features.map((f) => f.properties.town))].sort(), towns.map((t) => t.code).filter((c) => c < "40").sort());
  assert.equal(new Set(features.map((f) => f.properties.town + f.properties.name)).size, 2936);
});

test("values as in the files of the sources", () => {
  const level = (town, name) => features.find((f) => f.properties.name === name && f.properties.town === towns.find((t) => t.name === town).code).properties.level;
  assert.equal(level("Águeda", "Aguada de Cima"), 0);
  assert.equal(level("Águeda", "Fermentelos"), 1);
  assert.equal(level("Viseu", "Repeses e São Salvador"), 2);
  assert.equal(level("Caldas da Rainha", "Nadadouro"), 0);
});

test("the seat of every municipality is in one of its parishes, or next to one", () => {
  const wrong = towns.filter((t) => t.code < "40" && at(...t.at)?.town !== t.code).map((t) => t.name);
  assert.ok(wrong.length <= 3, wrong.join(", "));
});

test("position of known places, and nothing in the sea or in Spain", () => {
  assert.equal(at(40.657, -7.914).town, "1823"); // Viseu
  assert.equal(at(32.65, -16.91).town, "3103"); // Funchal
  assert.equal(at(39, -10.5), undefined);
  assert.equal(at(40.4, -3.7), undefined);
});

test("another format is an error", () => assert.throws(() => parse([["0101", "x", 7, [[1, 2]]]])));
