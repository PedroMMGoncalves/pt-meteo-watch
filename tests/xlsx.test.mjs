import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
globalThis.window = { innerWidth: 1440 };
globalThis.devicePixelRatio = 1;
const { letter, range, serial, workbook } = await import("../site/js/xlsx.js");
const book = await import("../site/js/book.js");

/** Files of a workbook, read from the list at the end of the zip. */
async function open(blob) {
  const b = Buffer.from(await blob.arrayBuffer()), end = b.length - 22, out = {};
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [size, raw, n, local] = [b.readUInt32LE(at + 20), b.readUInt32LE(at + 24), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)], name = b.toString("utf8", at + 46, at + 46 + n), from = local + 30 + n;
    const text = inflateRawSync(b.subarray(from, from + size));
    assert.equal(text.length, raw);
    out[name] = text.toString("utf8");
    at += 46 + n;
  }
  for (const [name, text] of Object.entries(out)) wellFormed(name, text);
  return out;
}
function wellFormed(name, text) {
  const stack = [];
  for (const [, close, tag, self] of text.replace(/<\?xml[^>]*\?>/, "").matchAll(/<(\/?)([\w:]+)(?:\s[^<>]*?)?(\/?)>/g)) if (close) assert.equal(stack.pop(), tag, name); else if (!self) stack.push(tag);
  assert.deepEqual(stack, [], name);
  assert.doesNotMatch(text, /undefined|NaN|\[object|<cols><\/cols>|&(?!(amp|lt|gt|quot);)/, name);
}
const sheets = (files) => [...files["xl/workbook.xml"].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
const pad = (n) => String(n).padStart(2, "0"), size = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const months = (from, to, more = () => ({})) => Array.from({ length: (to - from + 1) * 12 }, (_, i) => { const y = from + Math.floor(i / 12), m = (i % 12) + 1; return { period: `${y}-${pad(m)}`, rain: m, days_rain: size(y, m), temp: 10 + (y % 3), tmin: 5, tmax: 20, days_temp: size(y, m), wind: null, days_wind: 0, doubt: "", ...more(y, m) }; });
const s = { net: "S", id: "snirh-1", code: "01/A", name: "Posto <b> & \"filhos\"", area: "BJA", town: "Beja", lat: 38, lon: -7.9, altitude: 100, status: "ativa", from: "1899-01-01", to: "2010-12-31", counts: { rain: 40000, temp: 40000 }, records: [["Dia com mais chuva", 99.5, "mm", "1899-02-01"], ["Temperatura mais alta", 45, "°C", "2003-08-01"]] };
const normal = { normals: { "1981-2010": Object.fromEntries(["rain", "temp", "tmin", "tmax"].map((k) => [k, { months: Array(12).fill(10), year: k === "rain" ? 120 : 10, years: 25, doubt: k === "rain" ? "loss" : "" }])) } };

test("addresses and dates of Excel", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(letter), ["A", "Z", "AA", "ZZ", "AAA"]);
  assert.equal(range("Chuva por mês", 1, 4, 1, 9), "'Chuva por mês'!$B$4:$B$9");
  assert.equal(serial("1900-03-01"), 61);
  assert.equal(serial("2026-12-30"), 46386);
  assert.equal(serial("1899-12-31"), null);
});
test("a sheet without widths, links outside and special characters", async () => {
  const files = await open(await workbook({ title: "A & B", sheets: [{ name: "Um", widths: [], rows: [["<x>\u0001", { v: "página", to: "https://example.org/?a=1&b=2" }, null, 1.5, { f: 'IF(A1="",1,2)', v: 2 }]] }] }));
  assert.match(files["xl/worksheets/_rels/sheet1.xml.rels"], /example\.org\/\?a=1&amp;b=2" TargetMode="External"/);
  assert.match(files["xl/sharedStrings.xml"], /&lt;x&gt;<\/t>/);
  assert.match(files["xl/worksheets/sheet1.xml"], /<f>IF\(A1=&quot;&quot;,1,2\)<\/f><v>2<\/v>/);
});
test("workbook of a station: sheets, formulas, signs and charts with descriptions", async () => {
  const periods = [...months(1899, 2010, (y, m) => (y === 2005 && m === 3 ? { days_rain: 20 } : y === 2006 && m === 4 ? { doubt: "2" } : {})), { period: "2009", rain: 78, days_rain: 365, temp: 12, days_temp: 365, doubt: "" }];
  const files = await open(await book.stationBook({ s, periods, days: [{ date: "1899-02-01", rain: 99.5 }, { date: "2003-08-01", rain: null, tmin: 30, tmax: 20 }], normals: normal, completed: [{ period: "2000-01", rain: 5, rain_estimated: 1 }], loss: { state: "less", change: -30 }, url: "https://example.org/" }));
  assert.deepEqual(sheets(files), ["Resumo", "Gráficos", "Anos", "Chuva por mês", "Temperatura por mês", "Meses", "Meses com estimativas", "Dias", "Normais", "Notas"]);
  const texts = files["xl/sharedStrings.xml"], rain = files["xl/worksheets/sheet4.xml"];
  assert.match(rain, /<f>IF\(COUNT\(B4:M4\)=12,SUM\(B4:M4\),&quot;&quot;\)<\/f><v>78<\/v>/);
  assert.match(rain, /<c r="N110"[^>]*t="str"><f>[^<]*<\/f><v><\/v>/); // 2005 has a month that is not complete
  for (const t of ["chuva em 20 de 31 dias", "chuva duvidosa em 2 dias", "duvidosas: temperatura mínima, temperatura máxima", "estimado: chuva", "01/02/1899"]) assert.ok(texts.includes(t), t);
  assert.match(texts, /cerca de 30 % a menos/);
  const drawing = files["xl/drawings/drawing1.xml"];
  assert.equal(drawing.match(/descr="[^"]{40,}"/g).length, 4);
  assert.match(files["xl/charts/chart1.xml"], /<c:min val="0"\/>/); // bars from zero
  assert.equal(files["xl/worksheets/sheet8.xml"].match(/<row /g).length, 5);
});
test("a station with a few days, and an aerodrome, have no empty charts", async () => {
  const few = await open(await book.stationBook({ s: { ...s, net: "I", id: "1", from: "2026-12-27", to: "2026-12-28" }, periods: [{ period: "2026-12", rain: 3, days_rain: 1, temp: null }], days: [{ date: "2026-12-28", rain: 3, n_rain: 17, temp: 4 }], url: "https://example.org/" }));
  assert.ok(!sheets(few).includes("Gráficos"));
  assert.match(few["xl/sharedStrings.xml"], /chuva em 17 de 24 h/);
  const wind = await open(await book.stationBook({ s: { ...s, net: "A", id: "LPBJ", from: "2026-12-01", to: "2026-12-20" }, aerodrome: true, days: Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${pad(i + 1)}`, wind: 20, gust: i ? 40 : null, reports: 48 })), url: "https://example.org/" }));
  assert.deepEqual(sheets(wind), ["Resumo", "Gráficos", "Dias", "Notas"]);
});
test("workbook of a place: repeated names, one station, aerodromes without months", async () => {
  const one = { s: { ...s, desde: "1981", ate: "2010", has: "chuva" }, periods: months(1981, 2010), normals: normal }, url = "https://example.org/";
  const two = await open(await book.placeBook({ title: "Beja", url, list: [one, { ...one, s: { ...one.s, id: "ipma-2", net: "I" } }, { s: { ...one.s, id: "LPBJ", net: "A", name: "Beja" }, periods: [], normals: null }] }));
  assert.deepEqual(sheets(two), ["Resumo", "Gráficos", "Estações", "Chuva por ano", "Temperatura por ano", "Meses", "Normais", "Notas"]);
  assert.match(two["xl/sharedStrings.xml"], /\(IPMA 2\)/);
  assert.ok(sheets(await open(await book.placeBook({ title: "Um", url, list: [one] }))).includes("Gráficos"));
  assert.ok(!sheets(await open(await book.placeBook({ title: "Só um aeródromo", url, list: [{ s: { ...one.s, net: "A" }, periods: [], normals: null }] }))).includes("Gráficos"));
});
test("the other workbooks", async () => {
  const url = "https://example.org/", row = (i) => ({ idEstacao: String(i), name: `E${i}`, area: "BJA", lat: 38, lon: -8, temp: i, tmin: -i, tmax: 2 * i, rain: 0, rain_hours: 24, wind: null, wind_max: null });
  const period = await open(await book.periodBook({ title: "Beja, 2026", rows: [1, 2, 3].map(row), townOf: () => "", url }));
  assert.equal(Object.keys(period).filter((k) => k.startsWith("xl/charts/")).length, 2); // rain is zero everywhere, and there is no wind
  await open(await book.normalsBook({ title: "Normais", period: "1981-2010", url, list: [{ ...s, ...normal }, { ...s, id: "ipma-2", net: "I", name: "Outra", ...normal }] }));
  await open(await book.compareBook({ measure: "temp", url, series: [{ id: "snirh-1", name: "A", year: "2001", values: Array(12).fill(3), usual: null }, { id: "snirh-1", name: "A", year: "normal", values: [null, ...Array(11).fill(3)] }] }));
  const event = await open(await book.eventBook({ title: "Evento", url, rows: [["SNIRH", "A", "chuva", "mm", "2026-01-28", 10, "sim"]] }));
  assert.match(event["xl/sharedStrings.xml"], /valor duvidoso/);
});
