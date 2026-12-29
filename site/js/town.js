// Forecast for one municipality: rain, gusts, waves and tide in the next 72 h.
// It shows values and the time of the peak. It never derives a level of risk.
// The functions above "loading" are pure and tested in tests/.
import { stored } from "./forecast.js";
import { clock, dayClock, esc, fmt, FUTURE_H, HOUR, LEVEL_NAME, local, midnights, typeShort } from "./model.js";
import { get } from "./satellite.js";

const WAVES = "wave_height_meteofrance_wave", LEVEL = "sea_level_height_msl_meteofrance_currents";
const usable = (list, times) => (list?.length === times.length && list.some((v) => v !== null) ? list : null);

/** Join the two answers of Open-Meteo. `sea` is null inland or when its request failed. */
export function parseTown(weather, sea) {
  const h = weather?.hourly, times = h?.time?.map((t) => Date.parse(`${t}Z`));
  if (!times?.length || !h.precipitation || !h.wind_gusts_10m) throw new Error("Previsão do concelho incompleta");
  const same = sea?.hourly?.time?.[0] === h.time[0];
  return { times, rain: h.precipitation, gusts: h.wind_gusts_10m,
    waves: same ? usable(sea.hourly[WAVES], times) : null, level: same ? usable(sea.hourly[LEVEL], times) : null };
}

/** Hours of the chart: from the current hour to 72 h ahead. Rain at a given time fell in
 *  the hour before it, so the first bar is the current hour. */
export function windowOf(times, now) {
  const from = Math.floor(now / HOUR) * HOUR, to = from + FUTURE_H * HOUR;
  return { from, to, hours: times.flatMap((t, i) => (t >= from && t <= to ? [i] : [])) };
}

/** Highest value and the first time that it happens, or null without data. */
export function peak(values, times, hours) {
  let best = null;
  for (const i of hours) if (values[i] !== null && (!best || values[i] > best.v)) best = { v: values[i], t: times[i] };
  return best;
}

/** High and low tides: the top of a parabola through the hours around each extreme. */
export function tides(times, level) {
  const out = [];
  for (let i = 1; i < level.length - 1; i++) {
    const [a, b, c] = [level[i - 1], level[i], level[i + 1]];
    if (a === null || b === null || c === null) continue;
    const high = b > a && b >= c, low = b < a && b <= c;
    if (high || low) out.push({ t: times[i] + ((a - c) / (2 * (a - 2 * b + c))) * HOUR, high });
  }
  return out;
}
/** Model times are good to some minutes only, so they are shown to the nearest 5. */
export const tideClock = (t) => dayClock(Math.round(t / 300e3) * 300e3);

/** Rows of 3 h for the table. */
export function periods(data, now) {
  const { from, to } = windowOf(data.times, now), out = [];
  const top = (values, hours) => (values ? peak(values, data.times, hours)?.v ?? null : null);
  for (let t = from; t < to; t += 3 * HOUR) {
    const rain = data.times.flatMap((x, i) => (x > t && x <= t + 3 * HOUR ? [i] : []));
    const values = rain.map((i) => data.rain[i]).filter((v) => v !== null);
    out.push({ t, rain: values.length === 3 ? values.reduce((a, b) => a + b, 0) : null, gusts: top(data.gusts, rain), waves: top(data.waves, rain) });
  }
  return out;
}

/** Values of one hour in words, for the time cursor and the pointer. */
/** Values for the hour that ends at t: total rain, highest gust, and the waves at its end. */
export function readout(data, t) {
  const i = Math.round((t - data.times[0]) / HOUR);
  if (!(i >= 0 && i < data.times.length)) return "";
  const say = (name, v, unit, digits = 1) => (v === null || v === undefined ? "" : `${name} ${fmt(v, digits)} ${unit}`);
  return `${dayClock(data.times[i] - HOUR)} às ${clock(data.times[i])}: ${[say("chuva", data.rain[i], "mm"), say("rajadas", data.gusts[i], "km/h", 0),
    say("ondas", data.waves?.[i], "m")].filter(Boolean).join(", ")}`;
}

const W = 400, LEFT = 30, RIGHT = 6, PLOT = 54, GAP = 38;
/** Position on the time axis of the chart, in units of its drawing. */
export const chartX = (t, w) => LEFT + ((t - w.from) / (w.to - w.from)) * (W - LEFT - RIGHT);
export const chartTime = (x, w) => w.from + ((Math.min(W - RIGHT, Math.max(LEFT, x)) - LEFT) / (W - LEFT - RIGHT)) * (w.to - w.from);
export const CHART_W = W;

const PANELS = {
  rain: { name: "Chuva por hora", unit: "mm", color: "#6CB6E8", floor: 2, digits: 1 },
  gusts: { name: "Rajadas", unit: "km/h", color: "#5CC8A8", floor: 40, digits: 0 },
  waves: { name: "Altura das ondas", unit: "m", color: "#A9A2F5", floor: 2, digits: 1 },
};
const niceTop = (v) => [2, 4, 6, 8, 10, 20, 30, 40, 60, 80, 100, 120, 160, 200, 300].find((s) => s >= v) ?? Math.ceil(v / 100) * 100;

/** Drawing with the warnings of the areas on top and one panel for each variable. */
export function townChart(data, warnings, areaLabel, now) {
  const w = windowOf(data.times, now), x = (t) => chartX(t, w);
  const lanes = warnings.filter((k) => k.end > w.from && k.start < w.to).sort((a, b) => a.start - b.start);
  let y = 0, out = "";
  for (const k of lanes) {
    const a = x(Math.max(k.start, w.from)), b = x(Math.min(k.end, w.to)), on = k.start <= now;
    const text = `${areaLabel(k.area)}${typeShort(k.type)}, ${LEVEL_NAME[k.level]}`, wide = text.length * 6.2 + 8;
    const [at, anchor, inside] = b - a > wide ? [a + 5, "start", true] : b + wide < W ? [b + 5, "start", false] : [a - 5, "end", false];
    out += `<g class="${k.level}"><rect class="bar${on ? " on" : ""}" x="${a.toFixed(1)}" y="${y + 1}" width="${Math.max(b - a, 2).toFixed(1)}" height="16" rx="3"/>
      <text class="${inside && on ? "ink" : ""}" x="${at.toFixed(1)}" y="${y + 13}" text-anchor="${anchor}">${esc(text)}</text></g>`;
    y += 20;
  }
  const top = y, nights = midnights(now).filter((n) => n < w.to);
  const said = [];
  for (const [key, p] of Object.entries(PANELS)) {
    const values = data[key];
    if (!values) continue;
    const best = peak(values, data.times, key === "rain" ? w.hours.slice(1) : w.hours);
    const y0 = y + GAP - 4, base = y0 + PLOT, max = niceTop(Math.max(p.floor, best?.v ?? 0)), yy = (v) => base - (v / max) * PLOT;
    const none = key === "rain" && best && best.v < 0.1;
    const label = !best ? "sem dados" : none ? "sem chuva prevista" : `máximo ${fmt(best.v, p.digits)} ${p.unit}, ${dayClock(best.t)}`;
    said.push(`${p.name}: ${label}`);
    out += `<text class="name" x="0" y="${y + 17}">${p.name}, ${p.unit}</text><text class="best" x="${W - RIGHT}" y="${y + 17}" text-anchor="end">${label}</text>`;
    for (const v of [0, max / 2, max]) out += `<line class="grid" x1="${LEFT}" x2="${W - RIGHT}" y1="${yy(v)}" y2="${yy(v)}"/>${v === max / 2 ? "" : `<text x="${LEFT - 5}" y="${yy(v) + 4}" text-anchor="end">${fmt(v)}</text>`}`;
    if (key === "rain") {
      const width = (W - LEFT - RIGHT) / FUTURE_H - 1;
      for (const i of w.hours.slice(1)) if (values[i] >= 0.05) out += `<rect x="${(x(data.times[i] - HOUR) + 0.5).toFixed(1)}" y="${yy(values[i]).toFixed(1)}" width="${width.toFixed(1)}" height="${(base - yy(values[i])).toFixed(1)}" fill="${p.color}"/>`;
    } else {
      let path = "", pen = false;
      for (const i of w.hours) { if (values[i] === null) pen = false; else { path += `${pen ? "L" : "M"}${x(data.times[i]).toFixed(1)} ${yy(values[i]).toFixed(1)}`; pen = true; } }
      out += `<path d="${path}" fill="none" stroke="${p.color}" stroke-width="2" stroke-linejoin="round"/>`;
    }
    if (best && !none) out += `<circle cx="${(x(best.t) - (key === "rain" ? 2.5 : 0)).toFixed(1)}" cy="${yy(best.v).toFixed(1)}" r="4" fill="#fff" stroke="#0B1216" stroke-width="2"/>`;
    y += GAP + PLOT;
    if (key === "waves" && data.level) { // high tides, under the waves
      for (const k of tides(data.times, data.level)) if (k.high && k.t > w.from && k.t < w.to) out += `<path class="tide" d="M${x(k.t).toFixed(1)} ${y - 2}l4 7h-8z"/>`;
      y += 8;
    }
  }
  const guides = nights.map((n) => `<line class="grid" x1="${x(n)}" x2="${x(n)}" y1="${top + 24}" y2="${y}"/>${x(n) < W - 40 ? `<text x="${x(n) + 3}" y="${y + 14}">${local(n).week} ${local(n).day}</text>` : ""}`).join("");
  return { text: said.join(". "), svg: `<svg viewBox="0 0 ${W} ${y + 20}" role="img" aria-label="Previsão para 72 h. ${esc(said.join(". "))}">${guides}${out}<line class="hair" x1="0" x2="0" y1="0" y2="${y}" visibility="hidden"/></svg>` };
}

/** Everything under the name of the municipality, without the values of the cursor.
 *  `known` is null when the warnings could not be read: that is not the same as none. */
export function townHtml(town, data, known, areaName, now) {
  const warnings = known ?? [], several = town.areas.length > 1;
  const { svg } = townChart(data, warnings, (a) => (several ? `${areaName(a).replace(/^Madeira, /, "")}: ` : ""), now);
  const next = data.level ? tides(data.times, data.level).filter((k) => k.t > now) : [];
  const list = (high) => next.filter((k) => k.high === high).slice(0, 4).map((k) => tideClock(k.t)).join(", ");
  const { hours } = windowOf(data.times, now), best = data.waves && peak(data.waves, data.times, hours);
  const near = best && data.level && tides(data.times, data.level).filter((k) => k.high).sort((a, b) => Math.abs(a.t - best.t) - Math.abs(b.t - best.t))[0];
  const total = hours.slice(1).reduce((a, i) => a + (data.rain[i] ?? 0), 0);
  const cell = (v, digits) => `<td>${fmt(v, digits)}</td>`;
  const active = warnings.filter((k) => k.end > now);
  return `${!known ? '<p class="muted">Avisos indisponíveis.</p>' : active.length ? "" : `<p class="muted">Sem avisos do IPMA para ${esc(town.areas.map(areaName).join(" nem "))}.</p>`}${svg}
    <p class="readout"></p>
    <p>Chuva total em 72 h: ${fmt(total, 0)} mm. Cada barra é a chuva de uma hora.</p>
    ${next.length ? `<p><strong>Marés</strong>, hora aproximada<br>Preia-mar (▲): ${list(true)}<br>Baixa-mar: ${list(false)}${near ? `<br>Preia-mar mais próxima das ondas mais altas: ${tideClock(near.t)}` : ""}</p>` : ""}
    ${town.sea && !data.waves ? '<p class="muted">Ondas e marés indisponíveis.</p>' : ""}
    <details><summary>Ver em tabela</summary><table><thead><tr><th scope="col">3 h desde</th><th scope="col">Chuva, mm</th><th scope="col">Rajada, km/h</th>${data.waves ? '<th scope="col">Ondas, m</th>' : ""}</tr></thead>
      <tbody>${periods(data, now).map((r) => `<tr><th scope="row">${dayClock(r.t)}</th>${cell(r.rain, 1)}${cell(r.gusts, 0)}${data.waves ? cell(r.waves, 1) : ""}</tr>`).join("")}</tbody></table></details>
    <p class="muted">Resultado de modelos (DWD ICON${data.waves ? "; ondas e nível do mar da Météo-France" : ""}) para ${town.sea ? "a zona da sede e o mar em frente" : "a zona da sede do concelho"}. Não é do IPMA nem um aviso, e os extremos locais podem ser maiores.${next.length ? " Marés não oficiais, não usar para navegação." : ""} <a href="https://open-meteo.com/" lang="en">Weather data by Open-Meteo.com</a></p>`;
}

/** Options of the list: districts and islands, with their municipalities by name. */
export function townOptions(towns) {
  const groups = Map.groupBy ? Map.groupBy(towns, (t) => t.group) : towns.reduce((g, t) => g.set(t.group, [...(g.get(t.group) ?? []), t]), new Map());
  const islands = (list) => list[0].code > "31";
  return [...groups].sort(([a, x], [b, y]) => islands(x) - islands(y) || a.localeCompare(b, "pt")).map(([name, list]) =>
    `<optgroup label="${esc(name)}">${[...list].sort((a, b) => a.name.localeCompare(b.name, "pt")).map((t) => `<option value="${t.code}">${esc(t.name)}</option>`).join("")}</optgroup>`).join("");
}
export const warningsOf = (town, warnings) => warnings && warnings.filter((k) => town.areas.includes(k.area));

// -------------------------------------------------------------------- loading

export const loadTowns = async () => (await get("data/towns.json")).json();

/** Two requests at most, kept in the browser for 3 h. Without the sea, the rest is shown. */
export async function loadTown(town, now = Date.now()) {
  const hour = (t) => new Date(t).toISOString().slice(0, 13) + ":00";
  const ask = (host, [lat, lon], more) => stored(`town-${town.code}-${more.hourly}`, `${host}?${new URLSearchParams({ latitude: lat, longitude: lon,
    start_hour: hour(now - 3 * HOUR), end_hour: hour(now + 78 * HOUR), timezone: "GMT", ...more })}`);
  const [weather, sea] = await Promise.allSettled([
    ask("https://api.open-meteo.com/v1/forecast", town.at, { hourly: "precipitation,wind_gusts_10m", models: "icon_seamless" }),
    town.sea ? ask("https://marine-api.open-meteo.com/v1/marine", town.sea, { hourly: "wave_height,sea_level_height_msl", models: "meteofrance_wave,meteofrance_currents" }) : null]);
  if (weather.status === "rejected") throw weather.reason;
  if (sea.status === "rejected") console.error(sea.reason);
  return parseTown(weather.value, sea.value ?? null);
}
