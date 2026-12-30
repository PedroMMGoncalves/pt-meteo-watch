// Tables of the archive pages as CSV files, made in the browser from the values of the page.
// They open in a spreadsheet in Portuguese: semicolons, decimal comma, and the unit in the name of
// each column. The wind is in km/h, as on the page. The functions are pure, except `save`.
import { esc, windDir } from "./model.js";

/** name of the column and decimals */
const FIELDS = {
  rain: ["chuva_mm", 1], days_rain: ["dias_com_registo_de_chuva", 0], n_rain: ["horas_com_registo_de_chuva", 0],
  temp: ["temperatura_media_c", 1], tmin: ["temperatura_minima_c", 1], tmax: ["temperatura_maxima_c", 1], days_temp: ["dias_com_registo_de_temperatura", 0],
  wind: ["vento_medio_kmh", 1], wind_max: ["vento_maximo_kmh", 1], days_wind: ["dias_com_registo_de_vento", 0],
  humidity: ["humidade_relativa_pct", 1], radiation: ["radiacao_solar_mj_m2_dia", 2], evaporation: ["evaporacao_mm_dia", 1], et0: ["evapotranspiracao_calculada_mm", 1],
};
const SHORT = { rain: "chuva", temp: "temperatura média", tmin: "temperatura mínima", tmax: "temperatura máxima", wind: "vento médio", wind_max: "vento máximo", humidity: "humidade", radiation: "radiação", evaporation: "evaporação" };
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** A text that a spreadsheet could read as a formula gets an apostrophe. */
const cell = (v, digits = 6) => {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  if (typeof v === "number") return String(+v.toFixed(digits)).replace(".", ",");
  const s = /^[=+@-]/.test(v) ? `'${v}` : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
/** `columns`: [name, value of a row, decimals] */
export const toCsv = (columns, rows) => `${[columns.map(([name]) => cell(name)), ...rows.map((r) => columns.map(([, value, digits]) => cell(value(r), digits)))].map((l) => l.join(";")).join("\r\n")}\r\n`;

const NET = { I: "IPMA", S: "SNIRH", A: "Aeródromo (NOAA)" };
/** The first columns of every file, so that files of several stations can be joined. */
const who = (s) => [["rede", () => NET[s.net]], ["codigo", () => s.id.replace(/^(snirh|ipma)-/, "")], ["estacao", () => s.name]];
/** Columns with a value in some row. */
const filled = (rows, keys) => keys.filter((k) => FIELDS[k] && rows.some((r) => (r[k] ?? null) !== null && !(k.startsWith("days_") && r[k] === 0))).map((k) => [FIELDS[k][0], (r) => r[k], FIELDS[k][1]]);
/** Days have the names of the doubtful variables, and months the number of days with doubtful rain. */
const doubt = (v) => (/[a-z]/.test(v ?? "") ? v.split(" ").map((k) => SHORT[k] ?? k).join(", ") : v ? `chuva (${v} ${+v === 1 ? "dia" : "dias"})` : "");

/** Days, months or years of one station. `time` is the name of the column with the period. */
export function seriesCsv(s, rows, time) {
  const at = (r) => r.date ?? r.period, columns = [...who(s), [time, at], ...filled(rows, Object.keys(FIELDS))];
  if (rows.some((r) => r.doubt)) columns.push(["valores_duvidosos", (r) => doubt(r.doubt)]);
  return toCsv(columns, rows);
}
/** Months with the gaps filled from other stations. Each variable has a column that says which are estimated. */
export function completedCsv(s, rows) {
  const keys = ["rain", "temp", "tmin", "tmax", "humidity"].filter((k) => rows.some((r) => (r[k] ?? null) !== null));
  return toCsv([...who(s), ["mes", (r) => r.period], ...keys.flatMap((k) => [[FIELDS[k][0], (r) => r[k], 1], [`${FIELDS[k][0].replace(/_(mm|c|pct)$/, "")}_origem`, (r) => ((r[k] ?? null) === null ? "" : r[`${k}_estimated`] ? "estimado" : "medido")]])], rows);
}
const num = (v) => (v === "" || v === undefined ? null : +v);
/** Hours of one station from the text of the files of the days, as IPMA published them. */
export function hoursCsv(s, texts) {
  const rows = texts.flatMap((t) => { const [head, ...lines] = t.trim().split(/\r?\n/), names = head.split(","); return lines.filter((l) => l.split(",", 2)[1] === s.id).map((l) => Object.fromEntries(l.split(",").map((v, i) => [names[i], v]))); }).sort((a, b) => a.time.localeCompare(b.time));
  const field = (name, k, digits, times = 1) => [name, (r) => { const v = num(r[k]); return v === null ? null : v * times; }, digits];
  return toCsv([...who(s), ["data_hora_utc", (r) => r.time.replace("T", " ")], field("temperatura_c", "temperatura", 1), field("humidade_relativa_pct", "humidade", 0), field("chuva_mm", "precAcumulada", 1),
    field("vento_medio_kmh", "intensidadeVento", 1, 3.6), ["rumo_do_vento", (r) => (r.idDireccVento === "0" ? "sem rumo" : windDir(r.idDireccVento))], field("pressao_hpa", "pressao", 1), field("radiacao_kj_m2", "radiacao", 1)], rows);
}
export const aerodromeCsv = (s, days) => toCsv([...who(s), ["dia_utc", (r) => r.date], ["vento_medio_mais_alto_kmh", (r) => r.wind, 1], ["rajada_mais_alta_kmh", (r) => r.gust, 1], ["comunicados", (r) => r.reports]], days);
/** The stations of one day, month or year: rows of the table of the statistics. */
export const periodCsv = (rows, period, townOf, areaOf) => toCsv([["codigo", (r) => r.idEstacao], ["estacao", (r) => r.name], ["municipio", (r) => townOf(r)], ["distrito_ou_ilha", (r) => areaOf(r.area)], ["latitude", (r) => r.lat], ["longitude", (r) => r.lon], ["periodo", () => period],
  ["temperatura_media_c", (r) => r.temp, 1], ["temperatura_minima_c", (r) => r.tmin, 1], ["temperatura_maxima_c", (r) => r.tmax, 1], ["chuva_mm", (r) => r.rain, 1], ["horas_com_registo_de_chuva", (r) => r.rain_hours], ["vento_medio_kmh", (r) => r.wind, 1], ["vento_hora_mais_forte_kmh", (r) => r.wind_max, 1]], rows);
export const stationsCsv = (list, townOf, areaOf) => toCsv([["rede", (s) => NET[s.net]], ["codigo", (s) => s.id.replace(/^(snirh|ipma)-/, "")], ["estacao", (s) => s.name], ["municipio", townOf], ["distrito_ou_ilha", (s) => areaOf(s.area)], ["latitude", (s) => s.lat], ["longitude", (s) => s.lon], ["desde", (s) => s.from], ["ate", (s) => s.to], ["interrupcao_desde", (s) => s.gap ?? ""], ["valores", (s) => s.has]], list);
/** Normals: one line for each station, period and measure. */
export const normalsCsv = (list, periods, measures) => toCsv([["rede", (r) => NET[r.s.net]], ["codigo", (r) => r.s.id.replace(/^(snirh|ipma)-/, "")], ["estacao", (r) => r.s.name], ["periodo", (r) => r.p], ["medida", (r) => FIELDS[r.k][0]], ...MONTHS.map((m, i) => [m, (r) => r.v.months[i], 1]), ["ano", (r) => r.v.year, 1],
  ["origem", (r) => (r.v.official ? "normal do IPMA" : "calculada por PT Meteo Watch")], ["anos_com_valores", (r) => r.v.years], ["duvida", (r) => (r.v.doubt ? "pode registar menos chuva desde 2001" : "")]],
list.flatMap((s) => periods.flatMap((p) => measures.flatMap((k) => (s.normals[p]?.[k] ? [{ s, p, k, v: s.normals[p][k] }] : [])))));
export const compareCsv = (series, measure) => toCsv([["codigo", (s) => s.id.replace(/^(snirh|ipma)-/, "")], ["estacao", (s) => s.name], ["serie", (s) => s.year], ["medida", () => FIELDS[measure][0]], ...MONTHS.map((m, i) => [m, (s) => s.values[i], 1])], series);

export const bookName = (...parts) => fileName(...parts).replace(/csv$/, "xlsx");
export const fileName = (...parts) => `${parts.filter(Boolean).join("-").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.csv`;

/** The box with one button for each file. `items`: {label, name, make}; `make` may be async and runs on the click. */
const made = new Map();
let last = 0;
export function box(items, note = "") {
  if (!items.length) return "";
  const button = (x) => { made.set(String(++last), x); return `<button type="button" class="${x.excel ? "cta" : "print"}" data-csv="${last}">${esc(x.label)}</button>`; }, group = (name, list) => (list.length ? `<div role="group" aria-label="${name}"><strong>${name}</strong> ${list.map(button).join(" ")}</div>` : "");
  const books = items.filter((x) => x.excel), files = items.filter((x) => !x.excel);
  for (const k of made.keys()) if (+k <= last - 60) made.delete(k); // of pages already left
  return `<details class="downloads noprint"><summary>Guardar dados${books.length ? " em Excel ou CSV" : " em CSV"}</summary>${group("Excel", books)}${group("CSV", files)}<p class="muted">${note ? `${note} ` : ""}${books.length ? "O Excel traz tudo num ficheiro, com gráficos, notas e fontes. " : ""}Nos CSV, as colunas são separadas por ponto e vírgula. Vento em km/h.</p><p class="csvdone" role="status"></p></details>`;
}
/** `content`: text of a CSV file, or the Blob of a workbook. */
export function save(name, content) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(content instanceof Blob ? content : new Blob(["\ufeff", content], { type: "text/csv" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/** Click on one of the buttons of `box`. */
export async function press(button) {
  const x = made.get(button.dataset.csv), say = (t) => { button.closest(".downloads").querySelector(".csvdone").textContent = t; };
  if (!x || button.getAttribute("aria-disabled") === "true") return;
  button.setAttribute("aria-disabled", "true");
  say("A preparar o ficheiro…");
  try {
    const text = await x.make();
    if (typeof text === "string" && text.indexOf("\r\n") === text.length - 2) say("Sem valores para guardar.");
    else { const name = typeof x.name === "function" ? x.name() : x.name; save(name, text); say(`Ficheiro criado: ${name}`); }
  } catch (e) { if (e.say) say(e.say); else { console.error(e); say("Não foi possível criar o ficheiro. Tente de novo."); } }
  button.removeAttribute("aria-disabled");
}
