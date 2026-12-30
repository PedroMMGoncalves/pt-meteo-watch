// One day, or the days of a storm: what every station measured, on a map, and how it compares with
// the history of the same station. The two networks are never joined. Pure functions, tested in tests/.
import { areaName, colorOf, esc, fmt, fmtColumn, HOUR, regionOf } from "./model.js";
import { fromDays, midnight, plus, parseYear } from "./event.js";
import { periodName, scaleOf } from "./stats.js";
import { doubtOf, link as historyLink } from "./history.js";

export { parseYear };
const DAY = 24 * HOUR;
/** name, unit, decimals and the sentence of the card */
export const MEASURES = { rain: ["Chuva", "mm", 1, "Chuva em 24 h"], wind_max: ["Vento", "km/h", 0, "Vento máximo numa hora"], tmax: ["Máxima", "°C", 1, "Temperatura máxima"], tmin: ["Mínima", "°C", 1, "Temperatura mínima"] };
export const NETS = { S: "SNIRH", I: "IPMA" };
const WEEK = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
export const link = (day, m = "", s = "") => `#dia=${day}${m && m !== "rain" ? `&ver=${m}` : ""}${s ? `&em=${s}` : ""}`;
export const longDay = (day) => `${WEEK[new Date(day).getUTCDay()]}, ${periodName(day)}`;
const short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
const low = (m) => m === "tmin";
/** Five days around one, without going past the last with data. */
export function around(day, last, n = 5) {
  const end = plus(day, 2) > last ? (day > last ? day : last) : plus(day, 2);
  return Array.from({ length: n }, (_, i) => plus(end, i - n + 1));
}
/** Days of a storm: rain is dated by the reading at 09:00, so it has one more. */
export function stormDays({ from, to, shown }, m) {
  const [a, b] = shown ?? [from, to], out = [];
  for (let d = m === "rain" ? plus(a, 1) : a; d <= (m === "rain" ? plus(b, 1) : b); d = plus(d, 1)) out.push(d);
  return out;
}

/** Values of SNIRH: [{id, values, doubt}] for the days, from the rows of parseYear. */
export function snirhRows(rows, m, days) {
  const by = new Map();
  for (const r of rows) if (r.variable === m) days.forEach((d, i) => {
    if (+d.slice(0, 4) !== r.year) return;
    const k = Math.round((Date.parse(d) - Date.UTC(r.year, 0)) / DAY), o = by.get(r.id) ?? { id: r.id, values: days.map(() => null), doubt: days.map(() => false) };
    o.values[i] = r.values[k] ?? null; o.doubt[i] = !!r.doubt?.[k];
    by.set(r.id, o);
  });
  return [...by.values()].filter((r) => r.values.some((v) => v !== null));
}
/** The same of IPMA, from [{day, rows}]. Rain without the 24 hours stays out, as it is not a total. */
export function ipmaRows(files, m, ids) {
  return (fromDays(files, ids)[m] ?? []).map((r) => ({ id: r.id, values: r.values.map((v, i) => (m === "rain" && files[i].rows?.find((x) => x.idEstacao === r.id)?.rain_hours < 24 ? null : v)), doubt: r.values.map(() => false) })).filter((r) => r.values.some((v) => v !== null));
}
/** Those with a value on day i (or a whole sum, "t"), the most extreme first and the doubtful last. */
export function ranked(rows, m, i) {
  const v = (r) => (i === "t" ? (r.values.includes(null) ? null : r.values.reduce((a, b) => a + b, 0)) : r.values[i]), q = (r) => (i === "t" ? r.doubt.some(Boolean) : r.doubt[i]);
  return rows.map((r) => ({ ...r, v: v(r), q: q(r) })).filter((r) => r.v !== null).sort((a, b) => a.q - b.q || (low(m) ? a.v - b.v : b.v - a.v));
}

/** Place of a value in the days of a station: {rank, days, record: [value, day], years: [[value, day]]}.
 *  Doubtful days do not count, nor do the days on the page, except the value itself. */
export function placeOf(rows, m, value, skip) {
  const best = new Map(), count = new Map(), out = new Set(skip);
  let ahead = 0, n = 0;
  for (const r of rows) {
    const v = r[m];
    if (v === null || v === undefined || doubtOf(r, m)) continue;
    const y = r.date.slice(0, 4);
    count.set(y, (count.get(y) ?? 0) + 1); n++;
    if (out.has(r.date)) continue;
    if (low(m) ? v < value : v > value) ahead++;
    if (!best.has(y) || (low(m) ? v < best.get(y)[0] : v > best.get(y)[0])) best.set(y, [v, r.date]);
  }
  const record = [...best.values()].reduce((a, b) => (!a || (low(m) ? b[0] < a[0] : b[0] > a[0]) ? b : a), null);
  return { rank: ahead + 1, days: n, record, years: [...best].filter(([y]) => count.get(y) >= 300).map(([, b]) => b).sort((a, b) => a[1].localeCompare(b[1])) };
}

// ------------------------------------------------------------------------ html

export const BOX = { c: [-9.6, 36.9, -6.1, 42.2], m: [-17.35, 32.35, -16.2, 33.15], a: [-31.4, 36.85, -24.9, 39.8] };
const W = 400;
export const heightOf = ([w, s, e, n]) => Math.round((W * (n - s)) / ((e - w) * Math.cos((((s + n) / 2) * Math.PI) / 180)));
export const project = (region, lon, lat) => { const [w, s, e, n] = BOX[region]; return [((lon - w) / (e - w)) * W, ((n - lat) / (n - s)) * heightOf(BOX[region])]; };
/** Stations over the limits of the districts. `list` comes from ranked(). */
export function mapHtml(list, at, m, region, features, chosen, total) {
  const scale = scaleOf(m, total ? "month" : "day"), H = heightOf(BOX[region]), xy = (lon, lat) => project(region, lon, lat).map((v) => v.toFixed(1)).join(" ");
  const rings = (f) => (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates]).map((p) => p[0]);
  const land = features.filter((f) => regionOf(f.properties.code) === region).map((f) => `<path d="${rings(f).map((r) => `M${r.filter((_, i) => i % 2 === 0 || r.length < 40).map(([a, b]) => xy(a, b)).join("L")}Z`).join("")}"/>`).join("");
  const dot = (r) => { const s = at.get(r.id), [x, y] = project(region, s.lon, s.lat), on = r.id === chosen; return `<circle data-id="${esc(r.id)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${on ? 7 : 4.5}" fill="${r.q ? "none" : colorOf(scale, r.v) ?? "#1B2A34"}" class="${on ? "on" : ""}${r.q ? " none" : ""}"><title>${esc(s.name)}: ${fmt(r.v, MEASURES[m][2])} ${MEASURES[m][1]}${r.q ? ", duvidoso" : ""}</title></circle>`; };
  const order = [...list].reverse().sort((a, b) => (a.id === chosen) - (b.id === chosen));
  return `<svg class="stationmap daymap ${H > W ? "upright" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa: ${MEASURES[m][3].toLowerCase()}, em ${list.length} estações. Os valores estão na tabela."><image id="under" width="${W}" height="${H}" preserveAspectRatio="none"/>${land}<image id="over" width="${W}" height="${H}" preserveAspectRatio="none"/>${order.map(dot).join("")}</svg>
    <div class="ramp" aria-hidden="true">${scale.colors.map((c, i) => `<span><i style="background:${c ?? "#1B2A34"}"></i>${i ? fmt(scale.from[i - 1]) : `&lt;${fmt(scale.from[0])}`}</span>`).join("")}</div>`;
}

export function tableHtml(list, at, m, days, i, chosen, more) {
  const [, , dec] = MEASURES[m], sum = m === "rain", f = (v, q) => `${v === null ? "–" : fmtColumn(v, dec)}${q ? " ?" : ""}`, all = (r) => (r.values.includes(null) ? null : r.values.reduce((a, b) => a + b, 0));
  const line = (r) => `<tr${r.id === chosen ? ' class="on"' : ""}><td><button type="button" data-id="${esc(r.id)}">${esc(at.get(r.id).name)}</button> <small>${esc(areaName(at.get(r.id).area))}</small></td>${r.values.map((v, k) => `<td class="n">${k === i ? `<strong>${f(v, r.doubt[k])}</strong>` : f(v, r.doubt[k])}</td>`).join("")}${sum ? `<td class="n">${i === "t" ? `<strong>${f(all(r))}</strong>` : f(all(r))}</td>` : ""}</tr>`;
  return `<div class="scroll${more ? " tall" : ""}" tabindex="0" role="group" aria-label="Tabela das estações"><table class="stats"><thead><tr><th>Estação</th>${days.map((d, k) => `<th class="n"${k === i ? ' aria-current="date"' : ""}>${short(d)}</th>`).join("")}${sum ? '<th class="n">Total</th>' : ""}</tr></thead><tbody>${(more ? list : list.slice(0, 10)).map(line).join("")}</tbody></table></div>
    ${list.length > 10 ? `<button type="button" class="print" id="dayall">${more ? "Mostrar só 10" : `Mostrar as ${list.length} estações`}</button>` : ""}`;
}

/** The value of a station next to the most extreme day of each of its years. */
export function placeHtml(place, m, value) {
  const [, unit, dec] = MEASURES[m], f = (v) => fmt(v, dec), what = low(m) ? "mais baixo" : "mais alto";
  if (place.years.length < 5) return `<p class="muted">Só ${place.years.length === 1 ? "um ano" : `${place.years.length} anos`} com pelo menos 300 dias medidos: são poucos para comparar com a história da estação.</p>`;
  const all = [...place.years.map((y) => y[0]), value], zero = m === "rain" || m === "wind_max", hi = Math.max(...all), lo = zero ? 0 : Math.min(...all), room = Math.max((hi - lo) * 0.06, 1), a = zero ? 0 : lo - room, b = hi + room;
  const x = (v) => 10 + (680 * (v - a)) / (b - a), step = [1, 2, 5, 10, 20, 25, 50, 100].find((s) => (b - a) / s <= 8) ?? 200, ticks = [];
  for (let v = Math.ceil(a / step) * step; v <= b; v += step) ticks.push(v);
  return `<p class="muted">Cada traço é o dia ${what} de um ano (${place.years.length} anos)</p>
    <svg class="placeline" viewBox="0 0 700 70" role="img" aria-label="${f(value)} ${unit}, entre os valores do dia ${what} de cada ano, de ${f(Math.min(...place.years.map((y) => y[0])))} a ${f(Math.max(...place.years.map((y) => y[0])))} ${unit}"><path class="axis" d="M10 44H690"/>
      ${place.years.map(([v, d]) => `<g><rect x="${x(v) - 5}" y="18" width="10" height="28" fill="transparent"/><path class="year" d="M${x(v).toFixed(1)} 24V44"/><title>${periodName(d)}: ${f(v)} ${unit}</title></g>`).join("")}
      <path class="here" d="M${x(value).toFixed(1)} 18V44"/><text class="hereval" x="${Math.min(Math.max(x(value), 26), 674).toFixed(1)}" y="13" text-anchor="middle">${f(value)}</text>${ticks.map((t) => `<text x="${x(t).toFixed(1)}" y="64" text-anchor="middle">${fmt(t, 0)}</text>`).join("")}</svg>`;
}
/** Card of the station: its value of the day, its place and the record on other days. */
export function stationHtml(s, r, m, day, place, notes, options) {
  const [, unit, dec, name] = MEASURES[m], card = (value, note) => `<div class="stat"><strong>${value}</strong><small>${note}</small></div>`, f = (v) => `${fmt(v, dec)}\u00a0${unit}`;
  return `<label class="pickstation">Estação<select id="daystation">${options}</select></label>
    <div class="cards">${card(r.v === null ? "–" : `${f(r.v)}${r.q ? " ?" : ""}`, `${name}, ${periodName(day)}`)}
    ${place && r.v !== null ? `${card(`${fmt(place.rank, 0)}.º`, `valor ${low(m) ? "mais baixo" : "mais alto"} em ${fmt(place.days, 0)} dias medidos`)}${place.record ? card(f(place.record[0]), `${low(m) ? "mínimo" : "máximo"} dos outros dias, ${periodName(place.record[1])}`) : ""}` : ""}</div>
    ${place && r.v !== null ? placeHtml(place, m, r.v) : ""}${r.q ? "<p><strong>? é um valor duvidoso:</strong> está muito longe do que as estações vizinhas mediram. Não entra na lista principal.</p>" : ""}${notes.map((n) => `<p class="muted">${n}</p>`).join("")}
    <p><a href="${s.net === "S" ? historyLink(s.id, day.slice(0, 7)) : `#estacao=${s.id}`}">Ver a ficha da estação</a></p>`;
}

/** Gusts of an aerodrome in the days on the page: the gust, or the mean wind when none was reported. */
export function gustsHtml(reports, days) {
  const a = midnight(days[0]), b = midnight(plus(days.at(-1), 1)), list = reports.filter((r) => r.t >= a && r.t < b && (r.gust ?? r.wind) !== null).map((r) => [r.t, r.gust ?? r.wind, r.gust !== null]);
  if (!list.length) return '<p class="muted">Sem comunicados com vento nestes dias.</p>';
  const best = list.reduce((x, y) => (y[1] > x[1] ? y : x)), step = [10, 20, 40, 50].find((s) => s * 3 >= best[1]) ?? 80, max = Math.ceil(best[1] / step) * step, x = (t) => 40 + (650 * (t - a)) / (b - a), y = (v) => 180 - (160 * v) / max;
  let line = "", last = -Infinity, grid = "";
  for (const [t, v] of list) { line += `${t - last > 1.6 * HOUR ? "M" : "L"}${x(t).toFixed(1)} ${y(v).toFixed(1)}`; last = t; }
  for (let v = 0; v <= max; v += step) grid += `<path class="grid" d="M40 ${y(v)}H690"/><text x="34" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  for (const d of days) { const t = midnight(d); grid += `<path class="grid" d="M${x(t).toFixed(1)} 20V180"/><text x="${x(t + DAY / 2).toFixed(1)}" y="202" text-anchor="middle">${short(d)}</text>`; }
  const text = `${fmt(best[1], 0)} km/h`, right = x(best[0]) > 560;
  return `<div class="scroll" tabindex="0" role="group" aria-label="Gráfico do vento"><svg class="gustline" viewBox="0 0 700 210" role="img" aria-label="Vento de ${short(days[0])} a ${short(days.at(-1))}. Mais forte: ${text}, a ${short(new Date(best[0]).toISOString().slice(0, 10))}">${grid}<path class="line" d="${line}"/><circle cx="${x(best[0]).toFixed(1)}" cy="${y(best[1]).toFixed(1)}" r="4.5"/><text class="hereval" x="${(x(best[0]) + (right ? -9 : 9)).toFixed(1)}" y="${(y(best[1]) + 4).toFixed(1)}" text-anchor="${right ? "end" : "start"}">${text}</text></svg></div>
    <p class="muted">Rajada comunicada, ou vento médio quando não houve rajada no comunicado.</p>`;
}
