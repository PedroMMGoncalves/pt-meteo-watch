// Historical series of SNIRH and IPMA, from the files of scripts/build_history.py in the
// branch "history". Each chart has the values of one station only. The functions are pure
// and tested in tests/.
import { areaName, esc, fmt, regionOf } from "./model.js";
import { parseCsv } from "./episodes.js";
import { chart } from "./series.js";
import { areaOptions, periodName, placeName, REGIONS } from "./stats.js";

const SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const TEXT = new Set(["id", "source", "code", "name", "area", "status", "now", "from", "to", "date", "period", "rain_max_day", "tmax_day", "tmin_day"]);
/** Rows with numbers, null where blank, and wind in km/h. */
export const parseRows = (text) => parseCsv(text).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TEXT.has(k) ? v : v === "" ? null : k === "wind" ? +v * 3.6 : +v])));

export const link = (id, at = "") => `#historico=${id}${at ? `&em=${at}` : ""}`;
const VARIABLES = { rain: ["Chuva", "mm"], temp: ["Temperatura média", "°C"], wind: ["Vento médio", "km/h"] };
const daysOf = (p) => (p.length === 4 ? (Date.UTC(+p + 1, 0) - Date.UTC(+p, 0)) / 864e5 : p.length === 7 ? new Date(Date.UTC(+p.slice(0, 4), +p.slice(5), 0)).getUTCDate() : 1);
const two = (n) => String(n).padStart(2, "0");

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

/** Rain of a period: a total only when no day is missing, null when no day was measured. */
export function rainOf(row, key) {
  if (!row || row.rain === null || row.rain === undefined) return null;
  const all = daysOf(key), n = key.length === 10 ? 1 : row.days_rain;
  return { v: row.rain, atLeast: n < all, n, hours: all };
}
/** Values for the chart. A bar with more than a tenth of the days missing would look like a dry year. */
export const slots = (list, variable) => list.map((s) => {
  let k = null;
  if (variable === "rain") { k = rainOf(s.row, s.key); if (k && k.n < 0.9 * k.hours) k = null; }
  else if ((s.row?.[variable] ?? null) !== null) k = { v: s.row[variable], ...(variable === "temp" ? { lo: s.row.tmin, hi: s.row.tmax } : {}) };
  return { ...s, measured: k, usual: null };
});

export const inPlace = (list, area) => list.filter((s) => s.area && (s.area === area || (area in REGIONS && regionOf(s.area) === area)));
const day = (d) => `${+d.slice(8)} ${SHORT[d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const upper = (s) => s[0].toUpperCase() + s.slice(1);
const stat = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`;
const status = { ativa: "ativa no SNIRH", extinta: "extinta", desativada: "desativada", suspensa: "suspensa" };

const BOX = { c: [-9.6, 36.9, -6.1, 42.2], m: [-17.35, 32.35, -16.2, 33.15], a: [-31.4, 36.85, -24.9, 39.8] };
function map(list, area, features) {
  const region = area in REGIONS ? area : regionOf(area), mine = features.filter((f) => regionOf(f.properties.code) === region);
  const rings = (f) => (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates]).map((p) => p[0]);
  let [w, s, e, n] = BOX[region];
  if (!(area in REGIONS)) {
    const all = mine.filter((f) => f.properties.code === area).flatMap(rings).flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), pad = 0.08;
    [w, s, e, n] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  }
  const W = 400, H = Math.round((W * (n - s)) / ((e - w) * Math.cos((((s + n) / 2) * Math.PI) / 180))), x = (lon) => (((lon - w) / (e - w)) * W).toFixed(1), y = (lat) => (((n - lat) / (n - s)) * H).toFixed(1);
  return `<svg class="stationmap history ${H > W ? "upright" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa das estações com histórico. As mesmas estão na tabela.">
    ${mine.map((f) => `<path class="${f.properties.code === area ? "mine" : ""}" d="${rings(f).map((r) => `M${r.filter((_, i) => i % 2 === 0 || r.length < 40).map(([a, b]) => `${x(a)} ${y(b)}`).join("L")}Z`).join("")}"/>`).join("")}
    ${[...list].filter((q) => q.lat !== null).sort((a, b) => a.source.localeCompare(b.source) * -1).map((q) => `<a href="${link(q.id)}" tabindex="-1"><circle class="${q.source}" cx="${x(q.lon)}" cy="${y(q.lat)}" r="${area in REGIONS ? (q.source === "IPMA" ? 6 : 3.5) : 7}"><title>${esc(q.name)}, ${q.source}, ${q.from.slice(0, 4)} a ${q.to.slice(0, 4)}</title></circle></a>`).join("")}</svg>`;
}

/** List of the stations of a place. */
export function listHtml(all, area, features) {
  const list = inPlace(all, area).sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name, "pt")), country = all.find((s) => s.id === "ipma-PT100");
  const years = (n) => (n ? `${fmt(n / 365.25, 0)} anos` : "–");
  return `<div class="statbar"><label>Local<select id="histarea">${areaOptions(area)}</select></label></div>
    <section><h3>${placeName(area)}: ${list.length} ${list.length === 1 ? "série" : "séries"}</h3>${map(list, area, features)}
      <ul class="keys2"><li><i class="IPMA"></i>IPMA, valores mensais</li><li><i class="SNIRH"></i>SNIRH, valores diários</li></ul>
      ${area === "c" && country ? `<p><a href="${link(country.id)}">Média de Portugal continental desde 1931</a> (IPMA)</p>` : ""}
      <div class="scroll tall" tabindex="0" role="group" aria-label="Tabela das séries"><table class="stats"><thead><tr><th>Estação</th><th>Período</th><th class="n">Chuva</th><th class="n">Temperatura</th><th class="n">Vento</th></tr></thead>
      <tbody>${list.map((s) => `<tr><td><a href="${link(s.id)}">${esc(s.name)}</a><small>${esc(areaName(s.area))}, ${s.source}</small></td><td>${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}</td>${[s.days_rain, s.days_temp, s.days_wind].map((n) => `<td class="n">${years(n)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted">Os anos são a soma dos dias com valores: quase todas as séries têm falhas.</p></section>`;
}

/** One station: the whole series, one year or one month. `rows` are months and years, or days. */
export function stationHtml(s, rows, at, years) {
  const list = steps(rows, at), month = at.length === 7, year = at.slice(0, 4), v = (n) => (n === null || n === undefined ? "–" : fmt(n));
  const charts = Object.entries(VARIABLES).map(([k, [name, unit]]) => [k, name, unit, slots(list, k)]).filter(([, , , l]) => l.some((x) => x.measured));
  const has = (k) => list.some((x) => (x.row?.[k] ?? null) !== null), columns = [["rain", "Chuva, mm"], ["temp", "Média, °C"], ["tmin", "Mínima, °C"], ["tmax", "Máxima, °C"], ["wind", "Vento, km/h"]].filter(([k]) => has(k));
  const open = (key) => (key.length === 4 || (key.length === 7 && s.daily)), i = years.indexOf(year);
  const near = month ? [-1, 1].map((n) => new Date(Date.UTC(+year, +at.slice(5) - 1 + n, 1)).toISOString().slice(0, 7)).map((k) => (years.includes(k.slice(0, 4)) ? k : null)) : at ? [years[i - 1], years[i + 1]] : [];
  const cells = (x) => columns.map(([k]) => { const r = k === "rain" ? rainOf(x.row, x.key) : null; return `<td class="n">${k !== "rain" ? v(x.row?.[k]) : r ? `${r.atLeast ? "≥ " : ""}${fmt(r.v)}` : "–"}</td>`; }).join("");
  const partial = list.some((x) => rainOf(x.row, x.key)?.atLeast);
  return `<p><a href="#historico">Todas as séries</a>${at ? ` › <a href="${link(s.id)}">${esc(s.name)}</a>` : ""}${month ? ` › <a href="${link(s.id, year)}">${year}</a>` : ""}</p>
    <p class="muted">${s.source === "IPMA" ? "Série longa do IPMA" : `Estação ${esc(s.code)} do SNIRH${s.status ? `, ${status[s.status] ?? esc(s.status)}` : ""}`}${s.area ? `, ${esc(areaName(s.area))}` : ""}${s.altitude !== null ? `, ${fmt(s.altitude, 0)} m de altitude` : ""}. Valores de ${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}.</p>
    ${at ? "" : `<section><h3>Toda a série</h3><div class="cards">${s.rain_year === null ? "" : stat("Chuva por ano, média", `${fmt(s.rain_year, 0)}\u00a0mm`, `${s.years} anos completos`)}
      ${s.rain_max === null ? "" : stat("Dia com mais chuva", `${fmt(s.rain_max)}\u00a0mm`, day(s.rain_max_day))}${s.tmax === null ? "" : stat("Mais alta", `${fmt(s.tmax)}\u00a0°C`, day(s.tmax_day))}${s.tmin === null ? "" : stat("Mais baixa", `${fmt(s.tmin)}\u00a0°C`, day(s.tmin_day))}
      ${stat("Dias com chuva medida", fmt(s.days_rain, 0), s.days_temp ? `temperatura: ${fmt(s.days_temp, 0)}` : "sem temperatura")}</div></section>`}
    <section><h3>${at ? upper(periodName(at)) : "Ano a ano"}</h3>
      <div class="statbar"><label>Ano<select id="histyear" data-id="${s.id}"><option value="">Todos</option>${[...years].reverse().map((y) => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
        ${near.map((k, n) => (k ? `<a class="step" href="${link(s.id, k)}">${n ? `${k.length === 7 ? periodName(k) : k} ›` : `‹ ${k.length === 7 ? periodName(k) : k}`}</a>` : "")).join("")}</div>
      ${charts.length ? `<div class="duo">${charts.map(([k, name, unit, l]) => `<div><h4>${name}, ${unit}</h4>${chart(l, k, name)}</div>`).join("")}</div>` : "<p>Sem valores suficientes para um gráfico neste período.</p>"}
      ${partial ? '<p class="muted">Barra às riscas e sinal ≥: faltam dias, choveu pelo menos esse valor. Com mais de um décimo dos dias em falta, a barra não aparece e o valor fica só na tabela.</p>' : ""}
      ${columns.length ? `<div class="scroll tall" tabindex="0" role="group" aria-label="Tabela dos valores"><table class="stats"><thead><tr><th>${month ? "Dia" : at ? "Mês" : "Ano"}</th>${columns.map(([, n]) => `<th class="n">${n}</th>`).join("")}</tr></thead>
        <tbody>${(at ? list : [...list].reverse()).filter((x) => x.row).map((x) => `<tr><td>${open(x.key) ? `<a href="${link(s.id, x.key)}">${upper(x.key.length === 4 ? x.key : periodName(x.key))}</a>` : upper(periodName(x.key))}</td>${cells(x)}</tr>`).join("")}</tbody></table></div>` : ""}
      <p class="muted">${s.source === "IPMA" ? "Temperatura média: meio entre a mínima e a máxima. As séries longas juntam por vezes locais e instrumentos diferentes da mesma estação."
    : `Só valores desta estação. A chuva de um dia é a das 24 h até às 09:00 desse dia. ${s.excluded ? `O controlo de qualidade desta página retirou ${fmt(s.excluded, 0)} valores impossíveis, repetidos ou muito diferentes das vizinhas.` : "O controlo de qualidade desta página não retirou valores."}`}</p></section>`;
}
