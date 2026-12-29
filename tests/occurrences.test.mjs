// Offline tests of the open occurrences.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const oc = await import("../site/js/occurrences.js");
const towns = JSON.parse(fs.readFileSync(new URL("../site/data/towns.json", import.meta.url), "utf8"));
const row = (CodNatureza, name, Concelho) => ({ attributes: { CodNatureza, Natureza: `${CodNatureza} - ${name}`, Concelho, DataOcorrencia: 1e12, DataDosDados: 2e12 } });

test("only known natural hazards are kept, with the name of the service", () => {
  const { list, skipped, dataAt } = oc.parseOccurrences({ features: [row(1101, "Cheia", "Vila Nova da Barquinha"), row(3103, "Mato", "Mangualde"), row(3313, "Outra coisa", "Sertã"), row(2101, "Habitacional", "Lisboa")] });
  assert.deepEqual(list.map((o) => [o.kind, o.name, o.town]), [["agua", "Cheia", "Vila Nova da Barquinha"], ["fogo", "Mato", "Mangualde"]]);
  assert.deepEqual([skipped, dataAt], [2, 2e12]);
});

test("no occurrence is a valid answer, and a changed or cut one is an error", () => {
  assert.deepEqual(oc.parseOccurrences({ features: [] }).list, []);
  for (const bad of [{}, { error: { code: 400 } }, { features: [row(3313, "Outra coisa", "Sertã")] }, { features: [], exceededTransferLimit: true }]) assert.throws(() => oc.parseOccurrences(bad));
});

test("occurrences go to the municipality, and never to an island of the same name", () => {
  const { towns: list, unknown } = oc.byTown([{ town: "SERTÃ" }, { town: "Sertã" }, { town: "Lagoa" }, { town: "Lugar nenhum" }], towns);
  assert.deepEqual(list.map((x) => [x.town.name, x.list.length]), [["Sertã", 2], ["Lagoa", 1]]);
  assert.equal(list[1].town.code.slice(0, 2), "08");
  assert.equal(unknown.length, 1);
});

test("the request has neither place nor person", async () => {
  let asked = "";
  globalThis.fetch = async (url) => { asked = decodeURIComponent(url); return new Response('{"features":[]}'); };
  await oc.loadOccurrences();
  assert.match(asked, /returnGeometry=false/);
  assert.match(asked, /outFields=CodNatureza,Natureza,Concelho,DataOcorrencia,DataDosDados&/);
  assert.doesNotMatch(asked, /Endereco|Localidade|Freguesia|Latitude|Longitude|Numero/);
});
