// Totals and extremes from the last 24 h of observations. No DOM.
import { HOUR } from "./model.js";

/** Hours that a rain total needs. The 24 h file ends with an hour that many stations
 *  have not sent yet, so 24 h accepts two missing hours; 6 h accepts none. */
const NEEDED = { 6: 6, 24: 22 };

/** Rain over the `hours` up to the last report at or before t (at most 2 h old), or
 *  null when hours are missing: a partial sum would look like less rain. */
export function rainTotal(rows, hours, t) {
  const last = rows.findLast((r) => r.t <= t && r.rain !== null);
  if (!last || t - last.t >= 2 * HOUR) return null;
  const known = rows.filter((r) => r.rain !== null && r.t <= last.t && r.t > last.t - hours * HOUR);
  if (known.length < NEEDED[hours]) return null;
  return { value: Math.round(known.reduce((a, r) => a + r.rain, 0) * 10) / 10, t: last.t, hours: known.length };
}

/** Values outside these limits are taken as sensor errors and left out of the ranking.
 *  Portuguese records are about -16 and 47 °C; the observations have no quality control. */
const PLAUSIBLE = { temp: [-20, 50], wind: [0, 200], rain: [0, 150] };
export const plausible = (field, v) => v !== null && v >= PLAUSIBLE[field][0] && v <= PLAUSIBLE[field][1];

/** The three most extreme stations of each kind.
 *  @param list [{id, name, rows}] */
export function extremes(list, now) {
  const peak = (field, sign) => list.flatMap(({ id, name, rows }) => {
    const known = rows.filter((r) => plausible(field, r[field]) && r.t > now - 25 * HOUR);
    if (!known.length) return [];
    const best = known.reduce((a, b) => ((b[field] - a[field]) * sign > 0 ? b : a));
    return [{ id, name, value: best[field], t: best.t }];
  }).sort((a, b) => (b.value - a.value) * sign).slice(0, 3);
  const rain = list.filter(({ rows }) => rows.every((r) => r.rain === null || plausible("rain", r.rain)))
    .flatMap(({ id, name, rows }) => { const x = rainTotal(rows, 24, now); return x && x.value > 0 ? [{ id, name, ...x }] : []; })
    .sort((a, b) => b.value - a.value).slice(0, 3);
  return { rain, hot: peak("temp", 1), cold: peak("temp", -1), wind: peak("wind", 1) };
}
