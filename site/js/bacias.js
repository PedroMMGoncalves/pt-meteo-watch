// Page of the river basins: map, search and sheet of each basin and of its parts.
// The address holds what is open: #lima is the whole basin and #lima.19 its unit 19.
import { dayClock, esc, fmt } from "./model.js";
import { get } from "./satellite.js";
import * as b from "./basins.js";

const ARCHIVE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/main/data/", FILES = "data/basins/";
const $ = (id) => document.getElementById(id);
const narrow = () => matchMedia("(max-width:53.6875em)").matches, calm = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const read = (file, options) => get(file, options).then((r) => r.json());
const state = { index: null, spain: null, places: null, towns: [], forecast: undefined, wide: false, region: null, key: null, basin: null, units: new Map(), sel: null, zoom: null, level: 2, paint: "slope", roads: false };
const files = new Map();

const RAMP = ["#17333F", "#1E4E61", "#276C88", "#3789AD", "#5AA9CD", "#8CCAE6"];
const middle = (u) => { const t = Object.values(u.tc).sort((x, y) => x - y), i = t.length >> 1; return t.length % 2 ? t[i] : (t[i - 1] + t[i]) / 2; };
/** Colours of the units: name, unit of measure, limits of the classes, decimals, value. */
const PAINT = {
  slope: ["Declive médio do terreno", "%", [10, 15, 20, 25, 30], 0, (u) => u.slope],
  height: ["Altitude média", "m", [100, 300, 500, 700, 900], 0, (u) => u.zmean],
  time: ["Tempo de concentração", "h", [1, 2, 3, 5, 10], 1, middle],
  none: ["Só o relevo"],
};
/** The islands are much steeper and higher: with the classes of the mainland they would have one colour. */
const STEEP = { slope: [40, 50, 60, 70, 80], height: [300, 600, 900, 1200, 1500] }, AZORES = { slope: [15, 25, 35, 45, 55], height: [200, 300, 400, 500, 600] };
const paintOf = (k) => { const p = PAINT[k], steps = state.region && (state.index.regions[state.region].set ? AZORES : STEEP)[k]; return steps ? [...p.slice(0, 2), steps, ...p.slice(3)] : p; };
const LARGE = 2000; // km² from which the formulas of the time of concentration have no meaning
const item = (key) => state.index.list.find((x) => x.key === key);
const root = () => state.units.get("10");
const unit = (code) => (code === "0" ? root() : state.basin.units.find((u) => u.code === code));
const inside = (code, level) => state.basin.units.filter((u) => u.level === level && u.code.startsWith(code) && u.code !== code);
const shown = () => (state.level === 1 ? [root()] : state.zoom ? inside(state.zoom.code, state.level) : state.basin.units.filter((u) => u.level === state.level));
const periods = (key) => state.forecast?.rain.get(key);
const area = (v) => `${fmt(v, v < 1000 ? 1 : 0)} km²`;
const classOf = (u) => { const [, , limits, , value] = paintOf(state.paint); return limits ? RAMP[limits.filter((x) => value(u) >= x).length] : "transparent"; };
const valueOf = (u) => { const [name, measure, limits, digits, value] = paintOf(state.paint); return limits ? `${name}: ${fmt(value(u), digits)} ${measure}` : ""; };

/* Map */
const extent = (units) => {
  const out = [1e9, 1e9, -1e9, -1e9];
  for (const u of units) for (const p of u.g.match(/-?[\d.]+ -?[\d.]+/g)) { const [x, y] = p.split(" ").map(Number); out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], y); out[2] = Math.max(out[2], x); out[3] = Math.max(out[3], y); }
  return out;
};
const line = (d, width, color, more = "") => `<path class="way" stroke="#0B1216" stroke-opacity=".7" stroke-width="${width + 3}" d="${d}"/><path class="way" stroke="${color}" stroke-width="${width}" ${more} d="${d}"/>`;
function frame(view) {
  const svg = $("basinmap"), r = svg.getBoundingClientRect();
  svg.setAttribute("viewBox", view.join(" "));
  return Math.max(view[2] / (r.width || 700), view[3] / (r.height || 500)); // units of the drawing in one pixel
}
/** Places text only where there is room; what comes first wins. */
function labels(view, px) {
  const used = [], out = [], size = 13 * px;
  return { size, out, put(text, x, y, kind = "", before = "") {
    const w = text.length * size * 0.58 + 4 * px, box = [x - w / 2, y - size, x + w / 2, y + 4 * px];
    if (box[0] < view[0] || box[2] > view[0] + view[2] || used.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) return false;
    used.push(box);
    return out.push(`${before}<text class="${kind}" style="font-size:${size}px;stroke-width:${3.5 * px}px" x="${x}" y="${y}">${esc(text)}</text>`);
  } };
}
/** One island region: its outline, its basins and the rain of the next days in mm, as there is no rare rain yet. */
function drawRegion() {
  const { index, region } = state, place = index.regions[region], list = index.list.filter((x) => x.region === region), px = frame(place.view), text = labels(place.view, px);
  const day = (key) => periods(key)?.find((p) => p.hours === 24)?.mm ?? null;
  $("relief").removeAttribute("href");
  $("shapes").innerHTML = `<path class="land" d="${place.land}"/>` + list.map((x) => `<path class="u" tabindex="0" role="link" style="fill:${b.mmColor(day(x.key))}" aria-label="${esc(x.name)}, ${area(x.area)}" data-go="${b.hashOf(x.key, "0")}" d="${x.g}"/>`).join("");
  $("lines").innerHTML = "";
  for (const x of [...list].sort((p, q) => q.area - p.area)) text.put(x.name.replace(/^Ribeira sem nome \((.+?)(, Graciosa)?\)$/, "$1").replace(/ \(.*$/, "").replace(/^(Ribeira|Grota) (d[aeo]s? )?/, ""), x.c[0], x.c[1] + text.size * 0.35);
  $("marks").innerHTML = `<g id="focus"></g>${text.out.join("")}`;
  $("key").innerHTML = `<b>Chuva prevista em 24 horas</b>, mm<ul>${b.MM.names.map((name, i) => `<li><i style="background:${b.PARTS.colors[i]}"></i>${name}</li>`).join("")}<li><i class="land"></i>${place.set ? "sem bacia nesta página" : "por desenhar"}</li></ul>`;
}
/** Buttons of the whole maps: the mainland, with Spain, Madeira and the Azores, with a list of the islands that are ready. */
function places() {
  const now = state.region ?? (state.wide ? "1" : ""), all = Object.entries(state.index.regions ?? {}), set = state.index.regions?.[now]?.set, sets = new Map();
  for (const [key, r] of all) if (!sets.has(r.set ?? key)) sets.set(r.set ?? key, [key, r.set ?? r.name]);
  $("tools").innerHTML = [["", "Continente"], ["1", "Continente e Espanha"], ...sets.values()].map(([v, name]) => `<button type="button" data-wide="${v}" aria-pressed="${v === now || (!!set && name === set)}">${esc(name)}</button>`).join("")
    + (set ? `<label>Ilha <select id="isle">${all.filter(([, r]) => r.set === set).map(([key, r]) => `<option value="${key}"${key === now ? " selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>` : "");
  $("trail").innerHTML = `<strong>${state.region ? esc(state.index.regions[state.region].name) : "Portugal continental"}</strong>`;
}
function drawCountry() {
  places();
  drawRoads();
  if (state.region) { drawRegion(); return; }
  const mainland = state.index.list.filter((x) => !x.region);
  const { index, spain, wide } = state, [x0, y0, w, h] = wide ? index.all : index.view, top = wide ? 0 : 500, view = [x0 - 1000, y0 - top, w + 1000, h + top], px = frame(view), text = labels(view, px);
  $("relief").removeAttribute("href");
  const part = (key) => b.closest(periods(key), item(key).rare)?.part ?? null;
  $("shapes").innerHTML = (spain ?? []).filter((s) => !s.done).map((s) => `<path class="spain" d="${s.g}"/>`).join("") + index.todo.map((t) => `<path class="todo" d="${t.g}"/>`).join("")
    + mainland.map((x) => `<path class="u" tabindex="0" role="link" style="fill:${b.partColor(part(x.key))}" aria-label="${esc(x.name)}, ${area(x.area)}" data-go="${b.hashOf(x.key, "0")}" d="${x.g}"/>`).join("");
  $("lines").innerHTML = (spain ?? []).flatMap((s) => s.r.map(([a, d]) => `<path class="way" stroke="#5CC3F2" stroke-opacity=".8" stroke-width="${Math.min(3, 0.6 + Math.sqrt(a) / 90)}" d="${d}"/>`)).join("");
  if (wide) for (const s of spain ?? []) if (!s.done) text.put(`${s.name} (Espanha)`, s.c[0], s.c[1], "town");
  // Small basins have their name in the sea, with a line to them
  const at = (x) => (wide ? x.cw : x.c), small = mainland.filter((x) => x.area < 3000).sort((p, q) => at(p)[1] - at(q)[1]), edge = Math.min(...small.map((x) => at(x)[0])) - 45 * px;
  for (const x of mainland) if (x.area >= 3000) text.put(x.name.replace("Rio ", ""), at(x)[0], at(x)[1] + text.size * 0.35);
  small.reduce((last, x) => {
    const name = x.name.replace("Rio ", ""), [cx, cy] = at(x), y = Math.max(last + 18 * px, cy);
    text.put(name, edge - name.length * text.size * 0.27, y + text.size * 0.35, "", `<path class="way" stroke="#8FA3AB" stroke-width="1" d="M${edge + 3 * px} ${y}L${cx} ${cy}"/><circle cx="${cx}" cy="${cy}" r="${2 * px}" fill="#fff"/>`);
    return y;
  }, -1e9);
  for (const t of [...index.todo].sort((p, q) => q.area - p.area)) if (t.area > 500) text.put(t.name, t.c[0], t.c[1], "town");
  $("marks").innerHTML = `<g id="focus"></g>${text.out.join("")}`;
  $("key").innerHTML = `<b>Chuva prevista</b>, em percentagem da que acontece, em média, uma vez em 10 anos<ul>${b.PARTS.names.map((name, i) => `<li><i style="background:${b.PARTS.colors[i]}"></i>${name}</li>`).join("")}<li><i style="background:${b.PARTS.none}"></i>sem comparação</li><li><i class="todo"></i>por desenhar</li>${spain?.some((s) => !s.done) ? '<li><i class="spain"></i>parte em Espanha</li>' : ""}</ul>`;
}
const WIDE = 3000; // km² from which the map has names of regions and not of towns: the names of the page stay
/** Roads and places of OpenStreetMap over the relief, asked for only while the button is on. The image covers the whole stage, wider than the view. */
function drawRoads(view, px) {
  const on = state.roads && !!state.basin?.geo, r = $("basinmap").getBoundingClientRect(), w = r.width * px, h = r.height * px;
  $("stage").classList.toggle("roads", on);
  $("osm").hidden = !on;
  $("tiles").innerHTML = on ? b.tiles(state.basin.geo, [view[0] + (view[2] - w) / 2, view[1] + (view[3] - h) / 2, w, h], px).map((t) => `<image href="https://tile.openstreetmap.org/${t.z}/${t.x}/${t.y}.png" width="256.5" height="256.5" transform="matrix(${t.matrix.join(" ")})"/>`).join("") : "";
}
function drawBasin() {
  const { basin, sel, zoom, level, paint } = state, list = shown();
  let view = basin.view;
  if (zoom) { const [x0, y0, x1, y1] = extent(list), m = Math.max(x1 - x0, (y1 - y0) * 1.3) * 0.06; view = [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m]; }
  const px = frame(view), text = labels(view, px), part = sel.level > 1 && sel.area > sel.own + 0.05;
  const relief = $("relief");
  relief.setAttribute("href", `${FILES}${state.key}.jpg`); relief.setAttribute("width", basin.size[0]); relief.setAttribute("height", basin.size[1]);
  drawRoads(view, px);
  $("shapes").innerHTML = list.map((u) => `<path class="u${sel.level === 1 || b.upstream(sel.code, u.code) ? "" : " dim"}" tabindex="0" role="button" aria-pressed="${u === sel}" style="fill:${classOf(u)}" aria-label="${esc(u.name)}, ${area(u.area)}. ${valueOf(u)}" data-unit="${u.level}${u.code}" d="${u.g}"/>`).join("");
  const rivers = basin.rivers.filter(([order]) => order > 1 || zoom);
  $("lines").innerHTML = [["#0B1216", 3.4, 0.55], ["#5CC3F2", 1.2, 1]].map(([color, width, opacity]) => rivers.map(([order, d]) => `<path class="way" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${width + (order - 1) * 0.5}" d="${d}"/>`).join("")).join("");
  if (level > 1) for (const u of [...list].sort((p, q) => (q === sel) - (p === sel) || q.own - p.own)) { const [x0, y0, x1, y1] = extent([u]); if (u.c && (u === sel || Math.min(x1 - x0, y1 - y0) > 24 * px)) text.put(u.code, u.c[0], u.c[1] + text.size * 0.35); }
  if (!state.roads || (root().area > WIDE && !zoom)) for (const [name, x, y] of basin.towns) if (x > view[0] && x < view[0] + view[2] && y > view[1] && y < view[1] + view[3]) {
    const at = Math.max(x, view[0] + name.length * text.size * 0.3 + 6 * px), dot = `<circle cx="${x}" cy="${y}" r="${3 * px}" fill="#fff" stroke="#0B1216" stroke-width="${px}"/>`;
    text.put(name, at, y - 7 * px, "town", dot) || text.put(name, at, y + 17 * px, "town", dot); // above the dot, or below it
  }
  $("marks").innerHTML = `<path class="way" stroke="#fff" stroke-width="1.5" d="${root().g}"/>${part ? line(sel.f, 2, "#fff", 'stroke-dasharray="7 5"') : ""}${sel.level > 1 ? line(sel.g, 4, "#fff") : ""}${line(sel.p, 2, "#CBEBF8")}${basin.border.map((d) => `<path class="way frontier" d="${d}"/>`).join("")}<g id="focus"></g>${text.out.join("")}`;
  const up = zoom?.level === 3 ? unit(zoom.code[0]) : null, name = item(state.key).name;
  $("trail").innerHTML = `<a href="#">${esc(state.index.regions?.[item(state.key).region]?.name ?? "Portugal")}</a><span aria-hidden="true">›</span>${zoom ? `<a href="${b.hashOf(state.key, "0")}">${esc(name)}</a><span aria-hidden="true">›</span>${up ? `<button type="button" class="links" data-zoom="2${up.code}">${esc(up.name)}</button><span aria-hidden="true">›</span>` : ""}<strong>${esc(zoom.name)}</strong>` : `<strong>${esc(name)}</strong>`}`;
  const option = (u) => `<option value="${u.level}${u.code}"${u === sel ? " selected" : ""}>${esc(u.name)} (${u.code})</option>`, within = (l) => basin.units.filter((u) => u.level === l).map((u) => [u, inside(u.code, l + 1)]).filter(([, x]) => x.length);
  $("tools").innerHTML = [[1, "Bacia inteira"], [2, "Sub-bacias"], [3, "Sub-bacias menores"]].map(([l, n]) => `<button type="button" data-level="${l}" aria-pressed="${!zoom && level === l}">${n}</button>`).join("")
    + `<button type="button" data-roads aria-pressed="${state.roads}">Estradas e povoações</button>`
    + `<label>Cor <select id="paint">${Object.entries(PAINT).filter(([k]) => k !== "time" || root().area <= LARGE).map(([k, p]) => `<option value="${k}"${k === paint ? " selected" : ""}>${p[0]}</option>`).join("")}</select></label>`
    + `<label>Ir para <select id="jump"><option value="10">${esc(name)}, toda a bacia</option><optgroup label="Sub-bacias">${basin.units.filter((u) => u.level === 2).map(option).join("")}</optgroup>${[2, 3].flatMap((l) => within(l)).map(([g, x]) => `<optgroup label="Dentro de ${esc(g.name)} (${g.code})">${x.map(option).join("")}</optgroup>`).join("")}</select></label>`;
  const [title, measure, limits] = paintOf(paint);
  $("key").innerHTML = `${limits ? `<b>${title}</b>, ${measure}<ul>${RAMP.map((c, i) => `<li><i style="background:${c}"></i>${i === 0 ? `menos de ${limits[0]}` : i === limits.length ? `${limits[i - 1]} ou mais` : `${limits[i - 1]} a ${limits[i]}`}</li>`).join("")}` : "<ul>"}${basin.border.length ? '<li><i class="frontier"></i>fronteira</li>' : ""}</ul>`;
}

/* Sheet */
const pairs = (rows) => `<dl class="pairs">${rows.map(([name, value, note]) => `<dt>${name}${note ? `<small>${note}</small>` : ""}</dt><dd>${value}</dd>`).join("")}</dl>`;
function rainBlock(x) {
  const rain = periods(x.key);
  if (!rain?.length) return `<h3>Chuva prevista</h3><p>${state.forecast === undefined ? "A ler a previsão…" : "Sem previsão recente para esta bacia."}</p>`;
  const day = rain.find((p) => p.hours === 24), note = `Média da bacia: a maior chuva em cada número de horas, nos próximos 5 dias.${day?.mm >= 0.5 ? ` As 24 horas com mais chuva começam ${b.moment(day.start)}.` : ""} Modelo ICON, lido ${dayClock(state.forecast.at)}.`;
  if (!x.rare) return `<h3>Chuva prevista</h3>${pairs(rain.map((p) => [`Em ${p.hours} horas`, `${fmt(p.mm, 0)} mm`]))}<p class="muted">${note} ${x.group === "shared" ? "Ainda sem comparação com a chuva rara: falta juntar as estações espanholas." : x.region ? "Ainda sem comparação com a chuva rara nesta região." : "Sem comparação com a chuva rara: não há estações suficientes."}</p>`;
  return `<h3>Chuva prevista e chuva rara</h3><p><strong>${b.verdict(rain, x.rare)}</strong></p>${b.rainHtml(rain, x.rare)}<p class="muted">Valores em mm. ${note}</p><p class="muted">Chuva rara: ${x.rare.grid ? `em Espanha, grelha de 5 km da AEMET; em Portugal, ${x.rare.gauges} estações` : `${x.rare.gauges} estações`}, ${x.rare.years[0]} anos, de ${x.rare.years[1]} a ${x.rare.years[2]}.</p>`;
}
function countrySheet() {
  const { index, spain, region } = state, groups = Object.entries(b.GROUPS).map(([g, name]) => [name, index.list.filter((x) => x.group === g && (x.region ?? null) === region).sort((p, q) => (region ? q.area - p.area : p.c[1] - q.c[1]))]).filter(([, l]) => l.length);
  const note = (x) => { const l = b.line(periods(x.key), x.rare); return `<li><a href="${b.hashOf(x.key, "0")}"><strong>${esc(x.name)}</strong><span>${l.value}</span><small>${area(x.area)}${x.pt ? `, ${fmt(x.pt, 0)} em Portugal` : ""}${x.region ? "" : `. ${l.note}`}</small></a></li>`; };
  if (region) {
    $("sheet").innerHTML = `<h2 id="h-view" tabindex="-1">Bacias ${esc(index.regions[region].of)}</h2><p class="muted">${groups[0][1][0].official ? "Ribeiras com 1 km² ou mais, desenhadas a partir do LiDAR, com critérios mais baixos do que nas outras ilhas dos Açores. Em cada uma está a diferença para a carta oficial." : index.regions[region].set ? "Ribeiras com 3 km² ou mais, desenhadas a partir do LiDAR. Só aparecem as que têm nome e coincidem com a carta oficial das bacias dos Açores." : `${groups[0][1].length} bacias com 6 km² ou mais, desenhadas a partir do modelo oficial do terreno, de 10 m, que não é LiDAR.`}</p>
      <p class="muted">À direita: chuva prevista na bacia nos próximos 5 dias. Ainda não há comparação com a chuva rara.${index.regions[region].set ? " Nos Açores, cada quadrado do modelo tem cerca de 11 km: ribeiras vizinhas podem ter o mesmo valor." : ""}</p><ul class="choice">${groups[0][1].map(note).join("")}</ul>`;
    return;
  }
  $("sheet").innerHTML = `<h2 id="h-view" tabindex="-1">Bacias hidrográficas</h2><p class="muted">${index.list.filter((x) => !x.region).length} bacias desenhadas a partir do LiDAR. As outras aparecem só com o contorno geral da APA e vão sendo acrescentadas.</p>
    <p class="muted">À direita: chuva prevista na bacia nos próximos 5 dias.</p>${groups.map(([name, l]) => `<h3>${name}</h3><ul class="choice">${l.map(note).join("")}</ul>`).join("")}
    <h3>Por desenhar</h3><p>${index.todo.map((t) => esc(t.name)).sort((p, q) => p.localeCompare(q, "pt")).join(", ")}.</p>
    ${spain ? `<h3>Área dos rios partilhados com Espanha</h3>${pairs(spain.map((s) => [esc(s.name), `${fmt(s.es + s.pt, 0)} km²`, `${fmt(s.pt, 0)} em Portugal${s.done ? "" : ". Área oficial da APA em Portugal; contorno em Espanha"}`]))}` : ""}`;
}
function basinSheet() {
  const { sel, basin } = state, x = item(state.key), times = Object.entries(sel.tc).sort((p, q) => p[1] - q[1]), low = times[0][1], high = times.at(-1)[1], whole = sel.level === 1;
  const part = !whole && sel.area > sel.own + 0.05, large = sel.area > LARGE, smaller = sel.level === 2 || sel.level === 3 ? inside(sel.code, sel.level + 1) : [], open = $("shape")?.open;
  const abroad = sel.pt === undefined ? null : Math.max(0, sel.area - sel.pt), X = (v) => 44 + 400 * v, Y = (v) => 150 - 130 * v;
  $("sheet").innerHTML = `<h2 id="h-view" tabindex="-1">${esc(sel.name)}</h2>${whole ? "" : `<p class="muted">Sub-bacia ${sel.code}, na bacia ${esc(b.of(x.name))}.</p>`}${part ? `<p class="muted">Este troço tem ${area(sel.own)}. As medidas são de toda a área a montante, a tracejado no mapa.</p>` : ""}
    <dl class="figures"><div><dt>km² de área</dt><dd>${fmt(sel.area, sel.area < 1000 ? 1 : 0)}</dd></div><div><dt>${sel.stem ? "km de rio até aqui" : "km de rio"}</dt><dd>${fmt(sel.stem ?? sel.length, 0)}</dd></div><div><dt>m de altitude máxima</dt><dd>${fmt(sel.zmax, 0)}</dd></div></dl>
    ${abroad === null ? "" : `<p class="muted">Em Portugal: ${area(sel.pt)}. Em Espanha: ${area(abroad)}.</p>`}
    ${whole && x.official ? `<p class="muted">Na carta oficial dos Açores, esta ribeira tem ${area(x.official[0])}. Os dois contornos coincidem em ${x.official[1]} %.${x.official[1] < 85 ? " O desenho é aproximado." : ""}</p>` : ""}
    ${smaller.length > 1 && state.zoom !== sel ? `<p><button type="button" class="enter" data-zoom="${sel.level}${sel.code}">Ver as ${smaller.length} sub-bacias menores</button></p>` : ""}
    ${whole ? rainBlock(x) : `<p class="muted">A chuva prevista é calculada para toda a bacia: <a href="${b.hashOf(state.key, "0")}">ver ${esc(x.name)}</a>.</p>`}
    <details id="shape"${open || !whole ? " open" : ""}><summary>Relevo, forma e tempo de concentração</summary>
    <h3>Relevo</h3><svg viewBox="0 0 460 176" role="img" aria-label="Parte da área acima de cada altitude, de ${sel.zmin} a ${sel.zmax} metros"><path d="M44 16V150H446" fill="none" stroke="#5B7079"/><path d="M${sel.hyp.map((v, i) => `${X(v)} ${Y(i / 10)}`).join("L")}L44 150Z" fill="#5CC3F240" stroke="#5CC3F2" stroke-width="2"/><text x="38" y="26" text-anchor="end">${sel.zmax}</text><text x="38" y="153" text-anchor="end">${sel.zmin}</text><text x="56" y="14">m de altitude</text><text x="44" y="169">0</text><text x="446" y="169" text-anchor="end">100 % da área</text></svg>
    ${pairs([["Altitude média", `${fmt(sel.zmean, 0)} m`], ["Declive médio do terreno", `${fmt(sel.slope)} %`], ["Declive do rio", `${fmt(sel.river, 2)} %`]])}
    <h3>Forma e linhas de água</h3>${pairs([["Percurso mais longo da água", `${fmt(sel.length)} km`, sel.stem ? "Pode seguir um afluente" : ""], ["Perímetro", `${fmt(sel.perimeter)} km`], ["Índice de compacidade", fmt(sel.kc, 2), "1 é um círculo. Quanto maior, mais alongada ou recortada"], ["Fator de forma", fmt(sel.kf, 2), "Área a dividir pelo quadrado do comprimento"], ["Densidade de drenagem", `${fmt(sel.dd, 2)} km/km²`], ["Ordem do rio (Strahler)", sel.order], ["Integral hipsométrico", fmt(sel.hi, 2)]])}
    <h3>Tempo de concentração</h3>${large ? '<p class="muted">Não é mostrado: as fórmulas foram feitas para bacias muito menores.</p>' : `<p class="muted">Tempo até a água de toda a bacia chegar à saída: de ${b.span(low)} a ${b.span(high)}, conforme a fórmula.${sel.area > 200 ? " Não conta as barragens." : ""}</p>${pairs(times.map(([name, v]) => [esc(name), b.span(v)]))}`}</details>`;
}

function draw() {
  if (state.basin) { drawBasin(); basinSheet(); } else { drawCountry(); countrySheet(); }
  const title = state.basin ? state.sel.name : "Bacias hidrográficas";
  document.title = `${title}, PT Meteo Watch`;
  $("read").textContent = state.forecast ? `Previsão lida ${dayClock(state.forecast.at)}` : "";
}
/** Shows a unit. On the map the level stays; from a link or a list the map follows the unit. */
function choose(u, follow) {
  state.sel = u;
  if (!follow) return;
  state.zoom = u.level === 4 ? unit(u.code.slice(0, 2)) : u.level === 3 && u.code.length > 1 ? unit(u.code[0]) : null;
  state.level = u.level === 1 ? 2 : u.level;
}
async function openHash(move = true) {
  const to = b.parseHash(location.hash), known = to && item(to.key), hash = location.hash;
  if (!known) Object.assign(state, { key: null, basin: null, sel: null, zoom: null });
  else if (state.key !== to.key || !state.basin) {
    try {
      if (!files.has(to.key)) files.set(to.key, await read(`${FILES}${to.key}.json`));
    } catch (e) {
      console.error(e);
      if (location.hash === hash) { Object.assign(state, { key: null, basin: null, sel: null, zoom: null }); draw(); $("sheet").insertAdjacentHTML("afterbegin", `<p class="noscript">Não foi possível ler a bacia ${esc(b.of(known.name))}. Tente novamente.</p>`); }
      return;
    }
    if (location.hash !== hash) return; // another one was opened meanwhile
    const basin = files.get(to.key);
    Object.assign(state, { key: to.key, region: known.region ?? null, basin, units: new Map(basin.units.map((u) => [`${u.level}${u.code}`, u])) });
    if (state.paint === "time" && root().area > LARGE) state.paint = "slope";
  }
  if (known) choose(unit(to.code) ?? root(), true);
  draw();
  if (move) show();
}
function show() {
  $("h-view").focus({ preventScroll: true });
  $("said").textContent = state.basin ? `${state.sel.name}, ${area(state.sel.area)}` : "Mapa das bacias";
  if (narrow() && state.basin) $("sheet").scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" });
}
/** A unit chosen on the page: the address changes without going through openHash. */
function pick(u, follow) {
  choose(u, follow);
  history.pushState(null, "", b.hashOf(state.key, u.code));
  draw();
}

/* Search */
function find() {
  const q = $("q").value, list = state.places ? b.search(q, state.places, state.towns) : [], box = $("found");
  box.hidden = q.trim().length < 2;
  box.innerHTML = list.length ? list.map((r) => `<li><a href="#${r.hash}">${esc(r.name)}<small>${esc(r.note)}</small></a></li>`).join("") : "<li><p>Sem resultados nas bacias já desenhadas.</p></li>";
}
$("q").addEventListener("input", find);
$("q").addEventListener("focus", find);
$("lookup").addEventListener("keydown", (e) => {
  const links = [...$("found").querySelectorAll("a")], i = links.indexOf(document.activeElement);
  if (e.key === "Escape") { $("found").hidden = true; $("q").focus(); $("found").hidden = true; } else if (e.key === "Enter" && e.target === $("q") && links[0]) { e.preventDefault(); links[0].click(); }
  else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && links.length && !$("found").hidden) { e.preventDefault(); const to = i + (e.key === "ArrowDown" ? 1 : -1); (to < 0 ? $("q") : links[Math.min(to, links.length - 1)]).focus(); }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#lookup")) $("found").hidden = true;
  const link = e.target.closest("#found a");
  if (link) { $("found").hidden = true; $("q").value = ""; if (link.hash === location.hash) openHash(); return; }
  const t = e.target.closest("[data-go],[data-unit],[data-level],[data-zoom],[data-wide],[data-roads]");
  if (!t) return;
  const d = t.dataset;
  const back = (selector) => document.querySelector(selector)?.focus({ preventScroll: true });
  if (d.roads !== undefined) { state.roads = !state.roads; drawBasin(); back("[data-roads]"); }
  else if (d.go) location.hash = d.go;
  else if (d.wide !== undefined) { state.wide = d.wide === "1"; state.region = d.wide.length > 1 ? d.wide : null; draw(); back(`[data-wide="${d.wide}"]`); }
  else if (d.unit) { pick(state.units.get(d.unit)); $("said").textContent = `${state.sel.name}, ${area(state.sel.area)}`; if (narrow()) show(); else back(`[data-unit="${d.unit}"]`); }
  else if (d.level) { state.level = +d.level; state.zoom = null; if (state.sel.level > state.level || state.level === 1) pick(root()); else draw(); back(`[data-level="${d.level}"]`); }
  else if (d.zoom) { const u = state.units.get(d.zoom); pick(u); state.zoom = u; state.level = u.level + 1; draw(); show(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "paint") { state.paint = e.target.value; drawBasin(); $("paint").focus(); }
  if (e.target.id === "isle") { state.region = e.target.value; draw(); $("isle").focus(); }
  if (e.target.id === "jump") { pick(state.units.get(e.target.value), true); $("jump").focus(); }
});
$("basinmap").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("path.u")) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click", { bubbles: true })); } });
$("basinmap").addEventListener("focusin", (e) => { if (e.target.matches("path.u:focus-visible")) $("focus").innerHTML = line(e.target.getAttribute("d"), 5, "#fff"); });
$("basinmap").addEventListener("focusout", () => { const f = $("focus"); if (f) f.innerHTML = ""; });
$("basinmap").addEventListener("pointermove", (e) => {
  const u = state.units.get(e.target.dataset?.unit), x = e.target.dataset?.go && item(e.target.dataset.go.slice(1)), tip = $("tip");
  tip.hidden = !(u || x) || e.pointerType === "touch";
  if (tip.hidden) return;
  const l = x && b.line(periods(x.key), x.rare), r = $("stage").getBoundingClientRect();
  tip.innerHTML = u ? `<strong>${esc(u.name)}</strong><br>${area(u.area)}${PAINT[state.paint][2] ? `<br>${valueOf(u)}` : ""}` : `<strong>${esc(x.name)}</strong><br>${l.value}<br>${l.note}`;
  tip.style.left = `${Math.max(0, Math.min(e.clientX - r.left + 14, r.width - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.min(e.clientY - r.top + 14, r.height - tip.offsetHeight - 4)}px`;
});
$("basinmap").addEventListener("pointerleave", () => { $("tip").hidden = true; });
addEventListener("popstate", () => openHash());
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; if (state.index) (state.basin ? drawBasin : drawCountry)(); } });

async function forecast() {
  try { state.forecast = b.parseForecast(await read(`${ARCHIVE}basins/latest.json`, { cache: "no-cache" }), Date.now()); } catch (e) { console.error(e); state.forecast ??= null; }
  if (state.index) { const at = document.activeElement?.id; draw(); if (at) $(at)?.focus({ preventScroll: true }); }
}
async function start() {
  try { state.index = await read(`${FILES}index.json`); } catch (e) { console.error(e); $("h-view").textContent = "Não foi possível ler as bacias"; return; }
  state.sel = null;
  await openHash(Boolean(b.parseHash(location.hash)));
  forecast();
  read(`${FILES}places.json`).then(async (p) => { state.towns = await read("data/towns.json"); state.places = p; if (document.activeElement === $("q")) find(); }).catch(console.error);
  read(`${FILES}spain.json`).then((s) => { state.spain = s; if (!state.basin) draw(); }).catch(console.error);
  document.fonts?.ready.then(() => (state.basin ? drawBasin : drawCountry)());
}
start();
setInterval(forecast, 30 * 60e3);
