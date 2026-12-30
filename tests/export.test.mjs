import test from "node:test";
import assert from "node:assert/strict";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const csv = await import("../site/js/export.js");

const pilar = { net: "I", id: "1240546", name: "Porto, Serra do Pilar" };
const lines = (t) => t.trimEnd().split("\r\n");

test("decimal comma, empty for no value, and quotes when needed", () => {
  assert.equal(csv.toCsv([["a;b", (r) => r.v, 1], ["n", (r) => r.n]], [{ v: -1.25, n: 'x "y"' }, { v: null, n: "=1+1" }, { v: 0, n: undefined }]), '"a;b";n\r\n-1,3;"x ""y"""\r\n;\'=1+1\r\n0;\r\n'.replace("-1,3", (-1.25).toFixed(1).replace(".", ",")));
});
test("a series has only the columns with values and names the doubts", () => {
  const out = lines(csv.seriesCsv(pilar, [{ date: "2020-01-01", rain: 3.2, temp: null, wind: 10.08, days_temp: 0, doubt: "rain tmin" }, { date: "2020-01-02", rain: null, wind: null, doubt: "" }], "dia"));
  assert.equal(out[0], "rede;codigo;estacao;dia;chuva_mm;vento_medio_kmh;valores_duvidosos");
  assert.equal(out[1], "IPMA;1240546;Porto, Serra do Pilar;2020-01-01;3,2;10,1;chuva, temperatura mínima");
  assert.equal(out[2], "IPMA;1240546;Porto, Serra do Pilar;2020-01-02;;;");
  assert.match(csv.seriesCsv({ net: "S", id: "snirh-9", name: "x" }, [{ period: "2020-01", rain: 1, doubt: "2" }], "mes"), /SNIRH;9;x;2020-01;1;chuva \(2 dias\)/);
});
test("estimated months are told apart from measured ones", () => {
  const out = lines(csv.completedCsv(pilar, [{ period: "2020-01", rain: 5, rain_estimated: 1 }, { period: "2020-02", rain: 6, rain_estimated: 0 }]));
  assert.equal(out[0].split(";").slice(3).join(";"), "mes;chuva_mm;chuva_origem");
  assert.deepEqual(out.slice(1).map((l) => l.split(";").at(-1)), ["estimado", "medido"]);
});
test("hours of one station, in order, with the wind in km/h", () => {
  const head = "time,idEstacao,temperatura,humidade,intensidadeVento,idDireccVento,precAcumulada,pressao,radiacao,fetched_at\n";
  const out = lines(csv.hoursCsv(pilar, [`${head}2026-12-29T00:00,1240546,5.5,90.0,10,8,0.1,,0.0,x\n2026-12-29T00:00,1,1,1,1,1,1,1,1,x\n`, `${head}2026-12-28T23:00,1240546,,,,0,,1010.2,,x\n`]));
  assert.equal(out.length, 3);
  assert.match(out[1], /;2026-12-28 23:00;;;;;sem rumo;1010,2;$/);
  assert.match(out[2], /;2026-12-29 00:00;5,5;90;0,1;36;NO;;0$/);
});
test("normals say where they come from", () => {
  const v = (more) => ({ months: Array(12).fill(10), year: 120, ...more }), s = { ...pilar, normals: { "1991-2020": { rain: v({ official: true }) }, "1981-2010": { rain: v({ years: 25, doubt: "loss" }) } } };
  const out = lines(csv.normalsCsv([s], ["1991-2020", "1981-2010"], ["rain", "temp"]));
  assert.equal(out.length, 3);
  assert.match(out[1], /;normal do IPMA;;$/);
  assert.match(out[2], /;calculada por PT Meteo Watch;25;pode registar menos chuva desde 2001$/);
});
test("names of files have only simple characters", () => {
  assert.equal(csv.fileName("ipma", "Santa Maria / Praia Formosa (DROTRH)", "Dias"), "ipma-santa-maria-praia-formosa-drotrh-dias.csv");
  assert.equal(csv.box([]), "");
  assert.match(csv.box([{ label: "<b>", name: "x", make: () => "" }]), /data-csv="1">&#60;b&#62;</);
});
