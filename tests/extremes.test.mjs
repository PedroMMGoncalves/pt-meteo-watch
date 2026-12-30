// Offline tests of rain totals, extremes and shared links.
import assert from "node:assert/strict";
import { test } from "node:test";
import { extremes, rainTotal } from "../site/js/extremes.js";
import { HOUR, fromLink, toLink } from "../site/js/model.js";

const T = Date.parse("2026-12-28T23:00:00Z");
/** Hourly rows that end at T. */
const rows = (field, values) => values.map((v, i) => ({ t: T - (values.length - 1 - i) * HOUR, temp: null, wind: null, rain: null, [field]: v }));

test("rain totals need complete hours", () => {
  assert.equal(rainTotal(rows("rain", [9, 1, 1, 1, 1, 1, 1.1]), 6, T).value, 6.1);
  assert.equal(rainTotal(rows("rain", [1, 1, null, 1, 1, 1]), 6, T), null);
  assert.equal(rainTotal(rows("rain", [1, 1, 1, 1, 1, 1]), 6, T + 3 * HOUR), null); // too old
  const day = Array(24).fill(1);
  assert.equal(rainTotal(rows("rain", day), 24, T).value, 24);
  day[3] = day[4] = null;
  assert.deepEqual([rainTotal(rows("rain", day), 24, T).value, rainTotal(rows("rain", day), 24, T).hours], [22, 22]);
  day[5] = null;
  assert.equal(rainTotal(rows("rain", day), 24, T), null);
});

test("a station that has not sent the last hour is still counted", () => {
  assert.deepEqual(rainTotal(rows("rain", [1, 1, 1, 1, 1, 1, null]), 6, T), { value: 6, t: T - HOUR, hours: 6 });
});

const s = (id, field, values) => ({ id, name: id, rows: rows(field, values) });
test("extremes rank stations and leave out sensor errors", () => {
  const x = extremes([s("a", "temp", [5, 12]), s("b", "temp", [-3, 9]), s("bad", "temp", [88, -60, 7]),
    s("dry", "rain", Array(24).fill(0)), s("wet", "rain", Array(24).fill(0.5))], T);
  assert.deepEqual(x.hot.map((e) => [e.id, e.value]), [["a", 12], ["b", 9], ["bad", 7]]);
  assert.deepEqual([x.cold[0].id, x.cold[0].value, x.cold[0].t], ["b", -3, T - HOUR]);
  assert.deepEqual(x.rain.map((e) => [e.id, e.value]), [["wet", 12]]);
  assert.deepEqual(x.wind, []);
});

test("rain with hours missing is the least that fell, and never no rain", async () => {
  const { dryText } = await import("../site/js/extremes.js");
  const some = extremes([s("part", "rain", [...Array(16).fill(null), ...Array(8).fill(0.5)]), s("dry", "rain", Array(24).fill(0))], T);
  assert.deepEqual(some.rain.map((e) => [e.id, e.value, e.hours, e.least]), [["part", 4, 8, true]]);
  assert.deepEqual([some.whole, some.of], [1, 2]);
  assert.equal(dryText(extremes([s("a", "rain", Array(24).fill(null))], T)), "Sem dados suficientes");
  assert.equal(dryText(extremes([s("a", "rain", Array(24).fill(0)), s("b", "rain", Array(24).fill(null))], T)), "Sem chuva em 1 de 2 estações");
  assert.equal(dryText(extremes([s("a", "rain", Array(24).fill(0))], T)), "Sem chuva registada");
});

test("a shared link restores the view and ignores bad values", () => {
  const products = { ir: 1 };
  const view = { main: "a", product: "ir", dots: "rain24", area: "ACE", station: "1200501", t: T + HOUR };
  assert.deepEqual(fromLink(`#${toLink(view)}`, products, T), { ...view, expired: false });
  assert.deepEqual(fromLink("#regiao=x&imagem=toString&estacoes=__proto__&area=<b>&estacao=1;2&hora=zz", products, T), {});
  assert.deepEqual(fromLink("#hora=2026-12-20T10:00Z", products, T), { expired: true, t: null });
  assert.deepEqual(fromLink("", products, T), {});
});
