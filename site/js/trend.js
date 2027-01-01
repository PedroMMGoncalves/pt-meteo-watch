// Change of a station in the last 3 h, with an arrow. Pure functions, tested in tests/.
import { fmt, HOUR } from "./model.js";

export const SPAN = 3;
/** unit, decimals and the change from which the arrow is not level */
const FIELDS = { temp: ["°C", 1, 1], press: ["hPa", 1, 0.5], wind: ["km/h", 0, 5] };

/** Difference between the last value, at most 2 h old, and the one 3 h before it; null without both. */
export function change(rows, field, now) {
  const last = rows?.findLast((r) => r.t <= now && (r[field] ?? null) !== null);
  if (!last || now - last.t > 2 * HOUR) return null;
  const before = rows.find((r) => r.t === last.t - SPAN * HOUR)?.[field] ?? null;
  return before === null ? null : last[field] - before;
}
export function html(rows, field, now) {
  const d = change(rows, field, now), [unit, digits, level] = FIELDS[field];
  if (d === null) return "";
  const [arrow, word] = Math.abs(d) < level ? ["→", "estável"] : d > 0 ? ["↑", "a subir"] : ["↓", "a descer"], text = fmt(Math.abs(d), digits), zero = !/[1-9]/.test(text);
  return `<small class="trend"><span aria-hidden="true">${arrow}</span><span class="vh">${word},</span> ${zero ? "" : d > 0 ? "+" : "−"}${text}\u00a0${unit} em ${SPAN}\u00a0h</small>`;
}
