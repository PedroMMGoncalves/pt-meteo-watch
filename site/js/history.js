// Historical series of SNIRH and IPMA, from the files of scripts/build_history.py in the
// branch "history". Each chart has the values of one station only. The functions are pure
// and tested in tests/.
import { areaName, esc, fmt, fmtColumn, regionOf } from "./model.js";
import { parseCsv } from "./episodes.js";
import { NETS, shape } from "./networks.js";
import { chart } from "./series.js";
import { periodName, REGIONS } from "./stats.js";

const SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** A day names its doubtful variables; a month has the number of days with doubtful rain. */
const crossed = (row) => (row?.tmin ?? null) !== null && (row.tmax ?? null) !== null && row.tmin > row.tmax;
export const doubtOf = (row, k) => ((k === "tmin" || k === "tmax") && crossed(row)) || (/[a-z]/.test(row?.doubt ?? "") ? row.doubt.split(" ").includes(k) : k === "rain" && !!row?.doubt);
const TEXT = new Set(["doubt", "before_date", "id", "idEstacao", "source", "code", "name", "area", "status", "now", "from", "to", "date", "period", "rain_max_day", "tmax_day", "tmin_day", "wind_max_day", "rain_from", "wind_max_from", "tmax_from", "tmin_from", "variable", "method", "stations", "state"]);
/** Rows with numbers, null where blank, and wind in km/h. */
export const parseRows = (text) => parseCsv(text).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TEXT.has(k) ? v : v === "" ? null : k.startsWith("wind") ? +v * 3.6 : +v])));

export const link = (id, at = "", full = false, show = "") => `#historico=${id}${at ? `&em=${at}` : ""}${full && at.length < 7 ? "&completa=1" : ""}${show ? `&ver=${show}` : ""}`;
const VARIABLES = { rain: ["Chuva", "mm"], temp: ["Temperatura média", "°C"], wind: ["Vento médio", "km/h"], wind_max: ["Vento máximo numa hora", "km/h"], humidity: ["Humidade relativa", "%"], radiation: ["Radiação solar, média por dia", "MJ/m²"],
  evaporation: ["Evaporação na tina, média por dia", "mm"], et0: ["Evapotranspiração, calculada", "mm"] };
/** The sheet of a station shows one group of variables at a time. */
export const GROUPS = { rain: ["Chuva", ["rain"]], temp: ["Temperatura", ["temp", "tmin", "tmax"]], wind: ["Vento", ["wind", "wind_max"]], other: ["Outras", ["humidity", "radiation", "evaporation", "et0"]] };
const daysOf = (p) => (p.length === 4 ? (Date.UTC(+p + 1, 0) - Date.UTC(+p, 0)) / 864e5 : p.length === 7 ? new Date(Date.UTC(+p.slice(0, 4), +p.slice(5), 0)).getUTCDate() : 1);
const two = (n) => String(n).padStart(2, "0");

const valued = (row, keys) => keys.some((k) => (row?.[k] ?? null) !== null);
/** Every month of the series, from the first with values of these variables to the last. */
export function monthSteps(rows, keys) {
  const by = new Map(rows.filter((r) => r.period?.length === 7).map((r) => [r.period, r])), some = [...by.values()].filter((r) => valued(r, keys)).map((r) => r.period).sort(), out = [];
  for (let k = some[0]; k && k <= some.at(-1); k = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5), 1)).toISOString().slice(0, 7)) out.push({ key: k, long: periodName(k), label: `${SHORT[k.slice(5) - 1]} ${k.slice(0, 4)}`, row: by.get(k) ?? null });
  return out;
}
/** Every year of the series, month of a year or day of a month, with a gap where nothing was measured. */
export function steps(rows, at) {
  const by = new Map(rows.map((r) => [r.period ?? r.date, r]));
  let keys;
  if (at.length === 7) keys = Array.from({ length: daysOf(at) }, (_, i) => `${at}-${two(i + 1)}`);
  else if (at) keys = Array.from({ length: 12 }, (_, i) => `${at}-${two(i + 1)}`);
  else {
    const years = [...by.keys()].filter((k) => k.length === 4).sort();
    keys = years.length ? Array.from({ length: years.at(-1) - years[0] + 1 }, (_, i) => String(+years[0] + i)) : [];
  }
  return keys.map((key) => ({ key, long: periodName(key), label: key.length === 7 ? SHORT[key.slice(5) - 1] : key.length === 10 ? String(+key.slice(8)) : key, row: by.get(key) ?? null }));
}

/** Groups with values in a period, and the one to show: the one asked for, or the first. */
export function pick(rows, at, asked = "") {
  const list = at ? steps(rows, at).map((x) => x.row) : rows, have = Object.keys(GROUPS).filter((g) => list.some((r) => valued(r, GROUPS[g][1])));
  return { have, show: have.includes(asked) ? asked : have[0] ?? "", missing: asked && have.length && !have.includes(asked) ? asked : "" };
}
/** Buttons of the groups. `to` gives the address of a group, `compare` that of the comparison. */
export function pickerHtml({ have, show, missing }, to, compare = "") {
  const buttons = have.length > 1 ? `<div class="kinds" role="group" aria-label="Variável">${have.map((g) => `<a href="${to(g)}" data-show="${g}"${g === show ? ' aria-current="true"' : ""}>${GROUPS[g][0]}</a>`).join("")}</div>` : "";
  return `${buttons || compare ? `<div class="statbar picker">${buttons}${compare ? `<a class="step" href="${compare}">Comparar com outra estação ou ano</a>` : ""}</div>` : ""}${missing ? `<p>Sem valores neste período: ${GROUPS[missing][0].toLowerCase()}.</p>` : ""}`;
}
/** Address of the comparison with this station in it, in the newest year that is complete. */
export function compareLink(s, periods, show, year = "") {
  const months = periods.filter((r) => r.period?.length === 7), with$ = (k) => months.filter((r) => valued(r, [k]));
  const m = { temp: "temp", wind: "wind_max", other: ["humidity", "radiation"].find((k) => with$(k).length) }[show] ?? "rain", count = {};
  for (const r of with$(m)) if (m !== "rain" || r.days_rain >= daysOf(r.period)) count[r.period.slice(0, 4)] = (count[r.period.slice(0, 4)] ?? 0) + 1;
  const most = Math.max(...Object.values(count)), best = Object.keys(count).sort().findLast((y) => count[y] === most);
  if (!s.area || !best) return "";
  return `#comparar=${s.id}:${year in count ? year : best}${m === "rain" ? "" : `&ver=${m}`}`;
}

/** Rain of a period: a total only when no day is missing, null when no day was measured. */
export function rainOf(row, key) {
  if (!row || row.rain === null || row.rain === undefined) return null;
  const all = daysOf(key), n = key.length === 10 ? (row.part ? 0 : 1) : row.days_rain;
  return { v: row.rain, atLeast: n < all, n, hours: all };
}
/** Months and years with the gaps that scripts/build_completed.py could estimate. Every value says
 *  how many of its months are estimated; a year needs its 12 months. */
export function complete(periods, filled) {
  const own = new Map(periods.map((r) => [r.period, r])), out = [], years = new Map();
  for (const f of filled) {
    const r = { ...(own.get(f.period) ?? { period: f.period, days_rain: 0 }), guess: {} };
    for (const k of ["rain", "temp", "tmin", "tmax", "humidity"]) if (f[`${k}_estimated`] === 1) { r[k] = f[k]; r.guess[k] = 1; }
    if (r.guess.rain) { r.days_rain = daysOf(r.period); r.doubt = ""; }
    out.push(r);
    own.delete(f.period);
    const y = f.period.slice(0, 4);
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(r);
  }
  for (const r of own.values()) if (r.period.length === 7) out.push(r);
  const had = new Map(periods.filter((r) => r.period.length === 4).map((r) => [r.period, r]));
  for (const [y, list] of years) {
    const r = { ...(had.get(y) ?? { period: y, days_rain: 0 }), guess: {} };
    for (const k of ["rain", "temp", "tmin", "tmax", "humidity"]) {
      const v = list.map((m) => (k === "rain" && !m.guess.rain && m.days_rain < daysOf(m.period) ? null : m[k] ?? null)), n = list.filter((m) => m.guess[k]).length;
      if (!n || v.length < 12 || v.includes(null)) continue;
      const sum = v.reduce((a, b) => a + b, 0);
      r[k] = k === "rain" ? sum : sum / 12;
      r.guess[k] = n;
      if (k === "rain") { r.days_rain = daysOf(y); r.doubt = list.some((m) => m.doubt) ? "rain" : ""; }
    }
    had.set(y, r);
  }
  return [...out, ...had.values()];
}

/** Values for the chart. A bar with more than a tenth of the days missing would look like a dry year. */
export const slots = (list, variable) => list.map((s) => {
  let k = null;
  if (variable === "rain") { k = rainOf(s.row, s.key); if (k && k.n < 0.9 * k.hours) k = null; if (k && s.row.guess?.rain) k.estimated = true; }
  else if ((s.row?.[variable] ?? null) !== null) k = { v: s.row[variable], ...(variable === "temp" ? { lo: s.row.tmin, hi: s.row.tmax } : {}), ...(s.row.guess?.[variable] ? { filled: 1 } : {}) };
  return { ...s, measured: k, usual: null };
});

export const inPlace = (list, area) => list.filter((s) => s.area && (s.area === area || (area in REGIONS && regionOf(s.area) === area)));
const day = (d) => `${+d.slice(8)} ${SHORT[d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const upper = (s) => s[0].toUpperCase() + s.slice(1);
const monthOnly = (key) => upper(periodName(key).split(" ")[0]); // the title has the year
const stat = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`;
const status = { ativa: "ativa no SNIRH", extinta: "extinta", desativada: "desativada", suspensa: "suspensa" };

const BOX = { c: [-9.6, 36.9, -6.1, 42.2], m: [-17.35, 32.35, -16.2, 33.15], a: [-31.4, 36.85, -24.9, 39.8] };
/** Map of stations {name, net, lat, lon, href, period}. The shape of each symbol is its network. */
export function map(list, area, features) {
  const region = area in REGIONS ? area : regionOf(area), mine = features.filter((f) => regionOf(f.properties.code) === region);
  const rings = (f) => (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates]).map((p) => p[0]);
  let [w, s, e, n] = BOX[region];
  if (!(area in REGIONS)) {
    const all = mine.filter((f) => f.properties.code === area).flatMap(rings).flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), pad = 0.08;
    [w, s, e, n] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  }
  const W = 400, H = Math.round((W * (n - s)) / ((e - w) * Math.cos((((s + n) / 2) * Math.PI) / 180))), x = (lon) => (((lon - w) / (e - w)) * W).toFixed(1), y = (lat) => (((n - lat) / (n - s)) * H).toFixed(1);
  return `<svg class="stationmap history ${H > W ? "upright" : ""}" viewBox="0 0 ${W} ${H}" role="group" aria-label="Mapa das estações. As mesmas estão na tabela.">
    ${mine.map((f) => `<path class="${f.properties.code === area ? "mine" : ""}" d="${rings(f).map((r) => `M${r.filter((_, i) => i % 2 === 0 || r.length < 40).map(([a, b]) => `${x(a)} ${y(b)}`).join("L")}Z`).join("")}"/>`).join("")}
    ${[...list].filter((q) => q.lat !== null).sort((a, b) => "SIA".indexOf(a.net) - "SIA".indexOf(b.net)).map((q) => `<a href="${q.href}" tabindex="-1"><path class="net${q.net}" d="${shape(q.net, +x(q.lon), +y(q.lat), (area in REGIONS ? 3.5 : 6) * (q.net === "S" ? 1 : 1.3))}"><title>${esc(q.name)}, ${NETS[q.net]}</title></path></a>`).join("")}</svg>`;
}

const FORMULA = { ratio: "razão normal", difference: "diferença média", weighted: "média ponderada pela correlação", regression: "regressão múltipla" };
/** How the estimated months were made, with the error found by hiding known years. */
export const methodHtml = (method) => `<p><strong>≈ são valores estimados, não medidos.</strong> Foram calculados a partir de estações próximas, por falta de dados desta estação nesses meses. No gráfico, só têm contorno.</p>
  <ul>${method.map((r) => `<li>${{ rain: "Chuva", temp: "Temperatura média", tmin: "Mínima", tmax: "Máxima", humidity: "Humidade" }[r.variable]}: ${FORMULA[r.method.replace("vapour ", "")]}${r.method.startsWith("vapour") ? " da pressão de vapor" : ""}, erro típico de ${fmt(r.rmse)}\u00a0${{ rain: "mm", humidity: "pontos percentuais" }[r.variable] ?? "°C"} num mês</li>`).join("")}</ul>`;

/** Year from which most rain gauges of SNIRH measure less than before, against IPMA and ERA5 (see README). */
export const LESS_RAIN = 2001;
const lessRain = (s) => s.source !== "IPMA" && +s.to.slice(0, 4) >= LESS_RAIN && s.days_rain > 0;

/** Index of 12 months, one step for each month: above zero wetter than usual, below drier. */
export function droughtHtml(rows, less = false) {
  const list = rows.filter((r) => r.spi12 !== null);
  if (list.length < 120) return "";
  const W = 760, H = 170, L = 30, mid = 75, at = (p) => +p.slice(0, 4) + (p.slice(5) - 1) / 12, a = at(list[0].period), b = at(list.at(-1).period) + 1 / 12, x = (t) => (L + ((t - a) / (b - a)) * (W - L - 4)).toFixed(1), y = (v) => (mid - v * 22).toFixed(1), w = (W - L - 4) / ((b - a) * 12);
  const bars = (sign) => list.filter((r) => r.spi12 * sign > 0).map((r) => `M${x(at(r.period))} ${mid}V${y(r.spi12)}h${w.toFixed(2)}V${mid}z`).join("");
  const step = [5, 10, 20, 25].find((n) => (b - a) / n <= 8) ?? 25, years = [], doubt = less && at(list[0].period) < LESS_RAIN && b > LESS_RAIN;
  for (let t = Math.ceil(a / step) * step; t < b; t += step) years.push(t);
  const dry = [...list].sort((p, q) => p.spi12 - q.spi12)[0], last = (p) => periodName(p);
  return `<section><h3>Seca e chuva: índice SPI de 12 meses</h3>
    <div class="scroll" tabindex="0" role="group" aria-label="Gráfico do índice"><svg class="spi" viewBox="0 0 ${W} ${H}" role="img" aria-label="Índice SPI de 12 meses, de ${last(list[0].period)} a ${last(list.at(-1).period)}. Valor mais baixo ${fmt(dry.spi12)}, em ${last(dry.period)}.">
      ${[-3, -2, -1, 0, 1, 2, 3].map((v) => `<line x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${+y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join("")}
      <path class="wet" d="${bars(1)}"/><path class="dry" d="${bars(-1)}"/>${years.map((t) => `<text x="${x(t)}" y="${H - 8}" text-anchor="middle">${t}</text>`).join("")}</svg></div>
    <p class="muted">Compara a chuva de 12 meses com a dos mesmos meses de todos os anos desta estação. Abaixo de −1 é seca moderada, de −1,5 severa e de −2 extrema. O valor mais baixo, ${fmt(dry.spi12)}, foi em ${last(dry.period)}${doubt && +dry.period.slice(0, 4) >= LESS_RAIN ? ", já nos anos em que o udómetro pode medir a menos" : ""}. ${rows.some((r) => r.estimated_12 > 0) ? "Inclui meses de chuva estimados a partir de estações próximas." : "Só com chuva medida."}</p>${doubt ? `<p><strong>A partir de ${LESS_RAIN}, o índice pode mostrar mais seca do que houve.</strong> Desde então, muitos udómetros do SNIRH registam menos chuva do que antes.</p>` : ""}</section>`;
}

/** What the comparison with the long series of IPMA says about this gauge, from scripts/build_marks.py:
 *  undefined when it could not be compared, null when the file could not be read. */
export function lossHtml(loss) {
  if (!loss) return `<p><strong>Cuidado ao comparar a chuva antes e depois de ${LESS_RAIN}.</strong> Desde então, muitos udómetros do SNIRH registam menos chuva do que antes. ${loss === null ? "Não foi possível verificar se é o caso desta estação." : "Sem anos suficientes, ou sem uma série do IPMA próxima, não é possível verificar se é o caso desta estação."}</p>`;
  const n = loss.references, how = `Comparação com ${n === 1 ? "uma série longa" : `${n} séries longas`} do IPMA a menos de 80 km, em ${loss.years} anos entre ${loss.from} e ${loss.to}`;
  if (loss.state === "less") return `<p><strong>Esta estação regista menos chuva desde ${LESS_RAIN}: cerca de ${-loss.change} % a menos.</strong> ${how}. A descida não aparece nas séries do IPMA, pelo que não deverá ter origem climática. A causa não é conhecida.</p>`;
  if (loss.state === "steady") return `<p><strong>Sem perda de chuva detetada depois de ${LESS_RAIN}</strong>, ao contrário de muitos udómetros do SNIRH. ${how}. Para os anos seguintes não há série de comparação.</p>`;
  return `<p><strong>Esta estação pode registar menos chuva desde ${LESS_RAIN}.</strong> A diferença é de cerca de ${-loss.change} % a menos, mas não é conclusiva. ${how}.</p>`;
}
/** Half years with the dates one day off, those that follow each other together: [{from, to, days}]. */
export function joinShifts(rows) {
  const out = [];
  for (const r of [...rows].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = out.at(-1);
    if (last && last.days === r.days && Date.parse(r.from) - Date.parse(last.to) === 864e5) last.to = r.to;
    else out.push({ from: r.from, to: r.to, days: r.days });
  }
  return out;
}
export const shiftText = (days) => `um dia ${days > 0 ? "depois" : "antes"}`;
export function shiftHtml(rows, note = "") {
  if (!rows?.length) return "";
  const list = joinShifts(rows).map((r) => `<li>${periodName(r.from.slice(0, 7))} a ${periodName(r.to.slice(0, 7))}: ${shiftText(r.days)}</li>`).join("");
  return `<p><strong>As datas da chuva podem ter um dia de desvio.</strong> Nestes períodos, a chuva desta estação coincide melhor com a do dia anterior ou seguinte nas estações vizinhas. Os valores não foram alterados.${note}</p><ul>${list}</ul>`;
}
/** What to know about the rain of a gauge: one line always in view, that opens the explanation. */
export function qualityHtml(loss, less, shift) {
  const short = [less ? { less: `regista cerca de ${-loss?.change} % menos chuva desde ${LESS_RAIN}`, steady: `sem perda de chuva detetada depois de ${LESS_RAIN}`, unsure: `pode registar menos chuva desde ${LESS_RAIN}` }[loss?.state] ?? `cuidado ao comparar a chuva antes e depois de ${LESS_RAIN}` : "",
    shift.length ? "datas da chuva com um dia de desvio em alguns períodos" : ""].filter(Boolean);
  return short.length ? `<details class="quality"><summary><span><strong>Qualidade dos dados:</strong> ${short.join("; ")}</span></summary>${less ? lossHtml(loss) : ""}${shiftHtml(shift)}</details>` : "";
}
/** Rain of one day that is passed with a chance of 1 in 10 and 1 in 50 in any year. */
export function rareHtml(rare, less) {
  if (!rare) return "";
  const more = [2, 3].filter((n) => (rare[`d${n}_p10`] ?? null) !== null), cell = (k) => `<td class="n">${fmt(rare[`${k}p10`], 0)}<small>${fmt(rare[`${k}p10_low`], 0)} a ${fmt(rare[`${k}p10_high`], 0)}</small></td><td class="n">${fmt(rare[`${k}p50`], 0)}<small>${fmt(rare[`${k}p50_low`], 0)} a ${fmt(rare[`${k}p50_high`], 0)}</small></td>`;
  const table = more.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela da chuva rara"><table class="stats narrow"><thead><tr><th>Chuva em</th><th class="n">1 hipótese em 10 por ano, mm</th><th class="n">1 em 50 por ano, mm</th></tr></thead><tbody><tr><td>1 dia</td>${cell("")}</tr>${more.map((n) => `<tr><td>${n} dias seguidos</td>${cell(`d${n}_`)}</tr>`).join("")}</tbody></table></div>` : "";
  const card = (n, v, a, b) => stat(`1 hipótese em ${n} por ano`, `${fmt(v, 0)}\u00a0mm`, `entre ${fmt(a, 0)} e ${fmt(b, 0)} mm`);
  return `<section><h3>Chuva rara</h3>${table || `<div class="cards">${card(10, rare.p10, rare.p10_low, rare.p10_high)}${card(50, rare.p50, rare.p50_low, rare.p50_high)}</div>`}
    <p>Em cada ano, há uma probabilidade de 1 em 50 de ocorrer um dia com ${fmt(rare.p50, 0)} mm ou mais nesta estação. Pode acontecer em dois anos seguidos.</p>
    <p class="muted">Estimativa desta página com a maior chuva de cada ano, em ${rare.years} anos, de ${rare.from} a ${rare.to} (distribuição de Gumbel).${less ? ` Os anos depois de ${LESS_RAIN} não contam, porque a estação passou a registar menos chuva.` : ""} O intervalo é de 90 %. Não serve para dimensionar obras.</p></section>`;
}

/** Days of each year above or below fixed limits. */
export function countsHtml(rows, show = "") {
  const columns = [["rain_10", "10 mm ou mais"], ["rain_20", "20 mm ou mais"], ["rain_50", "50 mm ou mais"], ["dry_run", "Seguidos sem chuva"], ["frost", "Mínima abaixo de 0 °C"], ["tropical", "Mínima de 20 °C ou mais"], ["hot", "Máxima de 35 °C ou mais"]].filter(([k]) => !show || (/^(rain|dry)/.test(k) ? "rain" : "temp") === show).filter(([k]) => rows.some((r) => r[k] !== null));
  if (!rows.length || !columns.length) return "";
  return `<section><h3>Número de dias em cada ano</h3><div class="scroll tall" tabindex="0" role="group" aria-label="Tabela dos dias em cada ano"><table class="stats"><thead><tr><th>Ano</th>${columns.map(([, n]) => `<th class="n">${n}</th>`).join("")}</tr></thead>
    <tbody>${[...rows].reverse().map((r) => `<tr><td>${r.year}</td>${columns.map(([k]) => `<td class="n">${r[k] === null ? "–" : fmt(r[k], 0)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="muted">Só anos com pelo menos 95 % dos dias medidos.${columns.some(([k]) => k === "dry_run") ? " Seguidos sem chuva: maior número de dias seguidos com menos de 1 mm, dentro do ano." : ""}</p></section>`;
}

/** The years before the first value of a variable and after the last would only be empty space. */
export function trim(list, at = "") {
  const a = list.findIndex((x) => x.measured), b = list.findLastIndex((x) => x.measured);
  return at || a < 0 ? list : list.slice(a, b + 1);
}
/** Charts and table of one period: every year, the months of a year or the days of a month.
 *  `near` are the periods before and after, and `to` gives the address of a period. */
export function periodHtml(s, rows, at, years, near, to = (key) => link(s.id, key), { full = false, method = [], all = false, note = () => "", show = "", charted = true } = {}) {
  const keys = show ? GROUPS[show][1] : Object.values(GROUPS).flatMap((g) => g[1]), yearly = steps(rows, at);
  // Without five whole years in any variable, the months say more than the years
  const of = (n) => rows.filter((r) => r.period?.length === n && valued(r, keys)).length;
  const byMonth = !at && charted && Math.max(...keys.map((k) => (k in VARIABLES ? slots(yearly, k).filter((x) => x.measured).length : 0))) < 5 && of(7) > of(4);
  const list = byMonth ? monthSteps(rows, keys) : yearly, mine = (k) => !show || GROUPS[show][1].includes(k), month = at.length === 7, year = at.slice(0, 4), v = (n) => (n === null || n === undefined ? "–" : fmtColumn(n));
  const some = Object.entries(VARIABLES).filter(([k]) => mine(k)).map(([k, [name, unit]]) => [k, name, unit, trim(slots(list, k), at)]).filter(([k, , , l]) => l.some((x) => (x.row?.[k] ?? null) !== null));
  const charts = some.filter(([, , , l]) => charted && l.filter((x) => x.measured).length >= (month ? 10 : at ? 3 : 5)), short = charted ? some.filter((c) => !charts.includes(c)).map(([, name]) => name.toLowerCase()) : [];
  const size = charts.length === 1 && window.innerWidth >= 860 ? [760, 260] : undefined;
  const has = (k) => mine(k) && list.some((x) => (x.row?.[k] ?? null) !== null), columns = [["rain", "Chuva, mm"], ["temp", "Média, °C"], ["tmin", "Mínima, °C"], ["tmax", "Máxima, °C"], ["wind", "Vento médio, km/h"], ["wind_max", "Vento máximo, km/h"], ["humidity", "Humidade, %"], ["radiation", "Radiação, MJ/m²"], ["evaporation", "Evaporação, mm/dia"], ["et0", "Evapotransp., mm"]].filter(([k]) => has(k)), swap = mine("tmin") && list.some((x) => crossed(x.row)), doubt = list.some((x) => !crossed(x.row) && columns.some(([k]) => doubtOf(x.row, k))), guessed = method.filter((r) => mine(r.variable));
  const guess = (x, k) => (x.row?.guess?.[k] ? "≈ " : "");
  const open = (key) => (key.length === 4 || (key.length === 7 && s.daily));
  const cells = (x) => columns.map(([k]) => { const r = k === "rain" ? rainOf(x.row, x.key) : null; return `<td class="n">${guess(x, k)}${k !== "rain" ? `${v(x.row?.[k])}${doubtOf(x.row, k) ? " ?" : ""}` : r ? `${r.atLeast ? "≥ " : ""}${fmtColumn(r.v)}${doubtOf(x.row, k) ? " ?" : ""}` : "–"}</td>`; }).join("");
  const loose = at.length === 4 && s.daily ? list.filter((x) => ["rain", "temp", "wind"].some((k) => x.row?.[`days_${k}`] > 0)) : [];
  const partial = mine("rain") && list.some((x) => rainOf(x.row, x.key)?.atLeast);
  return `<section><h3>${at ? upper(periodName(at)) : byMonth ? "Mês a mês" : "Ano a ano"}</h3>
      <div class="statbar"><label class="year">Ano<select id="histyear" data-id="${s.id}">${all ? '<option value="">Todos</option>' : ""}${[...years].reverse().map((y) => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
        ${near.map((k, n) => (k ? `<a class="step" href="${to(k)}">${n ? `${k.length === 7 ? periodName(k) : k} ›` : `‹ ${k.length === 7 ? periodName(k) : k}`}</a>` : "")).join("")}
        ${guessed.length && !month ? `<a class="step" href="${link(s.id, at, !full, show)}">${full ? "Só medições" : "Mostrar meses estimados"}</a>` : ""}</div>
      ${full && !month && guessed.length ? methodHtml(guessed) : ""}
      ${charts.length ? `<div class="duo${size ? " one" : ""}">${charts.map(([k, name, unit, l]) => `<div><h4>${name}, ${unit}</h4>${chart(l, k, name, size)}</div>`).join("")}</div>` : ""}
      ${short.length ? `<p class="muted">Poucos valores para um gráfico: ${short.join(", ")}. ${short.length > 1 ? "Estão" : "Está"} na tabela.</p>` : ""}
      ${partial ? '<p class="muted">Barra às riscas e sinal ≥: faltam dias e o valor é um mínimo. Com mais de 10 % dos dias em falta, o valor só aparece na tabela.</p>' : ""}
      ${byMonth ? '<p class="muted">Há menos de 5 anos com dados suficientes para uma média ou um total anual. Por isso, os valores são mensais.</p>' : ""}
      ${swap ? "<p><strong>? indica uma mínima maior do que a máxima.</strong> O erro está no ficheiro de origem. Os valores não foram alterados.</p>" : ""}
      ${doubt ? '<p><strong>? é um valor duvidoso.</strong> Difere muito dos valores das estações vizinhas nesses dias. Mantém-se no registo, mas não conta para os recordes. Pode ser real, por exemplo numa trovoada muito local.</p>' : ""}
      ${columns.length ? `<div class="scroll tall" tabindex="0" role="group" aria-label="Tabela dos valores"><table class="stats${columns.length === 1 ? " narrow" : ""}"><thead><tr><th>${month ? "Dia" : at || byMonth ? "Mês" : "Ano"}</th>${columns.map(([, n]) => `<th class="n">${n}</th>`).join("")}</tr></thead>
        <tbody>${(at ? list : [...list].reverse()).filter((x) => x.row && (valued(x.row, columns.map(([k]) => k)) || x.row[`days_${show}`] > 0)).map((x) => `<tr><td>${open(x.key) ? `<a href="${to(x.key)}">${x.key.length === 4 ? x.key : byMonth ? upper(periodName(x.key)) : monthOnly(x.key)}</a>` : x.key.length === 10 ? day(x.key).slice(0, -5) : byMonth ? upper(periodName(x.key)) : monthOnly(x.key)}</td>${cells(x)}</tr>`).join("")}</tbody></table></div>` : loose.length ? `<p>Neste ano há só alguns dias: ${loose.map((x) => `<a href="${to(x.key)}">${periodName(x.key)}</a>`).join(", ")}.</p>` : ""}
      ${note(has)}</section>`;
}

/** One station: the whole series, one year or one month. `rows` are months and years, or days. */
export function stationHtml(s, rows, at, years, { full = false, method = [], drought = [], counts = [], loss, shift = [], rare = null, show: asked = "", periods = rows, place = "" } = {}) {
  const month = at.length === 7, year = at.slice(0, 4), i = years.indexOf(year);
  const near = month ? [-1, 1].map((n) => new Date(Date.UTC(+year, +at.slice(5) - 1 + n, 1)).toISOString().slice(0, 7)).map((k) => (years.includes(k.slice(0, 4)) ? k : null)) : at ? [years[i - 1], years[i + 1]] : [];
  const choice = pick(rows, at, asked), { show } = choice, less = lessRain(s), measured = (n) => (n ? stat("Dias medidos", fmt(n, 0), n < 548 ? "somados" : `${fmt(n / 365.25, 0)} anos somados`) : "");
  const cards = { rain: `${s.rain_year === null ? "" : stat("Média por ano", `${fmt(s.rain_year, 0)}\u00a0mm`, `${s.years} anos completos`)}${s.rain_max === null ? "" : stat("Dia mais chuvoso", `${fmt(s.rain_max)}\u00a0mm`, day(s.rain_max_day))}${measured(s.days_rain)}`,
    temp: `${s.tmax === null ? "" : stat("Mais alta", `${fmt(s.tmax)}\u00a0°C`, day(s.tmax_day))}${s.tmin === null ? "" : stat("Mais baixa", `${fmt(s.tmin)}\u00a0°C`, day(s.tmin_day))}${measured(s.days_temp)}`,
    wind: `${(s.wind_max ?? null) === null ? "" : stat("Vento mais forte", `${fmt(s.wind_max, 0)}\u00a0km/h`, day(s.wind_max_day))}${measured(s.days_wind)}` }[show || "rain"] ?? "";
  // The highest value of the table can be a doubtful one, that is no record
  const above = show === "wind" && !at && (s.wind_max ?? null) !== null && rows.some((r) => (r.wind_max ?? 0) > s.wind_max + 0.2) ? "<p>A tabela tem valores de vento mais altos do que este recorde: são duvidosos e não contam.</p>" : "";
  const quality = !show || show === "rain" ? qualityHtml(loss, less, shift) : "";
  return `<p><a href="#estacoes">Todas as estações</a>${at ? ` › <a href="${link(s.id, "", full, show)}">${esc(s.name)}</a>` : ""}${month ? ` › <a href="${link(s.id, year, false, show)}">${year}</a>` : ""}</p>
    <p class="muted">${s.source === "IPMA" ? "Série longa do IPMA" : `Estação ${esc(s.code)} do SNIRH${s.status ? `, ${status[s.status] ?? esc(s.status)}` : ""}`}${s.area ? `, ${esc(areaName(s.area))}` : ""}${s.altitude !== null ? `, ${fmt(s.altitude, 0)} m de altitude` : ""}. Valores de ${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}.${s.now ? ` <a href="#estacao=${s.now}">Valores desde dezembro de 2026</a>` : ""}${s.normals ? ` <a href="${s.normals}">Normais climatológicas</a>` : ""}</p>
    ${pickerHtml(choice, (g) => link(s.id, at, full, g), compareLink(s, periods, show, year))}
    ${at || !(cards || quality) ? "" : `<section><h3>Toda a série</h3>${cards ? `<div class="cards three">${cards}</div>` : ""}${above}${quality}</section>`}
    ${place}
    ${at && show === "rain" ? shiftHtml(shift.filter((r) => r.to >= at && r.from.slice(0, at.length) <= at)) : ""}
    ${periodHtml(s, rows, at, years, near, (key) => link(s.id, key, full, show), { full, method, all: true, show, note: (has) => `<p class="muted">${s.source === "IPMA" ? `${has("temp") ? "Temperatura média: ponto médio entre a mínima e a máxima. " : ""}As séries longas reúnem por vezes locais e instrumentos diferentes da mesma estação.`
    : `${full && !month ? "" : "Só valores desta estação. "}${has("rain") ? "A chuva de um dia corresponde às 24 h que terminam às 09:00 desse dia. " : ""}${s.excluded ? `O controlo de qualidade desta página retirou ${fmt(s.excluded, 0)} valores impossíveis, repetidos ou muito diferentes das vizinhas.` : "O controlo de qualidade desta página não retirou valores."}`}${has("et0") ? " A evapotranspiração não é medida: é calculada com a temperatura mínima e máxima (fórmula de Hargreaves)." : ""}</p>` })}
    ${at ? "" : (show === "rain" ? rareHtml(rare, loss?.state === "less") + droughtHtml(drought, less && loss?.state !== "steady") : "") + (show === "rain" || show === "temp" ? countsHtml(counts, show) : "")}`;
}
