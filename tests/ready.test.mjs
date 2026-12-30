import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ready } from "../site/js/ready.js";

const model = { temp: { days: 1, results: null }, wind: { days: 1, results: null }, rain: { days: 1, results: null } };

test("pages without data stay out of the menus", () => {
  assert.deepEqual([...ready(null, null)], []);
  assert.deepEqual([...ready({ months: [] }, { warnings: { results: null }, model })], []);
});

test("each page appears with its first result", () => {
  assert.deepEqual([...ready({ months: ["2027-01"] }, null)], ["report"]);
  assert.deepEqual([...ready(null, { warnings: { results: null }, model: { ...model, temp: { days: 30, results: [{}] } } })], ["compare"]);
  assert.deepEqual([...ready(null, { warnings: { results: {} }, model })], ["compare"]);
});

test("the links of the main page start hidden", () => {
  const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf-8");
  for (const [page, hash] of [["report", "relatorio"], ["compare", "comparacao"]]) assert.match(html, new RegExp(`<li data-ready="${page}" hidden><a href="episodios.html#${hash}">`));
});
