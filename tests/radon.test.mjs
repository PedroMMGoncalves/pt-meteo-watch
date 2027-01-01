import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { count, radonHtml } from "../site/js/radon.js";

const json = (f) => JSON.parse(readFileSync(new URL(`../site/data/${f}`, import.meta.url), "utf8")), data = json("radon.json"), towns = json("towns.json");
const code = (name) => towns.find((t) => t.name === name).code;

test("every parish of the mainland and of Madeira has one class", () => {
  const codes = Object.keys(data);
  assert.deepEqual(count(data, codes.filter((c) => c < "31")), [320, 750, 1812]);
  assert.deepEqual(count(data, codes.filter((c) => c > "31")), [54, 0, 0]);
  assert.deepEqual([...codes].sort(), towns.map((t) => t.code).filter((c) => c < "40").sort());
  for (const c of codes) { const names = data[c].flat(); assert.equal(new Set(names).size, names.length, c); }
});

test("values as in the file of the source", () => {
  assert.ok(data[code("Águeda")][0].includes("Aguada de Cima") && data[code("Águeda")][1].includes("Fermentelos"));
  assert.ok(data[code("Viseu")][2].includes("Repeses e São Salvador"));
  assert.ok(data[code("Caldas da Rainha")][0].includes("Nadadouro"));
});

test("text: names only for one municipality, and the source of each region", () => {
  const one = radonHtml(data, [code("Águeda")]), azores = towns.filter((t) => t.code > "40").map((t) => t.code);
  assert.match(one, /Aguada de Cima/);
  assert.doesNotMatch(one, /Madeira|Escolha/);
  const all = radonHtml(data, towns.map((t) => t.code));
  assert.match(all, /Escolha um município/);
  assert.match(all, /APA.*Madeira/);
  assert.doesNotMatch(radonHtml(data, [code("Funchal")]), /APA/);
  assert.match(radonHtml(data, azores), /Açores/);
  assert.match(one, /Não diz o valor de um edifício/);
});
