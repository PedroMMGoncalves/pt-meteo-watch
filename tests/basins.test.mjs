import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import * as b from "../site/js/basins.js";

const dir = new URL("../site/data/basins/", import.meta.url), json = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const places = json("places.json"), index = json("index.json"), now = Date.parse("2027-01-02T10:30:00Z");
const file = (basins, read_at = "2027-01-02T10:00:00Z") => ({ read_at, from: "2027-01-02T10:00:00Z", basins });
const rare = { days: [[100, 150], [140, 200], [180, 240]], gauges: 4, years: [60, 1960, 2020] };

test("forecast: periods with their start, and nothing when it is old or has another format", () => {
  const f = b.parseForecast(file({ leca: { h24: [50, 3], h48: [70, 0] } }), now);
  assert.deepEqual(f.rain.get("leca").map((p) => [p.hours, p.mm, p.start - f.from]), [[24, 50, 3 * 36e5], [48, 70, 0]]);
  assert.equal(b.parseForecast(file({}, "2027-01-01T20:00:00Z"), now), null);
  assert.throws(() => b.parseForecast({}, now));
});

test("comparison with rare rain: the period closest to it, and a sentence for each case", () => {
  const p = (...mm) => mm.map((v, i) => ({ hours: b.WINDOWS[i], mm: v, start: 0 }));
  assert.equal(b.closest(p(50, 112, 120), rare).hours, 48);
  assert.match(b.line(p(50, 112, 120), rare).note, /^80 % da chuva de uma vez em 10 anos$/);
  assert.match(b.line(p(50, 112, 120)).note, /^Sem comparação/);
  assert.equal(b.line(undefined, rare).value, "–");
  assert.match(b.verdict(p(50, 112, 120), rare), /fica abaixo/);
  assert.match(b.verdict(p(100, 112, 120), rare), /uma vez em 10 anos/);
  assert.match(b.verdict(p(50, 112, 241), rare), /uma vez em 50 anos/);
  assert.equal(b.partColor(null), b.PARTS.none);
  assert.equal(b.partColor(1), b.PARTS.colors[4]);
});

test("Pfafstetter: what flows into a unit", () => {
  assert.ok(b.upstream("3", "5") && b.upstream("3", "4") && b.upstream("3", "91"));
  assert.ok(!b.upstream("3", "2") && !b.upstream("4", "5") && !b.upstream("41", "5"));
  assert.ok(b.upstream("41", "42") && !b.upstream("42", "43"));
});

test("Madeira: 26 basins inside the outline of the island, without rare rain, coloured by mm", () => {
  const list = index.list.filter((x) => x.region === "madeira"), [x0, y0, w, h] = index.regions.madeira.view;
  assert.equal(list.length, 26);
  for (const x of list) assert.ok(!x.rare && x.c[0] > x0 && x.c[0] < x0 + w && x.c[1] > y0 && x.c[1] < y0 + h && /^Ribeira /.test(x.name), x.key);
  // Areas published by Caetano (2014), IST, in km2. Santa Luzia: EARAM2
  const known = { janela: 51.7, faial: 49.5, brava: 40.9, socorridos: 38.7, saovicente: 38.3, machico: 24.3, tabua: 8.8, joaogomes: 11.4, madalena: 9.6, santaluzia: 14.2 };
  for (const [key, area] of Object.entries(known)) assert.ok(Math.abs(list.find((x) => x.key === key).area / area - 1) < 0.06, key);
  assert.deepEqual([null, 0, 10, 120].map(b.mmColor), [b.PARTS.none, b.PARTS.colors[0], b.PARTS.colors[1], b.PARTS.colors[4]]);
});

test("Azores: every basin has its island, its own name and an address that opens it", () => {
  const list = index.list.filter((x) => x.group === "azores");
  assert.equal(list.length, 75 + 9);
  assert.equal(new Set(index.list.filter((x) => x.region).map((x) => x.name)).size, 75 + 9 + 26);
  for (const x of list) assert.ok(index.regions[x.region].set === "Açores" && x.area >= (x.official ? 1 : 3) && !x.rare && b.parseHash(b.hashOf(x.key, "0")).key === x.key, x.key);
  // Official areas, in km2
  const known = { mib113: 29.0, mib114: 25.9, mib112: 15.4, mab11: 10.8, teb6: 7.4, flb34: 15.8 }; // not mib15 and mib98, 10 and 11 % smaller, as the page says
  for (const [key, area] of Object.entries(known)) assert.ok(Math.abs(list.find((x) => x.key === key).area / area - 1) < 0.08, key);
});

test("Graciosa and Corvo: lower limits, with the official area and the overlap in each stream", () => {
  const low = index.list.filter((x) => x.official);
  assert.deepEqual([...new Set(low.map((x) => x.region))].sort(), ["corvo", "graciosa"]);
  assert.equal(low.length, index.list.filter((x) => ["corvo", "graciosa"].includes(x.region)).length);
  for (const { key, official: [area, same] } of low) assert.ok(area >= 1 && same >= 60 && same <= 100, key);
});

test("the search finds the basins of every municipality of Graciosa, Corvo and the other islands", () => {
  for (const code of ["4101", "4203", "4205", "4301", "4401", "4501", "4601", "4701", "4801", "4901", "3103"]) assert.ok(places.towns[code]?.length, code);
});

test("map tiles fit the drawing: neighbours share their corners and the view is covered", () => {
  for (const key of ["minho", "leca", "socorridos", "mib15"]) {
    const { geo, view } = json(`${key}.json`), px = Math.max(view[2] / 850, view[3] / 500), list = b.tiles(geo, view, px), at = new Map(list.map((t) => [`${t.x} ${t.y}`, t.matrix]));
    assert.ok(list.length >= 4 && list.length <= 40, `${key}: ${list.length} tiles`);
    for (const t of list) {
      const side = Math.hypot(t.matrix[0], t.matrix[1]) * 256 / px, next = at.get(`${t.x + 1} ${t.y}`);
      assert.ok(side > 170 && side < 370, `${key}: ${side} pixels`);
      if (next) assert.ok(Math.hypot(t.matrix[4] + 256 * t.matrix[0] - next[4], t.matrix[5] + 256 * t.matrix[1] - next[5]) < 0.1 * px, key);
    }
    const inside = (x, y) => list.some(({ matrix: [a, c, d, e, f, g] }) => { const k = a * e - c * d, u = ((x - f) * e - (y - g) * d) / k, v = ((y - g) * a - (x - f) * c) / k; return u >= -1 && v >= -1 && u <= 257 && v <= 257; });
    for (const i of [0.01, 0.5, 0.99]) for (const j of [0.01, 0.5, 0.99]) assert.ok(inside(view[0] + i * view[2], view[1] + j * view[3]), key);
  }
});

test("every basin has the position for the map", () => {
  for (const { key } of index.list) assert.ok(json(`${key}.json`).geo?.x.length === 10, key);
});

test("the area upstream of each unit is the sum of its parts, in every basin", () => {
  for (const { key } of index.list) {
    const units = json(`${key}.json`).units;
    for (const level of [2, 3]) {
      const list = units.filter((u) => u.level === level), whole = units[0].area;
      assert.ok(Math.abs(list.reduce((a, u) => a + u.own, 0) - whole) < whole * 0.01, `${key} ${level}`);
      for (const u of list) { const sum = list.filter((x) => b.upstream(u.code, x.code)).reduce((a, x) => a + x.own, 0); assert.ok(Math.abs(sum - u.area) < 0.5 + whole * 0.005, `${key} ${u.code}: ${sum} ${u.area}`); }
    }
  }
});

test("search by municipality, river and basin, without accents", () => {
  const towns = [{ code: "1601", name: "Arcos de Valdevez" }, { code: "1602", name: "Caminha" }];
  assert.equal(b.search("lima", places, towns)[0].name, "Rio Lima");
  assert.equal(b.search("leca", places, towns)[0].hash, "leca");
  assert.match(b.search("arcos", places, towns)[0].note, /na bacia do rio/);
  assert.deepEqual(b.search("a", places, towns), []);
  assert.deepEqual(b.search("zzzz", places, towns), []);
});

test("basins of the panel: at most three, those of the place or those closest to rare rain", () => {
  const f = b.parseForecast(file({ leca: { h24: [90, 0] }, ave: { h24: [20, 0] }, onda: { h24: [200, 0] } }), now);
  assert.equal(b.nearest(null, places, f)[0].hash, "#leca");
  assert.equal(b.nearest(null, places, null).length, 3);
  assert.deepEqual(b.nearest(["0101"], places, f), []);
  const caminha = b.nearest(["1602"], places, f);
  assert.ok(caminha.length <= 3 && caminha[0].name.includes("Minho"));
});

test("addresses", () => {
  assert.deepEqual(b.parseHash("#lima.19"), { key: "lima", code: "19" });
  assert.deepEqual(b.parseHash("#lima"), { key: "lima", code: "0" });
  assert.equal(b.parseHash('#lima"><img'), null);
  assert.equal(b.hashOf("lima", "0"), "#lima");
});

test("files: every basin has its data and relief, and every address of the search exists", () => {
  const names = readdirSync(dir);
  for (const x of index.list) assert.ok(names.includes(`${x.key}.json`) && names.includes(`${x.key}.jpg`) && b.GROUPS[x.group], x.key);
  const codes = new Map(index.list.map((x) => [x.key, new Set(json(`${x.key}.json`).units.map((u) => u.code))]));
  for (const [name, key, code] of places.rivers) assert.ok(codes.get(key).has(code), name);
  for (const list of Object.values(places.towns)) for (const [key, share, unit] of list) assert.ok(share > 0 && share <= 100 && codes.get(key).has(unit));
});

test("the words of the chart are escaped", () => assert.doesNotMatch(b.rainHtml([{ hours: 24, mm: 10, start: 0 }], { days: [["<img>", 20]] }), /<img/));
