// Up to three series side by side, each one a station in a year, with the usual value of the station
// calculated from its own months. Pure functions, tested in tests/.
import { areaName, esc, fmt, fmtColumn } from "./model.js";
import { doubtOf } from "./history.js";

export const MOST = 3, NORMAL = [1981, 2010], WHOLE = 24, SOME = 10;
/** name, unit, decimals, title of the chart, column with the days measured, and how to sum up a year */
export const MEASURES = {
  rain: ["Chuva", "mm", 1, "Chuva do mês", "days_rain", "sum"], temp: ["Temperatura média", "°C", 1, "Temperatura média do mês", "days_temp", "mean"],
  tmax: ["Máxima", "°C", 1, "Média das temperaturas máximas", "days_temp", "mean"], tmin: ["Mínima", "°C", 1, "Média das temperaturas mínimas", "days_temp", "mean"],
  humidity: ["Humidade", "%", 0, "Humidade relativa média", "", "mean"], wind_max: ["Vento máximo", "km/h", 0, "Vento máximo numa hora do mês", "days_wind", "max"], radiation: ["Radiação solar", "MJ/m²", 1, "Radiação solar, média por dia", "", "mean"],
};
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** Passed the check for colour blindness on the background of the cards. Each has its own shape too. */
export const COLORS = ["#3987e5", "#d55181", "#8fa31e"];
export const link = (list, m) => `#comparar=${list.map((s) => `${s.id}:${s.year}`).join(",")}${m === "rain" ? "" : `&ver=${m}`}`;
/** [{id, year}] of an address */
export const parseList = (text) => (text ?? "").split(",").map((t) => t.match(/^((?:snirh|ipma)-\w+):(\d{4})$/)).filter(Boolean).slice(0, MOST).map(([, id, year]) => ({ id, year }));

/** A month counts for rain only with every day, and for the others with 5 missing at most. */
export function monthValue(row, m) {
  const v = row?.[m] ?? null, count = MEASURES[m][4];
  if (v === null || (m === "rain" && doubtOf(row, "rain"))) return null;
  const all = new Date(Date.UTC(+row.period.slice(0, 4), +row.period.slice(5), 0)).getUTCDate();
  return count && row[count] < (m === "rain" ? all : all - 5) ? null : v;
}
export function yearOf(rows, year, m) {
  const out = Array(12).fill(null);
  for (const r of rows) if (r.period.length === 7 && r.period.startsWith(year)) out[+r.period.slice(5) - 1] = monthValue(r, m);
  return out;
}
export const yearsOf = (rows, m) => [...new Set(rows.filter((r) => r.period.length === 7 && monthValue(r, m) !== null).map((r) => r.period.slice(0, 4)))].sort().reverse();
/** {years, values} of 1981-2010: a normal with 24 of the 30 years in every month, else a mean of fewer. */
export function usualOf(rows, m) {
  const by = Array.from({ length: 12 }, () => []);
  for (const r of rows) if (r.period.length === 7 && +r.period.slice(0, 4) >= NORMAL[0] && +r.period.slice(0, 4) <= NORMAL[1]) { const v = monthValue(r, m); if (v !== null) by[+r.period.slice(5) - 1].push(v); }
  const years = Math.min(...by.map((l) => l.length));
  return years < SOME ? null : { years, values: by.map((l) => l.reduce((a, b) => a + b, 0) / l.length) };
}
export const usualName = (u) => (u.years >= WHOLE ? `normal ${NORMAL.join("-")}` : `média de ${u.years} anos entre ${NORMAL[0]} e ${NORMAL[1]}`);
export function total(values, m) {
  if (values.includes(null)) return null;
  const how = MEASURES[m][5], sum = values.reduce((a, b) => a + b, 0);
  return how === "max" ? Math.max(...values) : how === "sum" ? sum : sum / 12;
}
export const mark = (k, x, y, r = 5) => [`<circle cx="${x}" cy="${y}" r="${r}" fill="${COLORS[0]}"/>`, `<rect x="${x - r + 0.5}" y="${y - r + 0.5}" width="${2 * r - 1}" height="${2 * r - 1}" fill="${COLORS[1]}"/>`, `<path d="M${x} ${y - r - 1}l${r + 1} ${2 * r}h-${2 * r + 2}z" fill="${COLORS[2]}"/>`][k];

/** `series`: [{name, year, values, usual}]. Usual values of the same station appear once.
 *  `above`: {svg, height, keys}, drawn over the chart. */
export function chartHtml(series, m, usual, above = { svg: "", height: 0, keys: "" }) {
  const [, unit, dec, title] = MEASURES[m], own = usual ? series.map((s, k) => ({ ...s, k })).filter((s, k) => s.usual && series.findIndex((o) => o.id === s.id) === k) : [];
  const all = [...series.flatMap((s) => s.values), ...own.flatMap((s) => s.usual.values)].filter((v) => v !== null);
  if (!all.length) return "<p>Sem meses completos desta medida nos anos escolhidos.</p>";
  const zero = ["rain", "wind_max", "radiation"].includes(m), top = Math.max(...all), base = zero ? 0 : Math.min(...all), step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => (top - base) / s <= 6) ?? 500;
  const lo = Math.floor(base / step) * step, hi = Math.max(Math.ceil(top / step) * step, lo + step), slot = 72, x = (i) => 50 + slot * (i + 0.5), y = (v) => 290 - (270 * (v - lo)) / (hi - lo);
  let out = "";
  for (let v = lo; v <= hi; v += step) out += `<path class="grid" d="M50 ${y(v).toFixed(1)}H914"/><text x="43" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmt(v, 0)}</text>`;
  out += MONTHS.map((n, i) => `<text x="${x(i)}" y="312" text-anchor="middle">${n}</text>`).join("");
  const tip = (s, i, v, note = s.year) => `<title>${esc(s.name)}, ${MONTHS[i]}, ${note}: ${fmt(v, dec)} ${unit}</title>`;
  series.forEach((s, k) => {
    if (m === "rain") { out += s.values.map((v, i) => { const c = x(i) + (k - (series.length - 1) / 2) * 20; return v === null ? `<text x="${c}" y="286" text-anchor="middle">–</text>` : `<rect x="${c - 9}" y="${y(v).toFixed(1)}" width="18" height="${Math.max(1, y(0) - y(v)).toFixed(1)}" rx="2" fill="${COLORS[k]}">${tip(s, i, v)}</rect>`; }).join(""); return; }
    let line = "", on = false;
    s.values.forEach((v, i) => { if (v === null) { on = false; return; } line += `${on ? "L" : "M"}${x(i)} ${y(v).toFixed(1)}`; on = true; });
    out += `<path d="${line}" fill="none" stroke="${COLORS[k]}" stroke-width="2"/>${s.values.map((v, i) => (v === null ? "" : `<g>${mark(k, x(i), +y(v).toFixed(1))}<circle cx="${x(i)}" cy="${y(v).toFixed(1)}" r="13" fill="transparent"/>${tip(s, i, v)}</g>`)).join("")}`;
  });
  const stroke = (s) => (own.length > 1 ? COLORS[s.k] : "#EFF5F7");
  out += own.map((s) => s.usual.values.map((v, i) => `<path d="M${x(i) - 32} ${y(v).toFixed(1)}h64" stroke="${stroke(s)}" stroke-width="2.5" stroke-dasharray="6 4">${tip(s, i, v, usualName(s.usual))}</path>`).join("")).join("");
  return `<div class="scroll" tabindex="0" role="group" aria-label="Gráfico"><svg class="compare" viewBox="0 ${-above.height} 920 ${320 + above.height}" role="img" aria-label="${title}, ${unit}. Os valores estão na tabela.">${above.svg}${out}</svg></div>
    <ul class="keys2">${series.map((s, k) => `<li><svg class="sym" viewBox="0 0 16 16" aria-hidden="true">${mark(k, 8, 8)}</svg> ${esc(s.name)}, ${s.year}</li>`).join("")}${own.map((s) => `<li><svg viewBox="0 0 24 6" width="24" height="6" aria-hidden="true"><path d="M0 3h24" stroke="${stroke(s)}" stroke-width="2.5" stroke-dasharray="6 4"/></svg> ${esc(s.name)}, ${usualName(s.usual)}</li>`).join("")}${above.keys}</ul>`;
}
export function tableHtml(series, m, usual) {
  const [, unit, dec, , , how] = MEASURES[m], f = (v) => (v === null ? "–" : fmtColumn(v, dec)), sum = { sum: "Total", mean: "Média", max: "Máximo" }[how];
  const against = (s) => {
    const t = total(s.values, m), u = s.usual && total(s.usual.values, m);
    if (t === null || !u || how === "max") return "–";
    return how === "sum" ? `${fmt((t / u) * 100, 0)} %` : `${t >= u ? "+" : "−"}${fmtColumn(Math.abs(t - u), dec)} ${unit}`;
  };
  const line = (name, values, end) => `<tr><td>${name}</td>${values.map((v) => `<td class="n">${f(v)}</td>`).join("")}<td class="n"><strong>${f(total(values, m))}</strong></td>${usual ? `<td class="n">${end}</td>` : ""}</tr>`;
  const own = usual ? series.filter((s, k) => s.usual && series.findIndex((o) => o.id === s.id) === k) : [];
  return `<div class="scroll" tabindex="0" role="group" aria-label="Tabela dos valores"><table class="stats"><thead><tr><th>Série, ${unit}</th>${MONTHS.map((n) => `<th class="n">${n}</th>`).join("")}<th class="n">${sum}</th>${usual ? '<th class="n">Face ao habitual</th>' : ""}</tr></thead>
    <tbody>${series.map((s) => line(`${esc(s.name)}, ${s.year}`, s.values, against(s))).join("")}${own.map((s) => line(`${esc(s.name)}, ${usualName(s.usual)}`, s.usual.values, "")).join("")}</tbody></table></div>`;
}
/** What has to be known before comparing. `loss`: rows of loss.csv by station. */
export function notesHtml(series, m, loss) {
  const names = (list) => [...new Set(list.map((s) => esc(s.name)))].join(", "), state = (s) => loss.get(s.id)?.state, out = ["Na chuva, um mês só aparece com todos os dias medidos. Nas outras medidas, pode ter até 5 dias em falta. O total do ano exige os 12 meses."];
  if (!MEASURES[m][4]) out.push("Nesta medida, o arquivo não guarda o número de dias medidos por mês: alguns meses podem estar incompletos.");
  if (m === "rain") {
    const late = series.filter((s) => s.year >= "2002"), less = late.filter((s) => state(s) === "less"), unsure = late.filter((s) => state(s) === "unsure");
    if (less.length) out.push(`<strong>Registam menos chuva do que antes de 2001: ${[...new Set(less.map((s) => `${esc(s.name)} (cerca de ${-loss.get(s.id).change} %)`))].join(", ")}.</strong> A diferença em relação a anos anteriores pode dever-se ao udómetro.`);
    if (unsure.length) out.push(`Não foi possível confirmar se os registos são comparáveis aos anteriores a 2001: ${names(unsure)}. Os valores podem ser demasiado baixos.`);
  }
  const none = series.filter((s) => !s.usual);
  if (none.length) out.push(`Sem anos suficientes para calcular o valor habitual desta medida: ${names(none)}.`);
  return out.map((t) => `<p class="muted">${t}</p>`).join("");
}
/** Stations by district, for a list to choose from. */
export function stationOptions(stations, chosen) {
  const by = new Map();
  for (const s of stations) by.set(s.area, [...(by.get(s.area) ?? []), s]);
  return [...by].map(([a, l]) => [areaName(a), l]).sort((a, b) => a[0].localeCompare(b[0], "pt")).map(([name, l]) => `<optgroup label="${esc(name)}">${l.sort((a, b) => a.name.localeCompare(b.name, "pt")).map((s) => `<option value="${esc(s.id)}"${s.id === chosen ? " selected" : ""}>${esc(s.name)}${s.id.startsWith("ipma") ? " (IPMA)" : ""}</option>`).join("")}</optgroup>`).join("");
}
