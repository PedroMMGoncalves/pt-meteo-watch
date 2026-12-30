// The Excel workbooks of the archive pages: what goes in each sheet, chart and note. The file itself
// is written by xlsx.js. Loaded only when someone asks for a workbook. No meaning depends on a colour:
// a value with a background also has a sign (≥, ?, ≈) and a text in the column "Observações".
import * as cl from "./climate.js";
import * as cp from "./compare.js";
import { areaName, fmt } from "./model.js";
import { range, serial, workbook } from "./xlsx.js";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const DARK = "17384A", INC = "E7E9EB", DBT = "E6DDF0", EST = "DCEBF5"; // none looks like a level of warning
const STYLES = {
  title: { bold: true, size: 16, color: DARK }, note: { color: "4D4D4D" }, h2: { bold: true, size: 13, color: DARK }, head: { bold: true, color: "FFFFFF", fill: DARK, h: "center", v: "center", wrap: true }, headl: { bold: true, color: "FFFFFF", fill: DARK, h: "left", v: "center", wrap: true, indent: 1 },
  label: { bold: true, h: "left", v: "top", indent: 1 }, wrap: { wrap: true, v: "top", h: "left", indent: 1 }, left: { h: "left", indent: 1 }, link: { color: "0B5C8A", under: true, h: "left", indent: 1 }, year: { fmt: "0", h: "left", indent: 1 }, date: { fmt: "dd/mm/yyyy", h: "left", indent: 1 }, first: { fmt: "#,##0.0", h: "left", indent: 1 },
  n0: { fmt: "#,##0" }, n1: { fmt: "#,##0.0" }, n2: { fmt: "0.00" }, geo: { fmt: "0.0000", h: "left", indent: 1 }, left0: { fmt: "#,##0", h: "left", indent: 1 }, b0: { fmt: "#,##0", bold: true }, b1: { fmt: "#,##0.0", bold: true },
  inc: { fmt: '"≥ "#,##0.0', fill: INC }, part: { fmt: "#,##0.0", fill: INC }, dbt: { fmt: '#,##0.0" ?"', fill: DBT }, both: { fmt: '"≥ "#,##0.0" ?"', fill: DBT }, est: { fmt: '"≈ "#,##0.0', fill: EST, italic: true }, dbt0: { fmt: '#,##0" ?"', fill: DBT },
};
const BLUE = "1F6FB2", LOW = "1F6FB2", MID = "4D4D4D", HIGH = "A23B72";
const NET = { I: "IPMA", S: "SNIRH", A: "Aeródromo (NOAA)" };
/** variable: heading, style, column with the number of days measured */
const FIELDS = {
  rain: ["Chuva (mm)", "n1", "days_rain", "chuva"], days_rain: ["Dias com registo de chuva", "n0"], n_rain: ["Horas com registo de chuva", "n0"],
  temp: ["Temperatura média (°C)", "n1", "days_temp", "temperatura"], tmin: ["Temperatura mínima (°C)", "n1", "days_temp"], tmax: ["Temperatura máxima (°C)", "n1", "days_temp"], days_temp: ["Dias com registo de temperatura", "n0"],
  wind: ["Vento médio (km/h)", "n1", "days_wind", "vento"], wind_max: ["Vento máximo (km/h)", "n1", "days_wind"], days_wind: ["Dias com registo de vento", "n0"],
  humidity: ["Humidade relativa (%)", "n1"], radiation: ["Radiação solar, por dia (MJ/m²)", "n2"], evaporation: ["Evaporação, por dia (mm)", "n1"], et0: ["Evapotranspiração calculada (mm)", "n1"],
};
const LONG = { rain: "chuva", temp: "temperatura média", tmin: "temperatura mínima", tmax: "temperatura máxima", wind: "vento médio", wind_max: "vento máximo", humidity: "humidade", radiation: "radiação", evaporation: "evaporação" };
const has = (v) => (v ?? null) !== null, isDay = (p) => p.length === 10, clean = (v) => (has(v) ? +v.toFixed(3) : null);
const daysOf = (p) => (p.length === 4 ? (Date.UTC(+p + 1, 0) - Date.UTC(+p, 0)) / 864e5 : new Date(Date.UTC(+p.slice(0, 4), +p.slice(5), 0)).getUTCDate());
const ptDate = (iso) => iso.split("-").reverse().join("/");
/** A date, or its text when Excel has no such date. */
const dateCell = (iso) => { const n = iso && isDay(iso) ? serial(iso) : null; return n === null ? { v: iso ? ptDate(iso) : null, s: "left" } : { v: n, s: "date" }; };

// ---------------------------------------------------------------------- sheets

const texts = (rows) => rows.map((row) => row.map((c) => (typeof c === "string" ? { v: c, s: "left" } : c)));
/** A sheet with a title, a line that explains it, and a table from the third row. `columns`: [name, width, "left"]. */
function table(name, title, note, id, columns, body, { first = 1, after = [], tab } = {}) {
  return { name, rows: [[{ v: title, s: "title" }], [{ v: note, s: "note" }], columns.map(([v, , left]) => ({ v, s: left ? "headl" : "head" })), ...texts(body), ...after], widths: columns.map(([, w]) => w), heights: { 0: 24, 1: 18, 2: Math.max(...columns.map(([v, w]) => Math.ceil((v.length * 1.15) / w))) > 2 ? 48 : 33 },
    freeze: [3, first], repeat: [3, 3], tab, tables: [{ name: id, row: 3, columns: columns.map(([v]) => v), count: body.length, about: note }] };
}
const doubtful = (r, k) => (/[a-z]/.test(r.doubt ?? "") ? r.doubt.split(" ").includes(k) : k === "rain" && !!r.doubt) || ((k === "tmin" || k === "tmax") && has(r.tmin) && has(r.tmax) && r.tmin > r.tmax);
/** What has to be known about a row, in words. */
export function remarks(r) {
  const p = r.date ?? r.period, out = [];
  if (isDay(p)) { if (has(r.rain) && has(r.n_rain) && r.n_rain < 24) out.push(`chuva em ${r.n_rain} de 24 h`); } else {
    for (const k of ["rain", "temp", "wind"]) { const [, , count, name] = FIELDS[k], n = r[count]; if ((has(r[k]) || (k === "temp" && has(r.tmax)) || (k === "wind" && has(r.wind_max))) && has(n) && n < daysOf(p)) out.push(`${name} em ${n} de ${daysOf(p)} dias`); }
  }
  if (/^\d+$/.test(r.doubt ?? "") && r.doubt !== "0") out.push(`chuva duvidosa em ${r.doubt} ${r.doubt === "1" ? "dia" : "dias"}`);
  const named = Object.keys(LONG).filter((k) => has(r[k]) && doubtful(r, k) && !(k === "rain" && /^\d+$/.test(r.doubt)));
  if (named.length) out.push(`${named.length > 1 ? "duvidosas" : "duvidosa"}: ${named.map((k) => LONG[k]).join(", ")}`.replace(/^duvidosa: (vento)/, "duvidoso: $1"));
  return out.join("; ");
}
const valueCell = (r, k) => {
  const v = clean(r[k]), p = r.date ?? r.period, [, style, count] = FIELDS[k];
  if (v === null || (v === 0 && k.startsWith("days_"))) return null; // nothing measured
  const bad = doubtful(r, k), few = isDay(p) ? k === "rain" && has(r.n_rain) && r.n_rain < 24 : count && has(r[count]) && r[count] < daysOf(p);
  const s = style !== "n1" ? style : k === "rain" ? (bad && few ? "both" : bad ? "dbt" : few ? "inc" : "n1") : bad ? "dbt" : few ? "part" : "n1";
  return { v, s };
};
const filled = (rows) => Object.keys(FIELDS).filter((k) => rows.some((r) => has(r[k]) && !(k.startsWith("days_") && r[k] === 0)));
const LEAD = { 4: [[["Ano", 9, 1]], (p) => [{ v: +p, s: "year" }]], 7: [[["Ano", 9, 1], ["Mês", 7, 1]], (p) => [{ v: +p.slice(0, 4), s: "year" }, { v: +p.slice(5), s: "year" }]], 10: [[["Data", 12, 1], ["Ano", 8, 1], ["Mês", 7, 1]], (p) => [dateCell(p), { v: +p.slice(0, 4), s: "year" }, { v: +p.slice(5, 7), s: "year" }]] };
/** Years, months or days of one station, or of several with `who` as the first columns of each row. */
function periodSheet(rows, name, title, id, whoColumns = [], who = () => []) {
  if (!rows.length) return null;
  const keys = filled(rows), size = (rows[0].date ?? rows[0].period).length, [columns, lead] = LEAD[size], said = rows.map(remarks), notes = said.some(Boolean);
  const body = rows.map((r, i) => [...who(r), ...lead(r.date ?? r.period), ...keys.map((k) => valueCell(r, k)), ...(notes ? [said[i] || null] : [])]);
  return table(name, title, notes ? "≥ faltam dias ou horas e o valor é um mínimo. ? valor duvidoso. Fundo cinzento: período incompleto. Ver as folhas Notas e a coluna Observações." : "Cada coluna tem a unidade no nome.", id,
    [...whoColumns, ...columns, ...keys.map((k) => [FIELDS[k][0], k === "et0" ? 19 : 14]), ...(notes ? [["Observações", 60, 1]] : [])], body, { first: whoColumns.length + columns.length });
}
/** Years in rows and months in columns, with the total or mean of the year as a formula. */
function matrixSheet(periods, k, name, title, id) {
  const years = cp.yearsOf(periods, k).reverse(), rain = k === "rain";
  if (!years.length) return null;
  const last = 3 + years.length, end = rain ? "Total do ano (mm)" : "Média do ano (°C)", all = years.map((y) => cp.yearOf(periods, y, k));
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length, ends = all.map((v) => (v.includes(null) ? "" : rain ? v.reduce((a, b) => a + b, 0) : mean(v)));
  const body = years.map((y, i) => [{ v: +y, s: "year" }, ...all[i].map((v) => (v === null ? null : { v: clean(v), s: "n1" })), { f: `IF(COUNT(B${i + 4}:M${i + 4})=12,${rain ? "SUM" : "AVERAGE"}(B${i + 4}:M${i + 4}),"")`, v: ends[i], s: "b1" }]);
  const under = [["Média", "AVERAGE", mean], ["Máximo", "MAX", (l) => Math.max(...l)], ["Mínimo", "MIN", (l) => Math.min(...l)], ["Anos com valor", "COUNT", (l) => l.length]].map(([label, fn, calc]) => [{ v: label, s: "label" }, ...Array.from({ length: 13 }, (_, j) => {
    const list = (j < 12 ? all.map((v) => v[j]) : ends).filter((v) => typeof v === "number"), at = `${String.fromCharCode(66 + j)}4:${String.fromCharCode(66 + j)}${last}`;
    return fn === "COUNT" ? { f: `COUNT(${at})`, v: list.length, s: "b0" } : { f: `IF(COUNT(${at})=0,"",${fn}(${at}))`, v: list.length ? calc(list) : "", s: "b1" };
  })]);
  const sheet = table(name, title, `Só meses ${rain ? "com todos os dias medidos e sem dúvidas" : "com 5 dias em falta, no máximo"}. O ${rain ? "total" : "valor"} do ano exige os 12 meses. Os outros meses estão na folha Meses.`, id, [["Ano", 16, 1], ...MONTHS.map((m) => [m, 9]), [end, 14]], body, { after: [[], ...under] });
  return { ...sheet, years, ends };
}
const NORMAL = { rain: "Chuva (mm)", tmin: "Temperatura mínima (°C)", temp: "Temperatura média (°C)", tmax: "Temperatura máxima (°C)" };
const origin = (v) => [v.official ? "Normal do IPMA" : "Calculada por PT Meteo Watch", v.official ? null : { v: v.years, s: "n0" }, v.doubt ? "Pode ser demasiado baixa: o udómetro pode registar menos chuva desde 2001" : null];
function normalSheet(list, periods = cl.PERIODS, several = false) {
  const flat = list.flatMap((s) => periods.flatMap((p) => Object.keys(NORMAL).flatMap((k) => (s.normals?.[p]?.[k] ? [{ s, p, k, v: s.normals[p][k] }] : []))));
  if (!flat.length) return null;
  const lead = several ? [["Estação", 34, 1], ["Rede", 9, 1]] : [], sheet = table("Normais", `Normais climatológicas${several ? "" : `, ${list[0].name}`}`, "Média de cada mês em 30 anos, com 24 anos no mínimo. Na chuva, o ano é o total dos 12 meses; na temperatura, a média.", "Normais",
    [...lead, ["Período", 12, 1], ["Medida", 26, 1], ...MONTHS.map((m) => [m, 8]), ["Ano", 10], ["Origem", 28, 1], ["Anos com valores", 11], ["Dúvidas", 62, 1]],
    flat.map(({ s, p, k, v }) => [...(several ? [s.name, NET[s.net]] : []), p, NORMAL[k], ...v.months.map((x) => ({ v: clean(x), s: "n1" })), { v: clean(v.year), s: v.doubt ? (k === "rain" ? "dbt0" : "dbt") : k === "rain" ? "b0" : "b1" }, ...origin(v)]), { first: lead.length + 2 });
  return { ...sheet, flat, lead: lead.length };
}
/** The meaning of the signs, the sources and the limits. */
function notesSheet(items) {
  const rows = [[{ v: "Notas", s: "title" }], [{ v: "Sinais, fontes e limites dos dados.", s: "note" }], [{ v: "Assunto", s: "headl" }, { v: "Explicação", s: "headl" }], ...items.map(([a, b, style]) => [style ? { v: a, s: style } : { v: a, s: "label" }, { v: b, s: "wrap", ...(/^https?:/.test(b) ? { to: b, s: "link" } : {}) }])];
  return { name: "Notas", grid: false, landscape: false, rows, widths: [28, 100], heights: { 0: 24, 2: 20, ...Object.fromEntries(items.map(([, b], i) => [i + 3, 15.75 * Math.max(1, Math.ceil(b.length / 110))])) }, freeze: [3, 0], repeat: [3, 3], tables: [] };
}
const SIGNS = [[12.3, "≥ Faltam dias (ou horas) nesse período. Na chuva, o valor real é igual ou superior.", "inc"], [12.3, "Fundo cinzento sem sinal: média ou extremo com dias em falta. A coluna Observações diz quantos dias há.", "part"], [12.3, "? Valor duvidoso: falhou um teste de qualidade, mas não foi apagado.", "dbt"]];
const ESTIMATED = [[12.3, "≈ Valor estimado a partir de outras estações, nunca de um modelo. Não foi medido.", "est"]];
const about = (nets, url) => [["Fontes", [nets.has("I") && "IPMA, Instituto Português do Mar e da Atmosfera", nets.has("S") && "SNIRH, Agência Portuguesa do Ambiente", nets.has("A") && "NOAA, Aviation Weather Center (comunicados METAR)"].filter(Boolean).join("; ") + ". Indique a fonte ao usar os dados."],
  ["Quem fez este ficheiro", "PT Meteo Watch, página independente e não oficial. Os valores passaram por um controlo de qualidade que não é do IPMA nem da APA. Não use para decisões de segurança."], ["Criado em", ptDate(new Date().toISOString().slice(0, 10))], ["Página", url]];

// ---------------------------------------------------------------------- charts

/** Heights and places of the charts beside the table of the sheet. */
const place = (list, column) => {
  let row = 2;
  return list.filter(Boolean).map((c) => { const high = c.kind === "bar" ? Math.max(12, 5 + c.series[0].cats.length) : 16, at = [column, row, column + 12, row + high]; row += high + 1; return { ...c, at }; });
};
const extreme = (cats, values, unit, digits = 0) => { const l = values.map((v, i) => [v, cats[i]]).filter(([v]) => v !== null).sort((a, b) => b[0] - a[0]); return l.length ? `Valor mais alto: ${fmt(l[0][0], digits)} ${unit} (${l[0][1]}). Mais baixo: ${fmt(l.at(-1)[0], digits)} ${unit} (${l.at(-1)[1]}).` : ""; };
/** Series of a chart in a column of a sheet. `from`: rows of the table to leave out at the top. */
const seriesOf = (sheet, cats, col, name, values, { from = 0, ...more }) => ({ name, nameRef: range(sheet, col, 3), cats, catsRef: range(sheet, 0, 4 + from, 0, 3 + from + cats.length), values, ref: range(sheet, col, 4 + from, col, 3 + from + cats.length), ...more });
const TRIO = [["tmax", { color: HIGH, marker: "triangle" }], ["temp", { color: MID, marker: "square", dash: "dash" }], ["tmin", { color: LOW, marker: "circle" }]];
/** Charts of the normals of one station, from the rows of the sheet Normais. */
function normalCharts(sheet) {
  if (!sheet) return [];
  const row = (p, k) => sheet.flat.findIndex((r) => r.p === p && r.k === k), newest = (k) => cl.PERIODS.find((p) => row(p, k) >= 0), one = (p, k, more) => {
    const i = row(p, k), c = sheet.lead + 2;
    return { name: NORMAL[k], nameRef: range("Normais", c - 1, i + 4), cats: MONTHS, catsRef: range("Normais", c, 3, c + 11, 3), values: sheet.flat[i].v.months, ref: range("Normais", c, i + 4, c + 11, i + 4), ...more };
  };
  const r = newest("rain"), t = newest("temp");
  return [r && { kind: "column", title: `Chuva de cada mês, normal ${r}`, unit: "mm", series: [one(r, "rain", { color: BLUE })], alt: `Colunas com a chuva normal de cada mês em ${r}. ${extreme(MONTHS, one(r, "rain").values, "mm")} Valores na folha Normais.` },
    t && { kind: "line", title: `Temperatura de cada mês, normal ${t}`, unit: "°C", series: TRIO.filter(([k]) => row(t, k) >= 0).map(([k, more]) => one(t, k, more)), alt: `Linhas com as temperaturas máxima, média e mínima normais de cada mês em ${t}. Temperatura média: ${extreme(MONTHS, one(t, "temp").values, "°C", 1)} Valores na folha Normais.` }];
}
function chartSheet(columns, body, title, note, charts) {
  const sheet = { ...table("Gráficos", title, note, "DadosDosGraficos", columns, body), grid: false, landscape: false };
  if (body.length) return { ...sheet, charts: place(charts, columns.length + 1), widths: [...columns.map(([, w]) => w), 3] };
  return { ...sheet, rows: sheet.rows.slice(0, 2), freeze: undefined, repeat: undefined, tables: [], widths: [], heights: { 0: 24, 1: 18 }, charts: place(charts, 0) }; // values in other sheets
}
/** One line for each year between the first and the last with a complete year. */
function yearCharts(rain, temp, name, more) {
  const got = new Map();
  for (const [k, m] of [["rain", rain], ["temp", temp]]) m?.years.forEach((y, i) => { if (m.ends[i] !== "") got.set(+y, { ...got.get(+y), [k]: clean(m.ends[i]) }); });
  if (got.size < 3) return null;
  const first = Math.min(...got.keys()), years = Array.from({ length: Math.max(...got.keys()) - first + 1 }, (_, i) => first + i), keys = ["rain", "temp"].filter((k) => [...got.values()].some((v) => has(v[k])));
  const of = (k) => years.map((y) => got.get(y)?.[k] ?? null), cats = years.map(String), span = `${cats[0]} a ${cats.at(-1)}`;
  return chartSheet([["Ano", 9, 1], ...keys.map((k) => (k === "rain" ? ["Chuva do ano (mm)", 13] : ["Temperatura média do ano (°C)", 16]))], years.map((y, i) => [{ v: y, s: "year" }, ...keys.map((k) => ({ v: of(k)[i], s: k === "rain" ? "n0" : "n1" }))]), `Gráficos, ${name}`, "Só anos com os 12 meses completos. Um ano sem valor fica em branco.",
    [...keys.map((k, j) => (k === "rain" ? { kind: "column", title: "Chuva de cada ano completo", unit: "mm", series: [seriesOf("Gráficos", cats, j + 1, "Chuva do ano (mm)", of(k), { color: BLUE })], alt: `Colunas com a chuva de cada ano completo, de ${span}. ${extreme(cats, of(k), "mm")} Valores na tabela à esquerda.` }
      : { kind: "line", title: "Temperatura média de cada ano completo", unit: "°C", series: [seriesOf("Gráficos", cats, j + 1, "Temperatura média do ano (°C)", of(k), { color: HIGH })], alt: `Linha com a temperatura média de cada ano completo, de ${span}. ${extreme(cats, of(k), "°C", 1)} Valores na tabela à esquerda.` })), ...more]);
}
/** The last 92 days, for a station with little more than that. */
function dayCharts(days, name, more, aerodrome = false) {
  const keys = aerodrome ? [["gust", "Rajada mais alta (km/h)"], ["wind", "Vento médio mais alto (km/h)"]] : [["rain", "Chuva (mm)"], ["tmax", "Temperatura máxima (°C)"], ["temp", "Temperatura média (°C)"], ["tmin", "Temperatura mínima (°C)"]], good = (r, k) => (k === "rain" && has(r.n_rain) && r.n_rain < 24 ? null : clean(r[k]));
  const by = new Map(days.map((r) => [r.date, r])), last = days.at(-1)?.date, start = last && new Date(Date.parse(last) - 91 * 864e5).toISOString().slice(0, 10), recent = days.filter((r) => r.date >= start);
  if (recent.length < 10) return more.filter(Boolean).length ? chartSheet([], [], `Gráficos, ${name}`, "Os valores destes gráficos estão na folha Normais.", more) : null;
  const dates = Array.from({ length: 92 }, (_, i) => new Date(Date.parse(last) - (91 - i) * 864e5).toISOString().slice(0, 10)).filter((d) => d >= recent[0].date), cats = dates.map((d) => `${d.slice(8)}/${d.slice(5, 7)}`), of = (k) => dates.map((d) => (by.has(d) ? good(by.get(d), k) : null));
  const some = keys.filter(([k]) => of(k).some((v) => v !== null)), col = (k) => some.findIndex(([x]) => x === k) + 1, s = (k, more) => seriesOf("Gráficos", cats, col(k), some[col(k) - 1][1], of(k), more), span = `de ${ptDate(dates[0])} a ${ptDate(last)}`;
  const trio = TRIO.filter(([k]) => col(k)), wind = [["gust", { color: HIGH, marker: "triangle" }], ["wind", { color: BLUE, marker: "circle" }]].filter(([k]) => aerodrome && col(k));
  return chartSheet([["Dia", 9, 1], ...some.map(([, n]) => [n, 14])], dates.map((d, i) => [{ v: cats[i], s: "left" }, ...some.map(([k]) => ({ v: of(k)[i], s: "n1" }))]), `Gráficos, ${name}`, `Dias ${span}. Um dia incompleto ou sem valor fica em branco.`,
    [!aerodrome && col("rain") && { kind: "column", title: "Chuva de cada dia", unit: "mm", series: [s("rain", { color: BLUE })], alt: `Colunas com a chuva de cada dia, ${span}. ${extreme(cats, of("rain"), "mm", 1)} Valores na tabela à esquerda.` },
      !aerodrome && trio.length && { kind: "line", title: "Temperatura de cada dia", unit: "°C", series: trio.map(([k, m]) => s(k, m)), alt: `Linhas com as temperaturas de cada dia, ${span}. Valores na tabela à esquerda.` },
      wind.length && { kind: "line", title: "Vento de cada dia", unit: "km/h", series: wind.map(([k, m]) => s(k, m)), alt: `Linhas com a rajada e o vento médio mais altos de cada dia, ${span}. Valores na tabela à esquerda.` }, ...more]);
}
/** Horizontal bars for some stations, with their values in the sheet. */
const bars = (sheet, cats, col, name, values, title, unit, digits = 0) => ({ kind: "bar", title, unit, series: [seriesOf(sheet, cats, col, name, values, { color: BLUE })], alt: `Barras: ${title.toLowerCase()}. ${extreme(cats, values, unit, digits)} Valores na tabela à esquerda.` });

// ------------------------------------------------------------------- workbooks

/** First sheet: facts, extremes and an index with links. */
function summary(title, note, facts, records, sheets, what = "Estação") {
  const rows = [[{ v: title, s: "title" }], [{ v: note, s: "note" }], [], [{ v: what, s: "h2" }]];
  for (const [k, v, s] of facts) if (has(v) && v !== "") rows.push([{ v: k, s: "label" }, { v, s: s ?? "left", ...(s === "link" ? { to: v } : {}) }]);
  if (records.length) { rows.push([], [{ v: "Extremos registados", s: "h2" }], ["Extremo", "Valor", "Unidade", "Data"].map((v) => ({ v, s: "headl" }))); for (const [k, v, unit, day] of records) rows.push([{ v: k, s: "label" }, { v: clean(v), s: "first" }, { v: unit, s: "left" }, dateCell(day)]); }
  rows.push([], [{ v: "Folhas deste ficheiro", s: "h2" }], ["Folha", "O que tem"].map((v) => ({ v, s: "headl" })));
  for (const x of sheets) rows.push([{ v: x.name, s: "link", to: `'${x.name}'!A1`, tip: `Ir para a folha ${x.name}` }, { v: WHAT[x.name] ?? x.rows[0][0].v, s: "left" }]);
  return { name: "Resumo", grid: false, landscape: false, rows, widths: [34, 44, 12, 14], heights: { 0: 26 }, tables: [], tab: DARK };
}
const WHAT = { "Gráficos": "Gráficos editáveis e os valores que mostram", Anos: "Uma linha por ano", Meses: "Uma linha por mês, também os incompletos", "Chuva por mês": "Anos nas linhas e meses nas colunas, com o total do ano", "Temperatura por mês": "Anos nas linhas e meses nas colunas, com a média do ano", "Meses com estimativas": "Meses em falta preenchidos a partir de outras estações", Dias: "Uma linha por dia", Normais: "Médias de 30 anos, por mês", Notas: "Sinais, fontes e limites dos dados",
  "Estações": "Município, coordenadas e anos de cada estação", "Chuva por ano": "Anos nas linhas e estações nas colunas", "Temperatura por ano": "Anos nas linhas e estações nas colunas" };
const make = (title, subject, sheets) => workbook({ title, subject, styles: STYLES, sheets: sheets.filter(Boolean) });
const of = (periods, n) => periods.filter((r) => r.period.length === n);
const share = (n, from, to) => { const all = Math.round((Date.parse(isDay(to) ? to : `${to}-${daysOf(to)}`) - Date.parse(isDay(from) ? from : `${from}-01`)) / 864e5) + 1; return n && all > 0 ? Math.min(1, n / all) : null; };

/** One station. `s`: {net, id, name, area, town, lat, lon, altitude, status, from, to, counts: {rain, temp, wind}, records: [[label, value, unit, day]]}. */
export function stationBook({ s, days = [], periods = [], normals = null, completed = [], loss = null, url, aerodrome = false, remark = "" }) {
  const title = `${s.name} (${NET[s.net]})`, years = of(periods, 4), months = of(periods, 7), named = (what) => `${what}, ${s.name}`;
  const rain = matrixSheet(periods, "rain", "Chuva por mês", named("Chuva de cada mês (mm)"), "ChuvaPorMes"), temp = matrixSheet(periods, "temp", "Temperatura por mês", named("Temperatura média de cada mês (°C)"), "TemperaturaPorMes");
  const norm = normals ? normalSheet([{ ...normals, name: s.name }]) : null, more = normalCharts(norm);
  const wind = aerodrome ? table("Dias", named("Vento de cada dia"), "Dias em horas UTC. Sem rajada significa que nenhuma foi comunicada, não que foi zero.", "Dias", [["Data", 12, 1], ["Vento médio mais alto (km/h)", 16], ["Rajada mais alta (km/h)", 16], ["Comunicados", 14]], days.map((r) => [dateCell(r.date), { v: clean(r.wind), s: "n1" }, { v: clean(r.gust), s: "n1" }, { v: r.reports, s: "n0" }])) : null;
  const estimated = completed.some((r) => Object.keys(NORMAL).some((k) => r[`${k}_estimated`])) ? completedSheet(completed, named("Meses com estimativas")) : null;
  const sheets = [yearCharts(rain, temp, s.name, more) ?? dayCharts(days, s.name, more, aerodrome), periodSheet(years, "Anos", named("Valores de cada ano"), "Anos"), rain, temp, periodSheet(months, "Meses", named("Valores de cada mês"), "Meses"), estimated,
    wind ?? periodSheet(days, "Dias", named("Valores de cada dia"), "Dias"), norm].filter(Boolean);
  const early = days.some((r) => r.date < "1900-03-01");
  const notes = notesSheet([...(aerodrome ? [] : SIGNS), ...(estimated ? ESTIMATED : []), ...(aerodrome ? [] : [["Meses completos", "Na chuva, um mês conta com todos os dias medidos e sem dúvidas. Na temperatura, com 5 dias em falta, no máximo. As folhas por mês e os gráficos só usam meses completos."]]),
    ...(loss?.state === "less" ? [["Perda de chuva", `Este udómetro regista menos chuva desde 2001: cerca de ${-loss.change} % a menos do que as séries próximas do IPMA. A diferença não deverá ter origem climática.`]] : loss?.state === "unsure" ? [["Perda de chuva", "Este udómetro pode registar menos chuva desde 2001. A comparação com o IPMA não é conclusiva."]] : []),
    ...(norm ? [["Normais", "As do IPMA são as oficiais de 1991-2020. As outras são calculadas por PT Meteo Watch e não são oficiais."]] : []), ...(s.net === "S" ? [["Dias do SNIRH", "A chuva de um dia é a das 24 h até à leitura, em geral às 09:00 UTC."]] : s.net === "I" && !s.id.startsWith("ipma-") ? [["Dias do IPMA", "Dias em horas UTC. A mínima e a máxima resultam de médias horárias: os extremos reais são mais acentuados."]] : []),
    ...(early ? [["Datas antes de 1900", "O Excel não tem datas anteriores a março de 1900. Essas estão em texto. Para ordenar, use as colunas Ano e Mês."]] : []), ...(remark ? [["Outros dados", remark]] : []), ...about(new Set([s.net]), url)]);
  sheets.push(notes);
  const n = s.counts ?? {}, pc = (k) => (n[k] ? `${fmt(n[k], 0)} (${fmt(share(n[k], s.from, s.to) * 100, 0)} % do período)` : null);
  const first = summary(title, `Dados de ${s.from.split("-").reverse().join("/")} a ${s.to.split("-").reverse().join("/")}. Ficheiro de PT Meteo Watch, página independente e não oficial.`, [["Rede", NET[s.net]], ["Código", String(s.code ?? s.id)], ["Município", s.town], ["Distrito ou ilha", s.area ? areaName(s.area) : ""], ["Latitude", s.lat, "geo"], ["Longitude", s.lon, "geo"], ["Altitude (m)", s.altitude, "left0"], ["Estado no SNIRH", s.status],
    ["Dias com registo de chuva", pc("rain")], ["Dias com registo de temperatura", pc("temp")], ["Dias com registo de vento", pc("wind")], ["Página da estação", url, "link"]], (s.records ?? []).filter((r) => has(r[1])), sheets);
  return make(title, "Dados meteorológicos de uma estação", [first, ...sheets]);
}
function completedSheet(rows, title) {
  const keys = ["rain", "temp", "tmin", "tmax"].filter((k) => rows.some((r) => has(r[k])));
  return table("Meses com estimativas", title, "≈ valor estimado a partir de outras estações, nunca de um modelo. Os outros foram medidos.", "MesesComEstimativas", [["Ano", 9, 1], ["Mês", 7, 1], ...keys.map((k) => [FIELDS[k][0], 14]), ["Observações", 60, 1]],
    rows.map((r) => { const e = keys.filter((k) => has(r[k]) && r[`${k}_estimated`]); return [{ v: +r.period.slice(0, 4), s: "year" }, { v: +r.period.slice(5), s: "year" }, ...keys.map((k) => (has(r[k]) ? { v: clean(r[k]), s: e.includes(k) ? "est" : "n1" } : null)), e.length ? `estimado: ${e.map((k) => LONG[k]).join(", ")}` : null]; }), { first: 2 });
}

/** Every station of a place. `list`: [{s, periods, normals}], with `s` as in stationBook plus {desde, ate, has}. */
export function placeBook({ title, list, url }) {
  const names = new Map(), count = new Map();
  for (const { s } of list) count.set(s.name.toLowerCase(), (count.get(s.name.toLowerCase()) ?? 0) + 1);
  for (const { s } of list) names.set(s.id, count.get(s.name.toLowerCase()) > 1 ? `${s.name} (${NET[s.net]} ${s.id.replace(/^\w+-/, "")})` : s.name);
  const who = [["Estação", 34, 1], ["Rede", 9, 1], ["Município", 22, 1]], cells = (s) => [names.get(s.id), NET[s.net], s.town || null], rowsOf = (n) => list.flatMap(({ s, periods }) => of(periods, n).map((r) => ({ ...r, who: s })));
  const across = (k, name, heading, id) => {
    const with$ = list.map(({ s, periods }) => ({ s, by: new Map(cp.yearsOf(periods, k).map((y) => [y, cp.total(cp.yearOf(periods, y, k), k)]).filter(([, v]) => v !== null)) })).filter((x) => x.by.size);
    const got = [...new Set(with$.flatMap((x) => [...x.by.keys()]))].sort();
    if (!got.length) return null;
    const years = Array.from({ length: got.at(-1) - got[0] + 1 }, (_, i) => String(+got[0] + i));
    const end = 3 + years.length, stat = (label, fn, calc, s) => [{ v: label, s: "label" }, ...with$.map((x, j) => { const l = [...x.by.values()], c = range("", j + 1, 4, j + 1, end).slice(3).replaceAll("$", ""); return { f: `${fn}(${c})`, v: calc(l), s }; })];
    const style = k === "rain" ? "n0" : "n1", sheet = table(name, `${heading}, ${title}`, "Só anos com os 12 meses completos. As médias das estações não são comparáveis entre si: cada uma tem os seus anos.", id, [["Ano", 16, 1], ...with$.map(({ s }) => [names.get(s.id), 15])], years.map((y) => [{ v: +y, s: "year" }, ...with$.map((x) => (x.by.has(y) ? { v: clean(x.by.get(y)), s: style } : null))]),
      { after: [[], stat("Média", "AVERAGE", (l) => l.reduce((a, b) => a + b, 0) / l.length, k === "rain" ? "b0" : "b1"), stat("Anos com valor", "COUNT", (l) => l.length, "b0")] });
    // Lines of the three stations with most complete years in the last 40. More could not be told apart.
    const from = Math.max(0, years.length - 40), late = years.slice(from), inside = (x) => late.filter((y) => x.by.has(y)).length;
    const most = with$.map((x, j) => ({ ...x, j, n: inside(x) })).filter((x) => x.n >= 5).sort((a, b) => b.n - a.n).slice(0, 3), unit = k === "rain" ? "mm" : "°C", what = k === "rain" ? "Chuva" : "Temperatura média";
    const chart = most.length ? { kind: "line", title: `${what} de cada ano completo, ${late[0]} a ${late.at(-1)}${most.length === 1 ? `: ${names.get(most[0].s.id)}` : ""}`, unit, alt: `Linhas com ${what.toLowerCase()} de cada ano completo, de ${late[0]} a ${late.at(-1)}, nas estações com mais anos: ${most.map((x) => names.get(x.s.id)).join("; ")}. Valores na folha ${name}.`,
      series: most.map((x, i) => seriesOf(name, late, x.j + 1, names.get(x.s.id), late.map((y) => (x.by.has(y) ? clean(x.by.get(y)) : null)), { from, color: [BLUE, HIGH, "5B7A1E", MID][i], marker: ["circle", "triangle", "square"][i], dash: ["", "dash", ""][i] })) } : null;
    return { ...sheet, heights: { ...sheet.heights, 2: 48 }, chart };
  };
  const rain = across("rain", "Chuva por ano", "Chuva de cada ano (mm)", "ChuvaPorAno"), temp = across("temp", "Temperatura por ano", "Temperatura média de cada ano (°C)", "TemperaturaPorAno");
  const norm = normalSheet(list.filter((x) => x.normals).map(({ s, normals }) => ({ ...normals, name: names.get(s.id), net: s.net })), cl.PERIODS, true);
  // The period with most stations, so that they can be compared with each other
  const ranked = (k) => { const best = cl.PERIODS.map((p) => list.filter((x) => x.normals?.normals[p]?.[k])).map((l, i) => [l, cl.PERIODS[i]]).sort((a, b) => b[0].length - a[0].length)[0]; return best[0].length < 2 ? null : { period: best[1], rows: best[0].map(({ s, normals }) => [names.get(s.id), clean(normals.normals[best[1]][k].year), normals.normals[best[1]][k].doubt]).map(([n, v, d]) => [d ? `${n} ?` : n, v, d]).sort((a, b) => b[1] - a[1]).slice(0, 30) }; };
  const r = ranked("rain"), t = ranked("temp"), size = Math.max(r?.rows.length ?? 0, t?.rows.length ?? 0), charts = [], lines = [rain?.chart, temp?.chart].filter(Boolean);
  let graph = lines.length ? chartSheet([], [], `Gráficos, ${title}`, "Os valores destes gráficos estão nas folhas Chuva por ano e Temperatura por ano.", lines) : null;
  if (size) {
    // Each chart has its own two columns, because the order of the stations is not the same
    const columns = [...(r ? [["Estação, chuva", 34, 1], [`Chuva num ano, normal ${r.period} (mm)`, 16]] : []), ...(t ? [["Estação, temperatura", 34, 1], [`Temperatura média, normal ${t.period} (°C)`, 18]] : [])], at = (x, i, s, bad) => (x.rows[i] ? [x.rows[i][0], { v: x.rows[i][1], s: x.rows[i][2] ? bad : s }] : [null, null]);
    for (const [x, c, unit, what, d] of [[r, 0, "mm", "Chuva num ano", 0], [t, r ? 2 : 0, "°C", "Temperatura média", 1]]) if (x) {
      const cats = x.rows.map((y) => y[0]), chart = bars("Gráficos", cats, c + 1, columns[c + 1][0], x.rows.map((y) => y[1]), `${what} em cada estação, normal ${x.period}`, unit, d);
      chart.series[0].catsRef = range("Gráficos", c, 4, c, 3 + cats.length); charts.push(chart);
    }
    graph = chartSheet(columns, Array.from({ length: size }, (_, i) => [...(r ? at(r, i, "n0", "dbt0") : []), ...(t ? at(t, i, "n1", "dbt") : [])]), `Gráficos, ${title}`, "Normais de 30 anos no período com mais estações, até 30 estações, e valores de cada ano nas estações com mais anos completos. ? pode ser demasiado baixa.", [...charts, ...lines]);
  }
  const station = table("Estações", `Estações, ${title}`, "Os anos são os da primeira e da última medição: quase todas as séries têm falhas.", "Estacoes", [...who, ["Distrito ou ilha", 20, 1], ["Código", 14, 1], ["Latitude", 11, 1], ["Longitude", 11, 1], ["Altitude (m)", 10], ["Desde", 9, 1], ["Até", 9, 1], ["Medições", 60, 1]],
    list.map(({ s }) => [...cells(s), s.area ? areaName(s.area) : null, s.id.replace(/^(snirh|ipma)-/, ""), { v: s.lat, s: "geo" }, { v: s.lon, s: "geo" }, { v: s.altitude ?? null, s: "n0" }, s.desde, s.ate, s.has]));
  const sheets = [graph, station, rain, temp, periodSheet(rowsOf(4), "Anos", `Valores de cada ano, ${title}`, "Anos", who, (x) => cells(x.who)), periodSheet(rowsOf(7), "Meses", `Valores de cada mês, ${title}`, "Meses", who, (x) => cells(x.who)), norm].filter(Boolean), nets = new Set(list.map((x) => x.s.net));
  sheets.push(notesSheet([...SIGNS, ["Comparar estações", "As médias de anos diferentes não são comparáveis. Para comparar, use as normais do mesmo período ou os mesmos anos."], ...(nets.has("S") ? [["Perda de chuva", "Muitos udómetros do SNIRH registam menos chuva desde 2001. As normais em causa têm o sinal ?."]] : []), ["Dias", "Este ficheiro tem meses e anos. Os dias estão no ficheiro de cada estação."], ...(nets.has("A") ? [["Aeródromos", "Aparecem só na lista: comunicam vento e não têm meses nem anos calculados."]] : []), ...about(nets, url)]));
  const nice = (k) => list.filter((x) => x.s.net === k).length;
  return make(`Estações, ${title}`, "Dados meteorológicos de um local", [summary(`Estações meteorológicas, ${title}`, "Ficheiro de PT Meteo Watch, página independente e não oficial.", [["Estações", list.length, "left0"], ["Do IPMA", nice("I"), "left0"], ["Do SNIRH", nice("S"), "left0"], ["Aeródromos", nice("A") || null, "left0"], ["Página", url, "link"]], [], sheets, "Local"), ...sheets]);
}

/** The stations of IPMA in one day, month or year. */
export function periodBook({ title, rows, townOf, url }) {
  const top = (k, up) => rows.filter((r) => has(r[k])).sort((a, b) => (up ? 1 : -1) * (a[k] - b[k])).slice(0, 15), sets = [["rain", "Chuva (mm)", "Mais chuva", "mm"], ["tmax", "Máxima (°C)", "Temperaturas mais altas", "°C"], ["tmin", "Mínima (°C)", "Temperaturas mais baixas", "°C", 1], ["wind_max", "Vento (km/h)", "Vento médio mais forte numa hora", "km/h"]].map(([k, n, t, u, up]) => ({ k, n, t, u, l: top(k, up) })).filter((x) => x.l.length > 1 && x.l.some((r) => r[x.k] !== 0));
  const columns = sets.flatMap(({ n }) => [[`Estação, ${n.split(" ")[0].toLowerCase()}`, 32, 1], [n, 12]]), charts = sets.map((x, i) => { const cats = x.l.map((r) => r.name), c = bars("Gráficos", cats, 2 * i + 1, x.n, x.l.map((r) => clean(r[x.k])), `${x.t}: ${x.l.length} estações`, x.u, 1); c.series[0].catsRef = range("Gráficos", 2 * i, 4, 2 * i, 3 + cats.length); return c; });
  const graph = sets.length ? chartSheet(columns, Array.from({ length: Math.max(...sets.map((x) => x.l.length)) }, (_, i) => sets.flatMap(({ k, l }) => (l[i] ? [l[i].name, { v: clean(l[i][k]), s: "n1" }] : [null, null]))), `Gráficos, ${title}`, "As 15 estações com os valores mais extremos, até ao momento em que o ficheiro foi criado.", charts) : null;
  const main = table("Estações", title, "Valores do IPMA depois do controlo de qualidade desta página. Dias em horas UTC.", "Estacoes", [["Estação", 36, 1], ["Município", 22, 1], ["Distrito ou ilha", 20, 1], ["Código", 12, 1], ["Latitude", 11, 1], ["Longitude", 11, 1], ...["temp", "tmin", "tmax", "rain"].map((k) => [FIELDS[k][0], 14]), ["Horas com registo de chuva", 14], ["Vento médio (km/h)", 13], ["Vento, hora mais forte (km/h)", 14]],
    [...rows].sort((a, b) => a.name.localeCompare(b.name, "pt")).map((r) => [r.name, townOf(r) || null, r.area ? areaName(r.area) : null, r.idEstacao, { v: r.lat, s: "geo" }, { v: r.lon, s: "geo" }, ...["temp", "tmin", "tmax", "rain"].map((k) => ({ v: clean(r[k]), s: "n1" })), { v: r.rain_hours, s: "n0" }, { v: clean(r.wind), s: "n1" }, { v: clean(r.wind_max), s: "n1" }]));
  return make(title, "Estações do IPMA num período", [main, graph, notesSheet([["Horas com registo de chuva", "Se forem menos do que as horas do período, a chuva é um mínimo."], ["Mínima e máxima", "Resultam de médias horárias: os extremos reais são mais acentuados."], ...about(new Set(["I"]), url)])]);
}
export function normalsBook({ title, list, period, url }) {
  const sheet = normalSheet(list, [period], true), one = (k) => list.filter((s) => s.normals[period]?.[k]).map((s) => [`${s.name}${s.normals[period][k].doubt ? " ?" : ""}`, clean(s.normals[period][k].year), s.normals[period][k].doubt]).sort((a, b) => b[1] - a[1]).slice(0, 30), r = one("rain"), t = one("temp"), charts = [], columns = [];
  for (const [l, a, b, what, u, d] of [[r, "Estação, chuva", "Chuva num ano (mm)", "Chuva num ano", "mm", 0], [t, "Estação, temperatura", "Temperatura média (°C)", "Temperatura média", "°C", 1]]) if (l.length > 1) {
    const c = columns.length, chart = bars("Gráficos", l.map((x) => x[0]), c + 1, b, l.map((x) => x[1]), `${what}, normal ${period}`, u, d);
    chart.series[0].catsRef = range("Gráficos", c, 4, c, 3 + l.length); charts.push(chart); columns.push([a, 34, 1, l], [b, 14, 0, l, u === "mm"]);
  }
  const graph = charts.length ? chartSheet(columns, Array.from({ length: Math.max(...columns.map((c) => c[3].length)) }, (_, i) => columns.map((c, j) => (!c[3][i] ? null : j % 2 ? { v: c[3][i][1], s: c[3][i][2] ? (c[4] ? "dbt0" : "dbt") : c[4] ? "n0" : "n1" } : c[3][i][0]))), `Gráficos, ${title}`, "As 30 estações com valores mais altos, no máximo. ? pode ser demasiado baixa.", charts) : null;
  return make(title, "Normais climatológicas", [sheet, graph, notesSheet([["Normais", "As do IPMA são as oficiais de 1991-2020. As outras são calculadas por PT Meteo Watch, com 24 dos 30 anos no mínimo, e não são oficiais. Não estão corrigidas de mudanças de local ou de instrumento."], [12.3, "? O udómetro regista, ou pode registar, menos chuva desde 2001: a normal pode ser demasiado baixa.", "dbt"], ...about(new Set(list.map((s) => s.net)), url)])]);
}
/** Up to three series side by side. `series` as in compareview.js, with the usual values already as series. */
export function compareBook({ series, measure, url }) {
  const [name, unit, , title, , how] = cp.MEASURES[measure], fn = { sum: "SUM", mean: "AVERAGE", max: "MAX" }[how], end = { sum: "Total do ano", mean: "Média do ano", max: "Máximo do ano" }[how], colors = [BLUE, HIGH, "5B7A1E", "4D4D4D", "7A5195", "2A8C82"];
  const labels = series.map((s) => `${s.name}, ${s.year}`), body = series.map((s, i) => [labels[i], ...s.values.map((v) => (v === null ? null : { v: clean(v), s: "n1" })), { f: `IF(COUNT(B${i + 4}:M${i + 4})=12,${fn}(B${i + 4}:M${i + 4}),"")`, v: cp.total(s.values, measure) ?? "", s: "b1" }]);
  const sheet = table("Comparação", `${title} (${unit})`, "Só meses completos: na chuva, com todos os dias; nas outras medidas, com 5 dias em falta, no máximo.", "Comparacao", [["Série", 46, 1], ...MONTHS.map((m) => [m, 9]), [end, 13]], body);
  sheet.charts = [{ kind: measure === "rain" ? "column" : "line", title: `${title}`, unit, at: [0, 5 + series.length, 13, 27 + series.length], alt: `${title} de ${labels.join("; ")}. Valores na tabela acima.`,
    series: series.map((s, i) => ({ name: labels[i], nameRef: range("Comparação", 0, i + 4), cats: MONTHS, catsRef: range("Comparação", 1, 3, 12, 3), values: s.values.map(clean), ref: range("Comparação", 1, i + 4, 12, i + 4), color: s.usual === undefined ? "8C8C8C" : colors[i % 6], marker: ["circle", "square", "triangle", "diamond", "x", "star"][i % 6], dash: s.usual === undefined ? "dash" : "" })) }];
  return make(`Comparação: ${name.toLowerCase()}`, "Comparação de séries", [sheet, notesSheet([["Série longa e SNIRH", "Cada série é de uma só estação. Diferenças entre estações podem vir do local, da altitude ou do instrumento."], ...about(new Set(series.map((s) => (s.id.startsWith("ipma") ? "I" : "S"))), url)])]);
}
/** Values of the report of an event: rows as in event.js. */
export const eventBook = ({ title, rows, url }) => make(title, "Valores medidos num evento", [table("Valores", title, "Uma linha por estação, variável e dia. Use os filtros dos cabeçalhos.", "Valores", [["Rede", 10, 1], ["Estação", 38, 1], ["Variável", 32, 1], ["Unidade", 10, 1], ["Data", 12, 1], ["Valor", 11], ["Observações", 18, 1]], rows.map((r) => [r[0], r[1], r[2], r[3], dateCell(r[4]), { v: r[5], s: r[6] ? "dbt" : "n1" }, r[6] ? "valor duvidoso" : null])),
  notesSheet([[12.3, "? Valor duvidoso: falhou um teste de qualidade, mas não foi apagado.", "dbt"], ...about(new Set(rows.map((r) => r[0][0])), url)])]);
