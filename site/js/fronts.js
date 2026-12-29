// Weather fronts drawn by forecasters: analyses of Deutscher Wetterdienst (DWD) and forecasts
// of NOAA. Both publish only images, which scripts/fronts.py turns into outlines.
import { HOUR } from "./model.js";

export const COLD = 1, WARM = 2, OCCLUDED = 3;
export const FRONTS = { [COLD]: ["Fria", "#6AA5FF"], [WARM]: ["Quente", "#FF6B6B"], [OCCLUDED]: ["Oclusa", "#F29BF2"] };

/** Chart to show at time t, or null. Up to now it is the last analysis before t, for at most
 *  12 h (or the next one, for 3 h). Otherwise it is the chart closest in time, up to 12 h
 *  away: the fronts are not moved between charts. */
export function chartAt(charts, t, now) {
  const list = (charts ?? []).map((chart) => ({ chart, d: Date.parse(chart.valid) - t }));
  const nearest = (some) => some.reduce((a, c) => (!a || Math.abs(c.d) < Math.abs(a.d) ? c : a), null)?.chart ?? null;
  if (t <= now + 60e3) {
    const analyses = list.filter(({ chart, d }) => !chart.hours && d >= -12 * HOUR && d <= 3 * HOUR);
    const before = analyses.filter(({ d }) => d <= 0);
    if (analyses.length) return nearest(before.length ? before : analyses);
  }
  return nearest(list.filter(({ d }) => Math.abs(d) <= 12 * HOUR));
}
