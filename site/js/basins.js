// River basins: reading of the files, order of the units and words. Pure functions, tested in tests/.
import { esc, fmt, HOUR, local } from "./model.js";

/** Periods of rain, in hours, in the order of the rare values of the index. */
export const WINDOWS = [24, 48, 72];
/** A forecast read longer ago is not shown. */
export const OLD = 12 * HOUR;
export const GROUPS = { shared: "Rios internacionais", national: "Rios nacionais", coast: "Ribeiras da costa", madeira: "Ribeiras da Madeira", azores: "Ribeiras dos Açores" };

/** Forecast of each basin: {at, from, rain: Map(key → [{hours, mm, start}])}, or null when it is old. */
export function parseForecast(json, now) {
  const at = Date.parse(json?.read_at), from = Date.parse(json?.from);
  if (!Number.isFinite(at) || !Number.isFinite(from)) throw new Error("Chuva por bacia com formato diferente");
  if (now - at > OLD) return null;
  const rain = new Map(Object.entries(json.basins).map(([key, b]) => [key, WINDOWS.filter((h) => b[`h${h}`]).map((h) => ({ hours: h, mm: +b[`h${h}`][0], start: from + b[`h${h}`][1] * HOUR }))]));
  return { at, from, rain };
}

/** The period that comes closest to rare rain, as a part of the rain reached once in 10 years on average. */
export function closest(periods, rare) {
  if (!periods?.length || !rare) return null;
  return periods.map((p) => { const [ten, fifty] = rare.days[WINDOWS.indexOf(p.hours)]; return { ...p, ten, fifty, part: p.mm / ten }; }).reduce((a, b) => (b.part > a.part ? b : a));
}
export const verdict = (periods, rare) => {
  const over = (i) => periods.some((p) => p.mm >= rare.days[WINDOWS.indexOf(p.hours)][i]);
  return over(1) ? "A chuva prevista ultrapassa a que acontece, em média, uma vez em 50 anos." : over(0) ? "A chuva prevista ultrapassa a que acontece, em média, uma vez em 10 anos."
    : "A chuva prevista fica abaixo da que acontece, em média, uma vez em 10 anos.";
};
/** Value and note of one basin, for lists. */
export function line(periods, rare) {
  const c = closest(periods, rare), p = c ?? periods?.find((x) => x.hours === 48) ?? periods?.at(-1);
  if (!p) return { value: "–", note: "Sem previsão" };
  return { value: `${fmt(p.mm, 0)} mm em ${p.hours} h`, note: c ? `${fmt(100 * c.part, 0)} % da chuva de uma vez em 10 anos` : "Sem comparação com a chuva rara" };
}

/** Steps of colour of the map: part of the rain of once in 10 years. */
export const PARTS = { from: [0.25, 0.5, 0.75, 1], names: ["menos de 25 %", "25 a 50 %", "50 a 75 %", "75 a 100 %", "100 % ou mais"], colors: ["#1E4E61", "#276C88", "#3789AD", "#8CCAE6", "#F4FBFF"], none: "#3A525E" };
export const partColor = (part) => (part === null || part === undefined ? PARTS.none : PARTS.colors[PARTS.from.filter((x) => part >= x).length]);

/** Steps of colour where there is no rare rain to compare with: mm in 24 h. */
export const MM = { from: [10, 25, 50, 100], names: ["menos de 10", "10 a 25", "25 a 50", "50 a 100", "100 ou mais"] };
export const mmColor = (mm) => (mm === null || mm === undefined ? PARTS.none : PARTS.colors[MM.from.filter((x) => mm >= x).length]);

/** Pfafstetter codes: whether unit b sends its water to unit a. At the first different digit b must be
 *  higher, and the rest of a must be on the main river, which has only odd digits. */
export function upstream(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length) return true;
  return (b[i] ?? "1") > a[i] && [...a.slice(i)].every((c) => +c % 2 === 1);
}

const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Municipalities, basins and rivers whose name has the text, those that start with it first. */
export function search(text, places, towns) {
  const q = plain(text.trim());
  if (q.length < 2) return [];
  const all = [
    ...Object.entries(places.basins).map(([key, b]) => ({ name: b.name, note: "Bacia", hash: key })),
    ...places.rivers.map(([name, key, code]) => ({ name, note: `Na bacia: ${places.basins[key].name}`, hash: `${key}.${code}` })),
    ...towns.filter((t) => places.towns[t.code]).flatMap((t) => places.towns[t.code].map(([key, share]) => ({ name: t.name, note: `Município: ${share} % na bacia ${of(places.basins[key].name)}`, hash: key }))),
  ];
  const rank = (r) => { const n = plain(r.name), i = n.indexOf(q); return i < 0 ? 9 : i === 0 || n.startsWith(`rio ${q}`) ? 0 : n[i - 1] === " " ? 1 : 2; };
  return all.map((r) => [rank(r), r]).filter(([k]) => k < 9).sort((a, b) => a[0] - b[0]).slice(0, 8).map(([, r]) => r);
}
/** "Rio Lima" → "do rio Lima", "Ribeira X" → "da ribeira X". */
export const of = (name) => name.replace(/^(Rio|Ribeiro|Regato|Rego|Canal|Arroyo) /, (_, k) => `do ${k.toLowerCase()} `).replace(/^(Ribeira|Vala|Corga|Grota) /, (_, k) => `da ${k.toLowerCase()} `);

/** Basins of some municipalities, those with the largest share first; all when there are none chosen. */
export function basinsOf(codes, places) {
  const best = new Map();
  for (const c of codes) for (const [key, share, unit] of places.towns[c] ?? []) if (share > (best.get(key)?.share ?? 0)) best.set(key, { key, share, unit });
  return [...best.values()].sort((a, b) => b.share - a.share);
}

/** At most three basins for the panel: those of the municipalities, or those closest to rare rain.
 *  `name` is the tributary of a municipality when it has one: "Rio Vez, na bacia do rio Lima". */
export function nearest(codes, places, forecast, most = 3) {
  const part = (key) => closest(forecast?.rain.get(key), places.basins[key].rare)?.part ?? -1;
  const list = codes ? basinsOf(codes, places) : Object.keys(places.basins).map((key) => ({ key })).sort((a, b) => part(b.key) - part(a.key));
  return list.slice(0, most).map(({ key, unit }) => {
    const basin = places.basins[key], river = codes?.length === 1 && unit && places.rivers.find(([, k, code]) => k === key && code === unit)?.[0];
    return { name: river && river !== basin.name ? `${river}, na bacia ${of(basin.name)}` : basin.name, hash: hashOf(key, river ? unit : "0"), ...line(forecast?.rain.get(key), basin.rare) };
  });
}

/** Address of a unit: #lima is the whole basin, #lima.19 is its unit 19. */
export function parseHash(hash) {
  const m = /^#([a-z]{2,20}\d{0,3})(?:\.([1-9]{1,3}))?$/.exec(hash);
  return m ? { key: m[1], code: m[2] ?? "0" } : null;
}
export const hashOf = (key, code) => `#${key}${code === "0" ? "" : `.${code}`}`;

export const span = (hours) => { const q = Math.round(hours * 60); return q < 60 ? `${q} min` : `${Math.floor(q / 60)} h${q % 60 ? ` ${String(q % 60).padStart(2, "0")}` : ""}`; };
/** "sáb 2, às 23 h", in mainland time. */
export const moment = (t) => { const x = local(t); return `${x.week} ${x.day}, às ${+x.time.slice(0, 2)} h`; };

/** Bars of the forecast against rare rain. */
export function rainHtml(periods, rare) {
  const top = Math.max(...periods.map((p) => p.mm), ...periods.map((p) => rare.days[WINDOWS.indexOf(p.hours)][1])) * 1.04, at = (v) => `${((100 * v) / top).toFixed(1)}%`;
  return `<div class="rainkey"><span><i></i>Prevista</span><span><u></u>Uma vez em 10 anos</span><span><u class="b"></u>Uma vez em 50 anos</span></div><div class="bars">${periods.map((p) => {
    const [ten, fifty] = rare.days[WINDOWS.indexOf(p.hours)];
    return `<div><span>${p.hours} h</span><span class="track" role="img" aria-label="Previstos ${fmt(p.mm, 0)} mm. Uma vez em 10 anos: ${esc(ten)} mm. Uma vez em 50 anos: ${esc(fifty)} mm"><i style="width:${at(p.mm)}"></i><u style="left:${at(ten)}"><em>${esc(ten)}</em></u><u class="b" style="left:${at(fifty)}"><em>${esc(fifty)}</em></u></span><b>${fmt(p.mm, 0)} mm</b></div>`;
  }).join("")}</div>`;
}

/** Place on the drawing of a basin of a point of the Web Mercator square, from 0 to 1 in both directions. */
export function spot(geo, u, v) {
  const a = (u - geo.at[0]) / geo.scale, b = (v - geo.at[1]) / geo.scale, terms = [1, a, b, a * a, a * b, b * b, a ** 3, a * a * b, a * b * b, b ** 3];
  return [geo.x, geo.y].map((c) => c.reduce((sum, k, i) => sum + k * terms[i], 0));
}
/** Map tiles of 256 pixels that touch the view, with the matrix that fits each one to the drawing. px: units of the drawing in one pixel. */
export function tiles(geo, view, px) {
  const z = Math.max(6, Math.min(18, Math.round(Math.log2(Math.abs(geo.x[1]) / geo.scale / (256 * px))))), n = 2 ** z, out = [];
  const [x0, y0, x1, y1] = geo.box.map((c) => Math.floor(c * n));
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const [p, q, r, s] = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]].map(([i, j]) => spot(geo, i / n, j / n)), xs = [p[0], q[0], r[0], s[0]], ys = [p[1], q[1], r[1], s[1]];
    if (Math.max(...xs) < view[0] || Math.min(...xs) > view[0] + view[2] || Math.max(...ys) < view[1] || Math.min(...ys) > view[1] + view[3]) continue;
    out.push({ z, x, y, matrix: [q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]].map((d) => d / 256).concat(p).map((d) => +d.toPrecision(7)) });
  }
  return out;
}
