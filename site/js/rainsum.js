// Rain of the last 7 and 30 days at the stations, from the file of scripts/rain.py.
// Missing hours are never filled, so an incomplete total is a lower limit and says so.
// The functions above "loading" are pure and tested in tests/.
import { fmt, HOUR, utc } from "./model.js";
import { get } from "./satellite.js";

export const DAYS = { rain7: 7, rain30: 30 };
/** Share of the hours from which a total is drawn as such: 22 of 24, as for 24 h. */
const ENOUGH = 22 / 24;

export function parseSums(text) {
  const [head, ...lines] = text.trim().split("\n").map((l) => l.trim().split(","));
  if (head.join() !== "idEstacao,end,since,rain_7d,hours_7d,rain_30d,hours_30d") throw new Error("Totais de chuva com formato diferente");
  return new Map(lines.map(([id, end, since, r7, h7, r30, h30]) => {
    const sum = (v, n, days) => ({ value: v === "" ? null : +v, n: +n, hours: days * 24, enough: +n >= ENOUGH * days * 24 });
    return [id, { end: utc(end), since: utc(since), rain7: sum(r7, h7, 7), rain30: sum(r30, h30, 30) }];
  }));
}

/** Days with data, for people: "1,5 dias". */
const days = (n) => `${fmt(n / 24)} ${n > 12 && n < 36 ? "dia" : "dias"}`;
export function sumText(x) {
  if (!x || x.value === null) return "sem dados";
  if (x.n === x.hours) return `${fmt(x.value)} mm, com todas as horas`;
  return `${x.value > 0 ? `pelo menos ${fmt(x.value)} mm` : "sem chuva nas horas medidas"}, com ${x.n} de ${x.hours} h (${days(x.n)} de ${x.hours / 24})`;
}

/** What the archive covers of the period: the newest hour, and since when there are data. */
export function coverage(sums, field) {
  const all = [...sums.values()];
  if (!all.length) return null;
  const { end } = all[0], start = end - DAYS[field] * 24 * HOUR, since = Math.max(start, Math.min(...all.map((x) => x.since)) - HOUR);
  return { end, since, whole: since <= start, days: (end - since) / (24 * HOUR), enough: all.filter((x) => x[field].enough).length, count: all.length };
}

// -------------------------------------------------------------------- loading

export const loadSums = async (archive) => parseSums(await (await get(`${archive}series/rain.csv`, { cache: "no-cache" })).text());
