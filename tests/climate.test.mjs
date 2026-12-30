import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const cl = await import("../site/js/climate.js");
const { route } = await import("../site/js/episodes.js");
const nt = await import("../site/js/networks.js");

const json = (name) => JSON.parse(readFileSync(new URL(`../site/data/${name}.json`, import.meta.url)));
const features = json("areas").features, official = json("normals");
const head = `id,period,measure,years,doubt,${[...Array(12)].map((_, i) => `m${i + 1}`)},year\n`;
const line = (id, period, measure, years, doubt, v, year) => `${id},${period},${measure},${years},${doubt},${Array(12).fill(v)},${year}\n`;
const rows = cl.parseNormals(head + line("ipma-562", "1991-2020", "rain", 28, "", 50, 600) + line("ipma-562", "1981-2010", "rain", 30, "", 40, 480) + line("snirh-1", "1981-2010", "rain", 25, "loss", 30, 360));
const long = [{ id: "ipma-562", source: "IPMA", name: "Beja", area: "BJA", lat: 38, lon: -7.9, now: "1200562" }, { id: "snirh-1", source: "SNIRH", name: "Posto <b>", area: "BJA", lat: 38.1, lon: -7.8, now: "" }];
const all = cl.join(official, rows, long, [{ id: "1200562", name: "Beja", area: "BJA", lat: 38.02, lon: -7.87 }]);

test("the normals of IPMA take the place of those calculated here", () => {
  const beja = all.find((s) => s.id === "1200562");
  assert.equal(beja.normals["1991-2020"].rain.official, true);
  assert.deepEqual(beja.normals["1991-2020"].rain.months, official.stations["1200562"].rain);
  assert.equal(beja.normals["1981-2010"].rain.year, 480);
  assert.equal(beja.long, "ipma-562");
  assert.ok(!all.some((s) => s.id === "ipma-562"));
});
test("the list says what is calculated and what is doubtful", () => {
  const old = cl.listHtml(all, { area: "BJA", period: "1981-2010", measure: "rain" }, features, (s) => (s.id === "snirh-1" ? "Vidigueira" : ""));
  assert.match(old, /calculada, 25 dos 30 anos/);
  assert.match(old, /360 \?/);
  assert.match(old, /data-name="posto &#60;b&#62; vidigueira"/);
  assert.doesNotMatch(old, /undefined|NaN|<b>/);
  assert.match(cl.listHtml(all, { area: "BJA", period: "1991-2020", measure: "temp" }, features), /normal do IPMA/);
  assert.match(cl.listHtml(all, { area: "BJA", period: "1961-1990", measure: "temp" }, features), /Sem estações com esta normal/);
});
test("the sheet of a station works with one measure or all, and without the calculated ones", () => {
  for (const s of [...all, ...cl.join(official, [], [], [])]) assert.doesNotMatch(cl.stationHtml(s, "1991-2020"), /undefined|NaN|null/);
  const posto = cl.stationHtml(all.find((s) => s.id === "snirh-1"), "1991-2020");
  assert.match(posto, /<h3>1981-2010<\/h3>/); // the period asked for does not exist
  assert.doesNotMatch(posto, /Temperatura/);
});
test("the addresses can be read again", () => {
  assert.deepEqual(route(cl.link("snirh-1", "1961-1990")), { view: "climate", id: "snirh-1", area: "c", period: "1961-1990", measure: "rain" });
  assert.deepEqual(route(cl.listLink({ area: "BJA", period: "1981-2010", measure: "tmin" })), { view: "climate", id: null, area: "BJA", period: "1981-2010", measure: "tmin" });
  assert.equal(route("#normais=../x&periodo=1900").id, null);
});
test("a station is found by its municipality, after those with the name", () => {
  const townOf = nt.towns(json("places"), json("towns"));
  assert.equal(townOf({ id: "1240546" }), "Vila Nova de Gaia");
  assert.equal(townOf({ id: "new" }), "");
  const list = [{ id: "1", net: "I", name: "Porto, Serra do Pilar", town: "Vila Nova de Gaia", value: "1", lat: 41, lon: -8 }, { id: "2", net: "S", name: "Gaia", town: "Outro", value: "", lat: 41, lon: -8 }, { id: "3", net: "S", name: "Gaia Norte", town: "", value: "", lat: 41, lon: -8 }];
  assert.deepEqual(nt.pick(list, { text: "gaia" }).map((s) => s.id), ["2", "3", "1"]);
  assert.deepEqual(nt.pick(list, { text: "vila nova de gaia" }).map((s) => s.id), ["1"]);
  assert.equal(new Set(Object.values(json("places")).map((c) => json("towns").some((t) => t.code === c))).has(false), false);
});
