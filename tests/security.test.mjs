import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { parseCsv } from "../site/js/episodes.js";

Object.assign(globalThis, { window: { innerWidth: 1280 }, devicePixelRatio: 1 }); // read by satellite.js
const { listHtml } = await import("../site/js/storms.js");

const site = new URL("../site/", import.meta.url), read = (f) => readFileSync(new URL(f, site), "utf8");
const policy = (page) => Object.fromEntries(read(page).match(/Content-Security-Policy" content="([^"]+)"/)[1].split("; ").map((d) => { const [name, ...values] = d.split(" "); return [name, values]; }));

/** Addresses that the pages only link to or name, and never read. */
const LINKS = new Set(["apambiente.pt", "doi.org", "opac.geologie.ac.at", "www.lneg.pt", "madeira.gov.pt", "atmosphere.copernicus.eu", "arquivo.pt", "aviationweather.gov", "forest-fire.emergency.copernicus.eu", "github.com", "global-flood.emergency.copernicus.eu",
  "meteoalarm.org", "ocean.weather.gov", "open-meteo.com", "prociv.gov.pt", "procivmadeira.pt", "purl.org", "qualar.apambiente.pt", "schemas.openxmlformats.org", "snirh.apambiente.pt",
  "www.aemet.es", "www.dwd.de", "www.eumetnet.eu", "www.prociv.azores.gov.pt", "www.w3.org",
  "cm-machico.pt", "cm-portosanto.pt", "cm-saovicente.pt", "www.cm-camaradelobos.pt", "www.cm-pontadosol.pt", "www.cm-ribeirabrava.pt", "www.cm-santacruz.pt", "www.cm-santana.com",
  "www.cmcalheta.pt", "www.funchal.pt", "www.portomoniz.pt"]);

test("all pages have the same policy, and scripts run only from the site", () => {
  const p = policy("index.html");
  for (const page of ["episodios.html", "bacias.html"]) assert.deepEqual(policy(page), p);
  assert.deepEqual(p["default-src"], ["'none'"]);
  assert.deepEqual(p["script-src"], ["'self'"]);
  for (const page of ["index.html", "episodios.html", "bacias.html"]) {
    assert.doesNotMatch(read(page), /<script(?![^>]* src=")/);
    assert.doesNotMatch(read(page), /<[^>]* on[a-z]+="/);
  }
});

test("every address in the code is in the policy or is only a link", () => {
  const allowed = new Set(policy("index.html")["connect-src"].filter((x) => x.startsWith("https://")).map((x) => x.slice(8))), used = new Set();
  for (const f of readdirSync(new URL("js/", site)).filter((f) => f.endsWith(".js"))) {
    const text = read(`js/${f}`);
    for (const [, host] of text.matchAll(/https?:\/\/([a-z0-9.-]+)/g)) used.add(host);
    for (const [, host] of text.matchAll(/"((?:[a-z0-9-]+\.)*open-meteo\.com)\//g)) used.add(host);
    assert.doesNotMatch(text, /\seval\(|new Function|document\.write/, f);
  }
  for (const host of used) assert.ok(allowed.has(host) || LINKS.has(host), `${host}: add it to the policy of the three pages, or to the links`);
  for (const host of allowed) assert.ok(used.has(host), `${host} is in the policy but no longer used`);
});

test("the actions are fixed to exact commits", () => {
  const dir = new URL("../.github/workflows/", import.meta.url);
  for (const f of readdirSync(dir)) for (const [, action] of readFileSync(new URL(f, dir), "utf8").matchAll(/uses: (\S+)/g)) assert.match(action, /^actions\/[a-z-]+@[0-9a-f]{40}$/, f);
});

test("codes read from a file cannot add HTML to the page", () => {
  assert.deepEqual(parseCsv(`id,level_max,name\n"a""><img src=x>",red'><b>,"D'Ouro"\n`), [{ id: "aimg src=x", level_max: "redb", name: "D'Ouro" }]);
  assert.doesNotMatch(listHtml([{ id: `x"><img>`, name: "<img>", from: "2026-01-01", to: "2026-01-02" }]), /<img/);
});
