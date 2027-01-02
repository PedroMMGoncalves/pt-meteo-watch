import * as L from "../vendor/leaflet/leaflet.js";
import * as m from "./model.js";
import * as sat from "./satellite.js";
import * as measured from "./measured.js";
import { keepLettering } from "./lettering.js";
import { dryText, extremes, rainOf, rainTotal } from "./extremes.js";
import * as tr from "./trend.js";
import * as fc from "./forecast.js";
import * as fr from "./fronts.js";
import * as rd from "./radar.js";
import * as isl from "./islands.js";
import { contours, labels, refine } from "./isobars.js";
import * as ex from "./extra.js";
import * as sw from "./seawind.js";
import * as hm from "./hazardmap.js";
import * as rv from "./reservoirs.js";
import { EXTRAS as MORE } from "./hazards.js";
import * as tw from "./town.js";
import * as nt from "./networks.js";
import * as pl from "./place.js";
import * as pn from "./panel.js";
import * as hz from "./hazards.js";
import { ready } from "./ready.js";
import * as sr from "./series.js";
import * as mt from "./metar.js";
import * as rs from "./rainsum.js";
import * as bs from "./basins.js";
import * as em from "./estimate.js";
import * as es from "./spain.js";
import * as sn from "./snirh.js";
import * as st from "./stats.js";
import * as tg from "./gauge.js";
import { createParticles, paintField } from "./wind.js";

const IPMA = "https://api.ipma.pt/open-data/";
const STATIONS = `${IPMA}observation/meteorology/stations/`;
const ARCHIVE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/main/data/";
const REFRESH = 5 * 60e3;
const EXTRAS = { ...ex.EXTRAS, ...MORE };
const EXTRA_GROUPS = { "Avisado ou previsto": ["terreno", "espanha", "incendio", "caudal", "poeiras"], Registado: ["ocorrencias", "sismos", "ardida", "ventomar", "albufeiras"], Cartografia: ["inundacao", "radao"] };
const REGION = { p: "Tudo", c: "Continente", a: "Açores", m: "Madeira", n: "Atlântico" };
const wide = (r) => r === "p" || r === "n"; // views without insets
const FIT = { n: [[24, -46], [59, 6]], p: [[32.3, -31.4], [42.3, -6.1]], c: [[36.85, -9.6], [42.25, -6.1]], a: [[36.8, -31.5], [39.9, -24.8]], m: [[32.35, -17.35], [33.2, -16.2]] };
const COLOR = { green: "#7FB58F", yellow: "#F6D72E", orange: "#F28C1E", red: "#E5383B" };

const $ = (id) => document.getElementById(id);
const { esc, fmt } = m;
const small = () => matchMedia("(max-width:53.6875em),(max-width:62.5em) and (max-height:31.25em)").matches; // as in style.css
/** Size of the page text relative to 16 px. It grows on large monitors, and so do the marks. */
const unit = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

const state = {
  t: null, // null follows the clock
  selected: null, // {area} or {group}
  main: "p", // region on the main map; "p" is the whole country, "n" the North Atlantic
  product: "geocolour", latest: null, imageError: false,
  warnings: null, warningsFile: null, readAt: null, warningsError: false,
  snapshots: [], runs: [], // from the archive
  stations: new Map(), stationsError: false, station: null, observations: null, series: new Map(), top3: false, observationsError: false, areaStations: new Map(), chart: "temp",
  areas: null, playing: false, playingAhead: false, notes: {}, nearAll: false,
  place: pl.NONE, tab: "resumo", others: false, openRows: new Set(), auto: { dots: true, extra: true }, // auto: layers that a tab may change
  civilAt: 0, civilError: false, riversError: false, damsError: false,
  warned: true, // warnings drawn on the map; on at every visit, so that nobody misses one by an old choice
  forecast: "", isobars: false, autoIsobars: false, fieldError: false,
  fronts: false, autoFronts: false, frontCharts: null, frontError: false, pressureError: false, grid: null, forecastRun: null, forecastError: false,
  radar: false, radarFrames: null, radarError: false, islandsShown: null, // null while the colours are checked
  lines: null, minMag: 0,
  extra: "", extraError: false, fire: null, municipalities: null, quakes: null,
  towns: [], townsError: false, town: "", townData: null, townError: false,
  reports: null, sums: null, snirh: null, spain: false, spainStations: null, readTimes: {}, failed: new Set(), // more stations
  net: "I", netNote: "", oldStations: false, listNet: "T", listAll: false,
  estimate: false, elevation: null, estimateError: false, silent: [], // map between stations, and stations without data
  particles: !matchMedia("(prefers-reduced-motion:reduce)").matches,
};
const now = () => Date.now();
const cursor = () => state.t ?? now();
const isPast = () => state.t !== null && state.t < now() - 60e3;

/** What the archive knew at the cursor, or null outside the past or without a record. */
const archived = () => (isPast() && state.runs.length && state.t < state.runs.at(-1) + 60e3
  ? m.archivedAt(state.snapshots, state.runs, state.t) : null);
/** Warnings to show: today's list, or the archived one when the cursor is in the past. */
const shown = () => archived()?.warnings ?? state.warnings;
/** Why the current list cannot say that there are no warnings, or "". */
const doubt = () => (!state.warnings || archived() ? "" : m.doubtOf(state.warningsFile, now()));
const calmText = () => (doubt() ? "por confirmar" : "sem avisos");

// ---------------------------------------------------------------------- maps

// Leaflet keeps the labels met while dragging and opens them all when the drag ends, with the
// pointer already elsewhere, so they never close. No label is opened during a drag.
const openLabel = L.Layer.prototype._openTooltip;
L.Layer.include({ _openTooltip(e) { if (!this._map?.dragging?.moving()) openLabel.call(this, e); } });

const slots = []; // [main, inset, inset]: {map, image, areas, region}

function createMaps() {
  const boxes = [$("map"), ...document.querySelectorAll(".insetmap")];
  const outside = state.areas.features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map((p) => p[0].map(([x, y]) => [y, x])));
  boxes.forEach((el, i) => {
    const main = i === 0;
    const map = L.map(el, {
      attributionControl: false, zoomControl: false, zoomSnap: 0, zoomDelta: 0.75, scrollWheelZoom: false,
      dragging: main && !L.Browser.mobile, doubleClickZoom: main, touchZoom: main, boxZoom: false, keyboard: main,
      maxBoundsViscosity: 1,
    });
    // A shape with a label gets the keyboard focus in Chromium: more than 200 stops without a name.
    // The lists of areas and stations have the same information.
    map.on("layeradd", ({ layer }) => { if (layer instanceof L.Path) layer.getElement()?.setAttribute("tabindex", "-1"); });
    if (main) L.control.zoom({ position: "bottomleft", zoomInTitle: "Aproximar", zoomOutTitle: "Afastar" }).addTo(map);
    ["sat", "field", "isobars"].forEach((name, k) => { map.createPane(name).style.zIndex = 210 + k; });
    map.createPane("fire").style.zIndex = 210; // created after the satellite, so it is above it
    map.createPane("floods").style.zIndex = 213;
    map.createPane("fronts").style.zIndex = 214;
    map.createPane("lines").style.zIndex = 211;
    map.createPane("plates").style.zIndex = 214;
    map.createPane("shade").style.zIndex = 210; // over the satellite only
    map.createPane("casing").style.zIndex = 390; // dark edge under the limits, above every layer
    map.createPane("names").style.zIndex = 610;
    // White lines on white clouds cannot be seen: each one goes over a wider dark line, the sea and
    // the neighbours are darkened, and the coast and the border are heavier than the districts
    const k = unit(), outer = m.outerLines(state.areas.features).map((l) => l.map(([x, y]) => [y, x])), edge = { pane: "casing", interactive: false };
    L.layerGroup([
      L.polygon([[[-85, -400], [-85, 400], [85, 400], [85, -400]], ...outside], { ...edge, pane: "shade", stroke: false, fillColor: "#060B0E", fillOpacity: 0.28 }),
      L.geoJSON(state.areas, { ...edge, style: { fill: false, color: "#0B1216", weight: (main ? 3.2 : 2.2) * k, opacity: 0.7 } }),
      L.polyline(outer, { ...edge, color: "#060B0E", weight: (!main ? 4.5 : small() ? 5.5 : 8) * k, opacity: 0.85 }),
      L.polyline(outer, { ...edge, color: "#fff", weight: (!main ? 1.8 : small() ? 2.2 : 3.4) * k }),
    ]).addTo(map);
    const areas = L.geoJSON(state.areas, {
      onEachFeature: (f, layer) => layer.on("click", (e) => pickArea(i, f.properties.code, e)),
    });
    slots.push({ map, areas, dots: L.layerGroup().addTo(map), image: null, layers: {}, region: null, el });
    new ResizeObserver(() => { if (!el.clientWidth) return; const closer = !i && map.getZoom() > map.getMinZoom() + 0.05; map.invalidateSize({ animate: false }); if (!closer) fit(slots[i]); }).observe(el);
  });
  particles = createParticles(slots[0].map);
  slots[0].map.on("moveend", () => { clearTimeout(floodTimer); floodTimer = setTimeout(drawFloods, 250); });
  slots[0].map.on("mousemove click", (e) => { if (state.extra === "terreno" || state.extra === "radao") { state.groundAt = [e.latlng.lng, e.latlng.lat]; hm.here(state.groundAt); } if (state.extra === "incendio") { state.fireAt = [e.latlng.lng, e.latlng.lat]; drawFireHere(); } });
  // At the widest zoom of a region, "−" goes on to the country and then to the Atlantic.
  slots[0].map.on("zoomend zoomlevelschange", () => {
    const out = $("map").querySelector(".leaflet-control-zoom-out");
    if (slots[0].region === "p" && state.points) drawDots();
    if (state.extra === "albufeiras") hm.draw();
    if (slots[0].region === "n") return;
    out.classList.remove("leaflet-disabled");
    out.setAttribute("aria-disabled", "false");
  });
  $("map").addEventListener("click", (e) => {
    const { map, region } = slots[0];
    if (e.target.closest(".leaflet-control-zoom-out") && region !== "n" && map.getZoom() <= map.getMinZoom() + 0.01) {
      e.preventDefault();
      showRegion(region === "p" ? "n" : "p");
    }
  }, true);
  assignRegions();
}

/** The main map around the chosen district or island. For the rest, the whole region. */
function fitPlace() {
  const slot = slots[0], group = state.place.group;
  fit(slot);
  if (!slot || !group || !slot.el.clientWidth) return;
  const areas = myAreas(), towns = state.towns.filter((t) => t.group === group), box = L.latLngBounds(towns.map((t) => t.at)).pad(0.15);
  // An area of the islands can have several of them, so there only the municipalities count
  if (state.place.region === "c") for (const layer of slot.areas.getLayers()) if (areas.includes(layer.feature.properties.code)) box.extend(layer.getBounds());
  const side = small() ? 16 : 60 * unit(), left = small() || slot.el.clientWidth < 1000 * unit() ? side : 290 * unit(); // the boxes of the islands
  // Closer than this the satellite image is a blur, and the districts around are lost
  slot.map.fitBounds(box, { animate: false, maxZoom: slot.map.getMinZoom() + 1.5, paddingTopLeft: [left, side], paddingBottomRight: [small() ? 16 : slot.el.clientWidth > 780 * unit() ? 296 * unit() : side, side] });
}

/** The station closest to a touch, up to 22 px away: the symbols are smaller than a finger. */
function nearMark(point) {
  const [{ map, region }] = slots, inside = L.latLngBounds(sat.bounds(region));
  let best = null, dist = 22;
  for (const p of state.points ?? []) {
    const d = inside.contains([p.lat, p.lon]) ? map.latLngToContainerPoint([p.lat, p.lon]).distanceTo(point) : Infinity;
    if (d < dist) [best, dist] = [p, d];
  }
  return best;
}
/** On a phone the insets are too small to pick an area: a touch enlarges them. */
function pickArea(slot, code, e) {
  const near = !slot && e?.originalEvent?.pointerType === "touch" && nearMark(e.containerPoint);
  if (near) openStation(near.id);
  else if (slot && small()) showRegion(slots[slot].region);
  else { select({ area: code }); if (state.selected) openTab("avisos"); }
}

/** The chosen region takes the main map and the other two stay in the insets. The
 *  view of the whole country has everything, so it hides the insets. */
function assignRegions() {
  $("mapbox").classList.toggle("whole", wide(state.main));
  const others = ["a", "m", "c"].filter((r) => r !== state.main).slice(0, 2);
  [state.main, ...others].forEach((region, i) => {
    const s = slots[i];
    s.region = region;
    s.image?.remove();
    s.image = null;
    for (const k of Object.keys(s.layers)) dropLayer(s, k);
    s.map.setMaxBounds(null);
    fit(s);
    s.areas.addTo(s.map);
    drawLines(s);
  });
}

/** Coasts and borders of the neighbours, so that Portugal is not alone on dark images. */
const COUNTRIES = [["Espanha", 40.3, -4.2], ["Marrocos", 32.2, -6.3], ["França", 46.6, 2.3], ["Irlanda", 53.2, -8], ["Reino Unido", 52.6, -1.6], ["Argélia", 32.5, 2.5], ["Islândia", 64.9, -18.6], ["Itália", 42.9, 12.4], ["Alemanha", 51, 10.2]];
/** Names beside the islands: the two groups in the wide views, each island in the view of its region. */
const ARCHIPELAGOS = [["Açores", 40.15, -28.2], ["Madeira", 33.42, -17.5]];
const ISLANDS = { a: [["Corvo", 39.79, -31.1], ["Flores", 39.3, -31.2], ["Graciosa", 39.17, -28.02], ["Terceira", 38.72, -26.5], ["São Jorge", 38.82, -27.95], ["Pico", 38.33, -28.3], ["Faial", 38.7, -28.82], ["São Miguel", 37.98, -25.5], ["Santa Maria", 36.74, -25.45]],
  m: [["Madeira", 32.93, -17], ["Porto Santo", 33.17, -16.33], ["Desertas", 32.5, -16.35]] };
function drawLines(slot) {
  if (!state.lines) return;
  slot.lines?.remove();
  const main = slot === slots[0], style = { pane: "lines", interactive: false, color: "#DCE8EC" };
  slot.lines = L.layerGroup([
    ...[state.lines.coast, state.lines.borders].map((l) => L.polyline(l, { ...style, color: "#0B1216", weight: (main ? (small() ? 3.6 : 5) : 2.6) * unit(), opacity: 0.7 })),
    L.polyline(state.lines.coast, { ...style, weight: (main ? (small() ? 1.4 : 2) : 1) * unit(), opacity: 1 }),
    L.polyline(state.lines.borders, { ...style, weight: (main ? (small() ? 1.5 : 2.1) : 1) * unit(), opacity: 1, dashArray: "8 4 2 4" }),
    ...(main ? (wide(slot.region) ? ARCHIPELAGOS : ISLANDS[slot.region] ?? []).map(([name, lat, lon]) => L.marker([lat, lon], { pane: "names", interactive: false, keyboard: false, icon: L.divIcon({ className: "country island", iconSize: [0, 0], html: `<span>${name}</span>` }) })) : []),
    ...(main ? COUNTRIES.map(([name, lat, lon]) => L.marker([lat, lon], { pane: "lines", interactive: false, keyboard: false, icon: L.divIcon({ className: "country", iconSize: [0, 0], html: `<span>${name}</span>` }) })) : []),
  ]).addTo(slot.map);
}

function fit(slot) {
  if (!slot.region || !slot.el.clientWidth || !slot.el.clientHeight) return;
  slot.map._sizeChanged = true; // a map that was hidden still has the size 0, and its position would not be a number
  const inset = slot !== slots[0];
  const k = unit();
  // The land stays between the boxes on the left and the legends on the right, when there is room.
  const left = wide(slot.region) ? (small() ? 10 : 20 * k) : small() ? 148 * k : document.querySelector(".inset").offsetWidth + 28 * k;
  const right = small() ? 8 : slot.region === "n" ? 10 : slot.el.clientWidth > 780 * k ? 296 * k : slot.region === "p" ? 40 * k : slot.el.clientWidth * 0.2;
  slot.map.setMinZoom(0);
  slot.map.fitBounds(FIT[slot.region], {
    animate: false,
    paddingTopLeft: inset ? [4, (small() ? 30 : 38) * k] : [left, small() ? 10 : 84 * k],
    paddingBottomRight: inset ? [4, 4] : [right, small() ? 10 : 60 * k],
  });
  if (!inset) {
    // On wide windows the image would end before the edge of the map: zoom in until it fills it.
    const fill = slot.map.getBoundsZoom(sat.bounds(slot.region), true);
    if (slot.map.getZoom() < fill) slot.map.setView(slot.map.getCenter(), fill, { animate: false });
    slot.map.setMinZoom(slot.map.getZoom());
    slot.map.setMaxZoom(slot.map.getZoom() + (wide(slot.region) ? 6 : 4));
    slot.map.setMaxBounds(sat.bounds(slot.region));
  }
}

function drawImages() {
  if (state.latest === null) return;
  const t = sat.frameAt(state.product, Math.min(cursor(), now()), state.latest);
  for (const s of slots) {
    if (!s.el.clientWidth) continue; // hidden inset
    const url = sat.frameUrl(state.product, s.region, t);
    if (!s.image) {
      Object.assign(s, { url, tries: 0, failed: false });
      s.image = L.imageOverlay(url, sat.bounds(s.region), { className: "sat", alt: "", pane: "sat" }).addTo(s.map);
      s.image.on("load", () => { s.tries = 0; s.failed = false; showImageState(); });
      s.image.on("error", () => { // EUMETSAT fails now and then: try again after 2, 6 and 15 s
        const failed = s.image, wanted = s.url, wait = [2e3, 6e3, 15e3][s.tries++];
        if (wait) setTimeout(() => { if (s.image === failed && s.url === wanted) failed.setUrl(`${wanted}&retry=${s.tries}`); }, wait);
        else { s.failed = true; showImageState(); }
      });
    } else if (s.url !== url || s.failed) { // a failed image is asked for again at every refresh
      Object.assign(s, { url, tries: 0, failed: false });
      s.image.setUrl(url);
    }
  }
}

function showImageState() {
  const failed = slots.some((s) => s.failed && s.el.clientWidth);
  if (failed !== state.imageError) { state.imageError = failed; drawImageTime(); }
}

function selectedAreas() {
  const s = state.selected;
  if (!s) return [];
  if (s.area) return [s.area];
  if (s.areas) return s.areas;
  const find = (list) => pn.phenomena(list, cursor()).flatMap((p) => p.rows).find((r) => r.id === s.group);
  const all = shown() ?? [];
  return (find(inPlace(all)) ?? find(all))?.areas ?? []; // the same row can go on outside the place
}
/** Warning areas of the chosen place, or null for the whole country. */
const myAreas = () => pl.areasOf(state.place, state.towns);
const inPlace = (warnings) => { const mine = myAreas(); return mine ? warnings.filter((w) => mine.includes(w.area)) : warnings; };
/** Areas of a district, island or municipality, which are the ones to point out. */
const starred = () => (state.place.group ? myAreas() : []);

function drawAreas() {
  const t = cursor(), warnings = shown();
  const lists = m.byArea(warnings ?? []);
  const chosen = selectedAreas();
  const calm = state.warned && warnings && !warnings.length && !doubt(), none = calmText();
  $("showwarnings").setAttribute("aria-pressed", String(state.warned));
  for (const slot of slots) {
    const inset = slot !== slots[0];
    slot.areas.eachLayer((layer) => {
      const { code } = layer.feature.properties;
      const s = m.summary(lists.get(code) ?? [], t);
      const sel = chosen.includes(code);
      // Only what is in force at the chosen time has a colour. Later warnings are in the
      // tooltip, on the timeline and behind the button of drawMapNow.
      const active = s.state === "on", on = active && state.warned, none = !on;
      // Islands are a few pixels wide in the wide views and insets: a thick outline in the
      // colour of the level keeps their warning visible around the stations.
      const tiny = on && m.regionOf(code) !== "c" && (inset || wide(slot.region));
      layer.setStyle({
        color: sel && !tiny ? "#fff" : none ? (calm ? COLOR.green : "#fff") : COLOR[s.level],
        weight: none ? (sel ? 3 : inset ? 0.7 : 1.1) : tiny ? 7 * unit() : sel || s.level === "red" ? 3 : 2,
        opacity: 1,
        fillColor: on ? COLOR[s.level] : "#fff",
        fillOpacity: (state.extra === "radao" && m.regionOf(code) !== "a" || ["incendio", "terreno"].includes(state.extra) && m.regionOf(code) === "c") ? 0 : on ? { yellow: 0.28, orange: 0.42, red: 0.62 }[s.level] : sel ? 0.14 : 0,
      });
      if (!none) layer.bringToFront();
      // Names stay visible for the selection and appear on hover for the rest.
      const fixed = sel && !inset && [m.regionOf(code), "p"].includes(slot.region) && chosen.length <= 6;
      const text = fixed ? m.areaName(code).replace(/^(Açores|Madeira), /, "")
        : `${m.areaName(code)}: ${!warnings ? "sem dados" : active ? m.LEVEL_NAME[s.level] : s.state === "future" ? `sem aviso a esta hora, próximo ${m.LEVEL_NAME[s.level]} ${m.plainClock(m.nextStart(lists.get(code), t), now())}` : none}`;
      if (layer.tipKey !== text + fixed) {
        layer.tipKey = text + fixed;
        layer.unbindTooltip().bindTooltip(text, { permanent: fixed, sticky: !fixed, direction: fixed ? "center" : "auto", className: "name" });
      }
    });
    slot.areas.eachLayer((l) => chosen.includes(l.feature.properties.code) && l.bringToFront());
    slot.el.classList.toggle("future", t > now() + 60e3);
  }
  for (const slot of slots) slot.dots.eachLayer((d) => d.bringToFront());

  const region = (r) => {
    if (!warnings) return { level: "", state: "", text: "sem dados" };
    const s = m.summary(warnings.filter((w) => wide(r) || m.regionOf(w.area) === r), t);
    return { ...s, level: s.state === "future" ? "later" : s.state === "none" && doubt() ? "" : s.level, text: s.state === "on" ? m.LEVEL_NAME[s.level] : s.state === "future" ? "mais tarde" : calmText() };
  };
  document.querySelectorAll(".inset>button").forEach((b, i) => {
    const r = slots[i + 1].region, s = region(r);
    b.innerHTML = `<span class="dot ${s.level} ${s.state}"></span><strong>${REGION[r]}</strong><span>${s.text}</span><em>Ampliar</em>`;
    b.setAttribute("aria-label", `Ampliar ${REGION[r]}, ${s.text}`);
    b.dataset.region = r;
  });
  drawMapNow(warnings);
  $("region").innerHTML = Object.entries(REGION).map(([r, name]) => {
    if (r === "n") return `<button type="button" data-region="n" aria-pressed="${r === state.main}">${name}</button>`;
    const s = region(r);
    return `<button type="button" data-region="${r}" aria-pressed="${r === state.main}" aria-label="${name}, ${s.text}"><span class="dot ${s.level} ${s.state}"></span>${name}</button>`;
  }).join("") + `<button type="button" class="enlarge" data-view="${wide(state.main) ? "c" : "p"}" title="${wide(state.main) ? "Ampliar continente" : "Ver tudo"}"><span class="vh">${wide(state.main) ? "Ampliar continente" : "Ver tudo"}</span></button>`;
}

/** What the colours on the map mean at the chosen time, with a step to the next warning. */
function drawMapNow(warnings) {
  const t = cursor(), el = $("mapnow"), live = state.t === null;
  const on = [...m.byArea(warnings ?? []).values()].map((list) => m.summary(list, t)).filter((s) => s.state === "on");
  const active = on.length, count = (level) => on.filter((s) => s.level === level).length;
  const key = !state.warned ? '<span class="off">Avisos IPMA ocultos no mapa</span>' : ["red", "orange", "yellow"].filter(count).map((l) => `<span class="key"><i class="dot ${l}"></i>Aviso ${m.LEVEL_NAME[l]}: ${count(l)} ${count(l) === 1 ? "área" : "áreas"}</span>`).join("");
  const next = warnings && m.nextStart(inPlace(warnings), t), where = myAreas() ? "aqui" : "no país";
  const html = `${live ? "" : '<button type="button" data-goto="now">Voltar a agora</button>'}${key}`
    + (!state.warned ? '<button type="button" data-warned>Mostrar avisos</button>' : next ? `<button type="button" data-goto="${next}">${active || !live ? "Aviso seguinte" : "Próximo aviso"} ${where}: ${m.dayClock(next)}</button>` : "");
  el.hidden = !key && !next && !(small() && !live); // the headline already says that there is none
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
}

/** Show a region, or the whole country ("p"), on the main map. */
function showRegion(r) {
  if (r === state.main) return;
  stop();
  // The Atlantic view is there to follow the depressions, so it opens with isobars.
  if (r === "n" && !state.isobars) state.isobars = state.autoIsobars = true;
  else if (r !== "n" && state.autoIsobars) state.isobars = state.autoIsobars = false;
  if (r === "n" && !state.fronts) state.fronts = state.autoFronts = true;
  else if (r !== "n" && state.autoFronts) state.fronts = state.autoFronts = false;
  state.main = r;
  state.t = state.t !== null && state.t < now() ? null : state.t;
  assignRegions(); drawImages(); loadDots(); drawExtremes(); render(); loadForecast(); loadFronts(); drawRadar(); drawExtra();
}

function drawImageTime() {
  setNote("snow", state.product === "snow" && !state.imageError ? "A vermelho: neve no solo" : "");
  const el = $("imagetime");
  if (state.latest === null || state.imageError) {
    el.textContent = state.imageError ? "Imagem de satélite indisponível. Nova tentativa em breve" : "A carregar a imagem…";
    return;
  }
  const t = sat.frameAt(state.product, Math.min(cursor(), now()), state.latest);
  if (sat.PRODUCTS[state.product].daily) { el.textContent = `Imagem do dia ${m.local(t).day}, passagens da manhã`; return; }
  const age = Math.round((now() - t) / 60e3);
  const ago = age < 60 ? `${age} min` : `${Math.floor(age / 60)} h ${String(age % 60).padStart(2, "0")}`;
  if (sat.PRODUCTS[state.product].sunlit && age > 120) { el.textContent = `Última com sol: ${m.plainClock(t, now())}`; return; }
  el.textContent = cursor() > now() + 60e3 ? `Última imagem: ${m.clock(t)}, há ${ago}` : `Imagem ${m.clock(t)}, há ${ago}`;
}

const RADAR_INFO = `<p><strong>Radar</strong></p><p>Intensidade da chuva neste momento, em mm por hora. Em Portugal, imagens do IPMA a cada 5 min, com 5 a 10 min de atraso: radares de Arouca, Coruche e Loulé no continente, e de Porto Santo, Flores, Terceira e São Miguel nas ilhas. Fora do alcance destes radares, mosaico dos radares europeus, a cada 15 min e com cerca de 13 min de atraso. Se faltar a imagem do IPMA do continente, o mosaico europeu ocupa o lugar dela.</p>
    <p class="muted">Longe dos radares e atrás das serras, a chuva fraca pode não ser detetada. Também podem surgir ecos falsos. As imagens do IPMA não indicam se falta algum radar.</p>
    <p class="muted">O mosaico europeu e as imagens das ilhas são produtos diferentes: os valores podem não ser comparáveis. As cores do IPMA foram convertidas para a escala desta página, e o limite dos 5 mm/h é interpolado entre os 4 e os 6 da escala original.</p>`;
function drawInfo() {
  const p = sat.PRODUCTS[state.product];
  $("info").innerHTML = `<p><strong>${p.name}</strong></p><p>${p.read}</p>
    <p class="muted">${p.source}. ${p.daily ? "Uma imagem por dia, obtida com luz solar." : `Uma imagem a cada ${p.step} min, publicada com cerca de meia hora de atraso.`}</p>
    ${p.daily ? "" : `<p class="muted">Portugal fica longe do centro da imagem: a resolução real é pior do que a nominal, sobretudo nos Açores, e as nuvens altas surgem deslocadas da posição real.</p>`}${state.radar ? RADAR_INFO : ""}${forecastInfo()}${EXTRA_INFO[state.extra] ?? hm.INFO[state.extra] ?? ""}${DOTS_INFO[dotsField()] ?? ""}${state.estimate && state.net === "I" && $("dots").value in em.METHOD ? ESTIMATE_INFO : ""}`;
}

// ------------------------------------------------------------------- warnings

function drawHeadline() {
  $("year").textContent = new Date().getFullYear();
  const t = cursor(), warnings = shown();
  if (!warnings) {
    $("next").hidden = true;
    $("title").textContent = state.warningsError ? "Não foi possível ler os avisos" : "A ler os avisos…";
    $("when").innerHTML = state.warningsError ? 'Consulte os <a href="https://www.ipma.pt/pt/otempo/prev-sam/">avisos oficiais do IPMA</a>.' : "";
  } else {
    const record = archived();
    const note = !isPast() ? "" : record ? `Avisos registados às ${m.clock(record.checked)}`
      : "Sem registo do arquivo para esta hora: os avisos são os atuais";
    const mine = myAreas(), live = state.t === null, here = inPlace(warnings), one = mine && state.place.group, says = one ? m.areaAnswer(warnings, mine, t, live) : m.headline(here, t, live);
    const first = [mine && pl.nameOf(state.place, state.towns), !live && (mine ? m.plainClock(t, now()) : m.typeName(m.plainClock(t, now())))].filter(Boolean).join(", ");
    const title = doubt() ? says.title.replace(/^Sem avisos( em vigor)?( nem previstos)?/, "Avisos por confirmar") : says.title;
    $("title").textContent = first ? `${first}: ${title[0].toLowerCase()}${title.slice(1)}` : title;
    $("next").innerHTML = says.next.map((r) => { const [level, when] = m.riseText(r, now()).split(": "); return `<li><span class="chip ${r.level}">${level}<span class="vh">:</span></span> ${when}</li>`; }).join("");
    $("next").hidden = !says.next.length;
    // What it is and where. For one place, when it ends instead of the number of areas.
    const kinds = (state) => { const list = here.filter((w) => m.stateAt(w, t) === state).sort((a, b) => a.start - b.start); return { list, names: [...new Set(list.map((w) => m.typeName(w.type)))] }; };
    const part = ({ list, names }, word, start = "") => {
      if (!list.length) return "";
      const what = m.listed(names.map((n, i) => (i || word ? n[0].toLowerCase() + n.slice(1) : n)));
      return `${word}${what}${one ? `, até ${m.plainClock(Math.max(...list.map((w) => w.end)), now())}` : `, em ${m.plural(new Set(list.map((w) => w.area)).size)}`}${start}`;
    };
    const on = kinds("on"), to = kinds("future"), both = on.list.length && to.list.length, same = both && String([...on.names].sort()) === String([...to.names].sort());
    const more = new Set(to.list.map((w) => w.area).filter((x) => !on.list.some((w) => w.area === x))).size;
    // Without a rise in level there is no line with the time, so it is said here
    const start = to.list.length && !says.next.length ? `, com início ${m.plainClock(to.list[0].start, now())}` : "";
    $("when").textContent = [...(same ? [one ? part({ list: [...on.list, ...to.list], names: on.names }, "") : `${m.listed(on.names.map((n, i) => (i ? n[0].toLowerCase() + n.slice(1) : n)))}${more ? `. Mais ${m.plural(more)} com aviso previsto` : ""}`] : [part(on, both ? "Em vigor: " : ""), part(to, both ? "Previstos: " : "", start)]),
      mine?.some((a) => m.regionOf(a) === "a") && here.some((w) => w.end > t) && "Horas de Portugal continental. Açores: menos 1 h", note].filter(Boolean).join(". ") + (on.list.length || to.list.length || note ? "." : "");
  }
  const worst = warnings && m.summary(inPlace(warnings), t);
  $("status").className = !warnings ? "" : worst.state === "on" ? worst.level : worst.state === "future" ? `${worst.level} future` : doubt() ? "" : "green";
  $("read").textContent = state.readAt ? state.warningsFile?.dated ? `Avisos do IPMA ${m.local(state.warningsFile.at).date === m.local(now()).date ? `das ${m.clock(state.warningsFile.at)}` : `de ${m.fullClock(state.warningsFile.at)}`}` : `Avisos lidos às ${m.clock(state.readAt)}` : "";
  $("read").title = state.readAt ? `Lidos às ${m.clock(state.readAt)}` : "";
  const problems = [];
  if (state.warningsError && state.warnings) problems.push(`Não foi possível atualizar os avisos. Os mostrados foram lidos às ${m.clock(state.readAt)} e podem estar desatualizados.`);
  if (doubt() && !(state.warningsError && !state.warningsFile.missing.length)) problems.push(`${doubt()} Consulte os avisos oficiais do IPMA.`);
  if (state.stationsError || state.observationsError) problems.push(state.observations && state.stations.size ? "Não foi possível atualizar as observações das estações." : "As observações das estações não estão disponíveis.");
  else if (state.stations.size && now() - Math.max(...[...state.stations.values()].map((s) => s.t)) > 4 * m.HOUR) problems.push("As observações das estações têm mais de 4 h.");
  if ($("problem").textContent !== problems.join(" ")) $("problem").textContent = problems.join(" ");
  $("problem").hidden = !problems.length;
}

/** Warnings that have started and that stations can say something about. */
const measuredTo = () => (isPast() ? state.t : now());
const canCompare = (w) => measured.comparable(w.type) && w.start <= measuredTo();
const compare = (g) => g.areas.map((area) =>
  measured.measure(g, area, state.areaStations.get(area) ?? [], state.observations, measuredTo()));

/** One line for the table: the most extreme value over all areas of the warning. */
function measuredShort(g) {
  if (!canCompare(g) || !state.observations) return "";
  const all = compare(g).map((list) => list[0]).filter((x) => x.best);
  if (!all.length) return "";
  const top = all.reduce((a, b) => ((a.cold ? b.best.value < a.best.value : b.best.value > a.best.value) ? b : a));
  return `<small>Medido: ${fmt(top.best.value)} ${top.unit} ${top.label}</small>`;
}

function measuredDetail(g) {
  const title = "<strong>Medido nas estações</strong>";
  if (!measured.comparable(g.type)) return `<p class="muted">${title}<br>As estações não medem este fenómeno.</p>`;
  if (!canCompare(g)) return `<p class="muted">${title}<br>Disponível quando o aviso começar.</p>`;
  if (!state.observations) return `<p class="muted">${title}<br>${state.observationsError ? "Não foi possível ler as observações." : "A ler as observações…"}</p>`;
  const gusts = g.type.toLowerCase() === "vento" && g.areas.some((a) => m.regionOf(a) !== "a");
  const rows = compare(g).map((list) => {
    const parts = list.map((x) => {
      if (!x.best) return `${x.label}: sem dados suficientes`;
      const verdict = !x.limits ? "" : x.level ? `, <span class="mark ${x.level}">critério ${m.LEVEL_NAME[x.level]}</span>`
        : `, ${x.cold ? "acima" : "abaixo"} do critério amarelo (${fmt(x.limits[0])} ${x.unit})`;
      return `<strong>${fmt(x.best.value)} ${x.unit}</strong> ${x.label}${verdict}<br><span class="muted">${esc(x.best.station)}, ${m.dayClock(x.best.t)}; ${x.count} ${x.count === 1 ? "estação" : "estações"}</span>`;
    });
    return `<dt>${esc(m.areaName(list[0].area))}</dt>${parts.map((p) => `<dd>${p}</dd>`).join("")}`;
  }).join("");
  const from = now() - g.start > 24 * m.HOUR ? "nas últimas 24 h" : `desde ${m.dayClock(g.start)}`;
  const temp = /^tempo /i.test(g.type);
  return `<p>${title}, ${from}</p><dl class="measured">${rows}</dl>
    <p class="muted">${gusts ? "O critério de vento do IPMA baseia-se em rajadas, mas das estações só é publicada a média horária. " : ""}${temp ? "Os valores são médias horárias: os extremos reais são mais acentuados. O critério exige 48 h de duração. " : ""}As estações podem não registar os valores mais graves da área. <a href="${measured.CRITERIA_URL}">Critérios do IPMA</a></p>`;
}

const AZORES_TIME = '<p class="muted">Horas de Portugal continental. Açores: menos 1 h.</p>';
function fillPlace() {
  const o = pl.options(state.place, state.towns);
  $("region3").innerHTML = o.region; $("group").innerHTML = o.group; $("town").innerHTML = o.town;
  $("grouplabel").textContent = o.label;
  $("group").disabled = !state.place.region || !state.towns.length;
  $("town").disabled = !state.place.group;
}
/** The chosen municipality on the main map: a point at its seat, with the name. */
function markPlace() {
  state.townMark?.remove();
  const town = townNow();
  state.townMark = town && slots[0] ? L.marker(town.at, { pane: "tooltipPane", interactive: false, keyboard: false, icon: L.divIcon({ className: "townmark", iconSize: [0, 0], html: `<i></i><span>${esc(town.name)}</span>` }) }).addTo(slots[0].map) : null;
}
/** Choose a place. A link shows one without changing the one that is saved. */
function setPlace(next, { save = true, move = true } = {}) {
  const before = state.place;
  state.place = pl.clean(next, state.towns);
  state.town = state.place.town;
  fillPlace();
  // A link gives the first view only: with another choice, the address must not bring it back
  if (save && location.hash) history.replaceState(null, "", location.pathname + location.search);
  if (save) try { localStorage.setItem("place", JSON.stringify(state.place)); } catch { /* private browsing: kept for this visit only */ }
  state.townData = null;
  if (move) {
    state.selected = state.place.group ? { areas: myAreas() } : null;
    const region = state.place.group ? state.place.region : state.place.region !== before.region && !wide(state.main) ? state.place.region || "p" : state.main;
    if (region !== state.main) showRegion(region); else render();
    if (state.place.group !== before.group) fitPlace();
    $("said").textContent = [$("title"), ...$("next").children].map((e) => e.textContent).join(". "); // for screen readers, only when the person chooses
  }
  state.listAll = false;
  markPlace(); loadTown(); drawExtremes(); drawCivil(); drawSummary(); drawList();
}

const ICON = { "agitação marítima": "sea", "precipitação": "rain", "vento": "wind", "trovoada": "storm", "neve": "snow", "nevoeiro": "fog", "tempo quente": "hot", "tempo frio": "cold" };

function drawWarnings() {
  const chosen = state.selected, warnings = shown(), t = cursor(), area = chosen?.area;
  const has = area && (warnings ?? []).some((w) => w.area === area);
  $("selection").hidden = !area || !warnings;
  $("selection").innerHTML = area ? `<span><strong>${esc(m.areaName(area))}</strong>${has ? "" : doubt() ? ": avisos por confirmar" : ": sem avisos em vigor nem previstos"}</span><button type="button" data-clear>Limpar</button>` : "";
  const mine = warnings && inPlace(warnings), top = mine && m.summary(mine, t), count = mine ? [...m.byArea(mine).values()].filter((l) => m.summary(l, t).state !== "none").length : 0;
  $("b-avisos").className = `badge ${top?.level ?? ""}`;
  $("b-avisos").hidden = !count;
  $("b-avisos").innerHTML = count ? `${count}<span class="vh"> ${count === 1 ? "área com aviso" : "áreas com aviso"}</span>` : "";
  if (!warnings) { $("warnings").innerHTML = `<p>${state.warningsError ? "Não foi possível ler os avisos." : "A ler os avisos…"}</p>`; return; }
  const others = warnings.filter((w) => !mine.includes(w)), span = pn.spanOf(warnings, t);
  const parts = { span, isOpen: (r) => chosen?.group === r.id || (area && r.areas.includes(area)), isChosen: (r) => r.areas.includes(area), glyph: (type) => ICON[type.toLowerCase()] ?? "other", short: rowMeasured, detail: rowDetail };
  const html = (list) => pn.phenomenaHtml(pn.phenomena(list, t), t, parts), place = myAreas() && esc(pl.nameOf(state.place, state.towns));
  const open = state.others || others.some((w) => w.area === area) || pn.phenomena(others, t).some((p) => p.rows.some(parts.isOpen));
  $("warnings").innerHTML = (mine.length ? html(mine) : doubt() ? `<p><strong>Avisos por confirmar.</strong><br>${esc(doubt())}</p>` : `<p class="calm"><strong>${place ? `${place}: sem` : "Sem"} avisos ${archived() ? "nessa hora, em vigor ou previstos" : "nos próximos 3 dias"}.</strong><br>${archived() ? "Segundo o arquivo." : place ? "O IPMA não tem avisos para este local." : "O IPMA não tem avisos amarelos, laranja ou vermelhos em nenhuma das 25 áreas."}</p>`)
    + (others.length ? `<details id="others"${open ? " open" : ""}><summary>Noutros locais: ${m.byArea(others).size} ${m.byArea(others).size === 1 ? "área" : "áreas"} com aviso</summary>${html(others)}</details>` : "");
}
/** A row has one or more levels in time, and each one has its own criterion. */
const stepGroups = (r) => r.steps.map((w) => ({ ...w, areas: r.areas }));
function rowMeasured(r) {
  const g = stepGroups(r).findLast(canCompare);
  return g ? measuredShort(g) : "";
}
function rowDetail(r) {
  const list = stepGroups(r), started = list.filter(canCompare), texts = [...new Set(list.map((g) => g.text).filter(Boolean))];
  return texts.map((text) => `<p>${esc(text)}</p>`).join("") + (started.length > 1 ? started.map((g) => `<p><span class="chip ${g.level}">${m.typeName(m.LEVEL_NAME[g.level])}</span> ${m.period(g.start, g.end)}</p>${measuredDetail(g)}`).join("") : measuredDetail(started[0] ?? list[0]));
}

function drawTimeline() {
  const t0 = now(), t = cursor(), pos = m.toPos(t, t0);
  $("cursor").textContent = `${state.t === null ? "Agora, " : ""}${m.fullClock(t)}`;
  $("now").hidden = state.t === null;
  if (document.activeElement !== $("slider") || state.t === null || state.playing) $("slider").value = pos;
  $("slider").setAttribute("aria-valuetext", $("cursor").textContent);
  const nights = m.midnights(t0);
  $("ticks").innerHTML = `<span class="n first" style="left:0">há 3 h</span><span class="n" style="left:${m.NOW_POS}%">Agora</span>${nights.map((n) => {
    const l = m.local(n), p = m.toPos(n, t0);
    return p < (small() ? 24 : 17.5) || p > (small() ? 90 : 97) ? "" : `<span style="left:${p}%">${m.typeName(l.week)}<span class="d" style="position:static;padding:0"> ${l.day}</span></span>`;
  }).join("")}`;
  const lane = (small() ? 30 : 26) / 16, chosen = selectedAreas(), mine = starred(), width = $("rows").clientWidth - 180 * unit();
  const rowOf = (r, more = "") => {
    const at = m.lanes(r.warnings), count = Math.max(...at) + 1;
    const bars = r.warnings.map((w, i) => {
      const a = m.toPos(w.start, t0), b = m.toPos(w.end, t0);
      return `<i class="${w.level} ${m.stateAt(w, t)}" style="left:${a}%;width:${Math.max(b - a, 0.5)}%;top:${at[i] * lane + 0.1875}rem">${esc(((b - a) / 100) * width < 80 * unit() ? m.typeShort(w.type) : `${m.typeShort(w.type)}, ${m.LEVEL_NAME[w.level]}`)}</i>`;
    }).join("") + Array.from({ length: count }, (_, i) => {
      // On a phone the bars are too short for text: one name for each lane, beside its bars.
      const every = r.warnings.filter((w, j) => at[j] === i), left = every.filter((w) => m.stateAt(w, t) !== "past"), own = left.length ? left : every, a = m.toPos(own[0].start, t0), b = m.toPos(own.at(-1).end, t0);
      const side = b <= 64 ? `left:${b}%;padding-left:5px` : a >= 36 ? `right:${100 - a}%;padding-right:5px` : `left:${a}%;padding-left:5px`;
      return `<b class="${b > 64 && a < 36 ? `inside ${own[0].level} ${m.stateAt(own[0], t)}` : ""}" style="${side};top:${i * lane}rem">${esc(`${m.typeShort(own[0].type)}, ${m.LEVEL_NAME[own.reduce((x, w) => (m.LEVELS[w.level] > m.LEVELS[x] ? w.level : x), "yellow")]}`)}</b>`;
    }).join("");
    const spoken = r.warnings.map((w) => `${m.typeName(w.type)} ${m.LEVEL_NAME[w.level]}, de ${m.dayClock(w.start)} a ${m.dayClock(w.end)}`).join("; ");
    // One row is at least the size of a finger on a phone, with its bars in the middle
    const height = small() ? Math.max(2.75, count * lane) : count * lane, off = (height - count * lane) / 2;
    const names = more && more.list.map((x) => m.areaName(x.area)).join(", "), name = more?.open ? `${more.list.length} áreas` : names || m.areaName(r.area);
    return `<button type="button" class="row${more ? " many" : ""}" ${more ? `data-same="${esc(more.key)}" aria-expanded="${more.open}" title="${esc(names)}"` : `data-area="${esc(r.area)}" aria-pressed="${chosen.includes(r.area)}"`} aria-label="${esc(`${more ? `${names}, ${more.list.length} áreas` : m.areaName(r.area)}: ${spoken}`)}" style="height:${height}rem"><span><span>${mine.includes(r.area) ? "★ " : ""}${esc(name)}</span>${more && !more.open ? `<em aria-hidden="true">+${more.list.length - 1}</em>` : ""}</span><span class="lanes" aria-hidden="true"${off ? ` style="height:${count * lane}rem"` : ""}>${bars}</span></button>`;
  };
  const rows = pn.together(m.areaRows(shown() ?? []).sort((a, b) => mine.includes(b.area) - mine.includes(a.area)), mine).map(({ key, rows: list }) => {
    if (list.length === 1) return rowOf(list[0]);
    // The group of an area opens when the area is chosen, and can be closed after that
    const area = state.selected?.area;
    if (area && state.openedFor !== area && list.some((r) => r.area === area)) { state.openRows.add(key); state.openedFor = area; }
    const open = state.openRows.has(key);
    return rowOf(list[0], { key, list, open }) + (open ? `<div class="same">${list.map((r) => rowOf(r)).join("")}</div>` : "");
  }).join("");
  const guides = nights.map((n) => `<u style="left:${m.toPos(n, t0)}%"></u>`).join("");
  const empty = shown() ? doubt() ? "Avisos por confirmar." : "Nenhuma área com avisos nos próximos 3 dias." : state.warningsError ? "Avisos indisponíveis." : "";
  $("rows").innerHTML = rows ? `<div class="rowsin"><div class="guides"><s></s>${guides}<u class="cur" style="left:${pos}%"></u></div>${rows}</div><p class="muted legend"><span class="keyline">Preenchido: em vigor no momento escolhido. Só contorno: por começar. </span>Horas de Portugal continental (nos Açores, menos 1 h).</p>` : `<p class="muted legend">${empty}</p>`;
  moreRows();
}
/** The list fades at the bottom while there is more to scroll to. */
const moreRows = () => { const el = $("rows"); el.classList.toggle("more", el.scrollHeight - el.clientHeight - el.scrollTop > 6); };

function select(next) {
  const same = JSON.stringify(next) === JSON.stringify(state.selected);
  state.selected = same ? null : next;
  render();
}

// -------------------------------------------------------------------- changes

async function loadChanges() {
  const el = $("changes");
  try {
    const today = m.local(now()).date;
    const month = (t) => new Date(t).toISOString().slice(0, 7);
    const file = async (ym) => {
      try { return m.parseSnapshots(await (await sat.get(`${ARCHIVE}warnings/${ym.slice(0, 4)}/${ym}.jsonl`)).text()); }
      catch (e) { if (e.status === 404) return []; throw e; }
    };
    const thisMonth = month(now());
    let snaps = await file(thisMonth);
    // The first change of a month has to be compared with the previous month.
    if (!snaps.length || m.local(snaps[0].t).date === today || snaps[0].t > now() - 4 * m.HOUR) {
      snaps = [...await file(month(Date.parse(`${thisMonth}-01T00:00Z`) - m.HOUR)), ...snaps];
    }
    const from = snaps.find((s) => m.local(s.t).date === today)?.t ?? Infinity;
    const list = m.changes(snaps, from);
    const months = [...new Set([month(now() - 4 * m.HOUR), thisMonth])];
    const logs = await Promise.all(months.map((ym) => sat.get(`${ARCHIVE}runs/${ym}.csv`).then((r) => r.text()).catch(() => "")));
    state.runs = logs.flatMap(m.okRuns);
    state.snapshots = snaps;
    if (isPast()) render();
    const run = state.runs.at(-1);
    el.innerHTML = (list.length
      ? list.map((c) => `<div class="change"><span class="muted">${m.clock(c.t)}</span><span>${esc(m.typeName(c.type))}, ${esc(c.areas.length > 6 && c.areas.length < 18 ? `${c.areas.length} áreas` : m.areaList(c.areas))}: ${esc(c.what)}</span></div>`).join("")
      : !run ? "<p>Não foi possível confirmar no arquivo se houve alterações hoje.</p>" : m.local(run).date !== today ? "<p>O arquivo ainda não verificou os avisos hoje.</p>" : `<p>Sem alterações registadas hoje até às ${m.clock(run)}.</p>`)
      + (snaps.length && snaps[0].t === from ? `<p class="muted">O arquivo começou hoje, às ${m.clock(from)}. Alterações anteriores não foram registadas.</p>` : "")
      + `<p class="muted">${run && now() - run > 3 * m.HOUR ? "O arquivo está atrasado. " : ""}${run ? `Arquivo verificado ${m.local(run).date === today ? "às " + m.clock(run) : m.fullClock(run)}. ` : ""}Hora de deteção pelo arquivo. A alteração pode ter ocorrido horas antes.</p>`;
  } catch {
    el.innerHTML = '<p class="muted">Não foi possível ler o arquivo de avisos.</p>';
  }
}

// ------------------------------------------------------------------- stations

const dotRadius = (slot, inset) => (slot.region === "n" ? 1.5 : slot.region === "p" ? Math.min(4.5, Math.max(2.5, slot.el.clientWidth / 350)) / unit() : inset ? 3.5 : small() ? 6 / unit() : 5) * unit();
/** Point without a value: half the size and hollow, so that it is not taken for calm or dry weather. */
/** Stations report with different delays: the hour that most of them show. */
function commonHour(hours) {
  const count = new Map();
  for (const h of hours) count.set(h, (count.get(h) ?? 0) + 1);
  return [...count].sort((x, y) => y[1] - x[1])[0]?.[0];
}

const dotsField = () => nt.fieldOf($("dots").value, state.net);

/** A symbol on the map, in the shape of its network. */
const Mark = L.CircleMarker.extend({ _updatePath() {
  const { x, y } = this._point;
  this._renderer._setPath(this, this._empty() ? "M0 0" : nt.shape(this.options.net, x, y, this._radius));
} });
function addMark(group, { net, lat, lon, look, color, text, faded }, radius, { selected = false, interactive = true } = {}) {
  const s = nt.styleOf(look, color, radius, selected), opacity = faded && !selected ? 0.5 : 1, options = { net, radius: s.radius, bubblingMouseEvents: false, opacity };
  new Mark([lat, lon], { ...options, interactive: false, fill: false, color: s.outer, weight: s.outerWidth }).addTo(group);
  return new Mark([lat, lon], { ...options, interactive, color: s.line, weight: s.width, fillColor: s.fill, fillOpacity: 1 }).bindTooltip(text).addTo(group);
}

/** What each network shows for a layer: points, and the lines of the legend. */
const pointsOf = (field) => (field in sn.FIELDS ? snirhPoints : field === "gust" ? gustPoints : field in rs.DAYS ? sumPoints : hourPoints)(field, m.SCALES[field]);
function hourPoints(field, scale) {
  const past = isPast(), future = cursor() > now() + 60e3, total = { rain6: 6, rain24: 24 }[field], hours = [];
  // The 24 h file covers the part of the past that the file of the last 3 h does not.
  const at = (s) => m.recordAt(s, state.t) ?? m.recordAt({ history: state.series.get(s.id) ?? [] }, state.t);
  const points = [...state.stations.values()].map((s) => {
    const r = total ? rainTotal(state.series.get(s.id) ?? [], total, past ? state.t : now()) : past ? at(s) : now() - s.t < 4 * m.HOUR ? s : null;
    const known = (total ? r?.value : r?.[field]) ?? null;
    if (r) hours.push(r.t);
    // Nothing measured yet: a colour would read as a forecast
    return { id: s.id, lat: s.lat, lon: s.lon, value: future ? null : known, look: future || known === null ? "none" : "full", faded: future,
      text: `<strong>${esc(s.name)}, IPMA</strong><br>${known === null ? "sem dados" : `${fmt(known)} ${scale.unit}, ${future ? "última observação, " : ""}${m.dayClock(r.t)}`}` };
  });
  const hour = commonHour(hours);
  return { points, hour: future ? null : hour, recordOf: (s) => (past ? at(s) : s),
    legend: `<small class="keep">${future ? "Ainda não há medições para esta hora" : hour ? `Medido nas estações do IPMA ${m.at(hour, now())}` : "Sem medições nessa hora"}</small>${!future && points.some((p) => p.look === "none") ? key("I", "none", "Sem valor (não é zero)") : ""}` };
}
const key = (net, look, text, color) => `<small class="key">${nt.icon(net, look, color)}<span>${text}</span></small>`;
const waitingText = (what, data) => (data ? "" : `<small>${state.failed.has(what) ? "Dados indisponíveis. Nova tentativa em breve" : "A carregar…"}</small>`);

/** In the view of the whole country the circles would cover the islands: only those with room
 *  around them stay, starting with the chosen station and the highest values. */
function crowded(points, { map, region }) {
  const hidden = new Set(), kept = [], room = 11 * unit();
  if (region !== "p") return hidden;
  const rank = (p) => (p.id === state.station ? Infinity : p.value ?? -Infinity);
  for (const p of points.filter((x) => x.lon < -12).sort((a, b) => (rank(b) > rank(a)) - (rank(b) < rank(a)))) {
    const at = map.latLngToLayerPoint([p.lat, p.lon]);
    if (kept.some((q) => q.distanceTo(at) < room)) hidden.add(p); else kept.push(at);
  }
  return hidden;
}

function drawDots() {
  const variable = $("dots").value, all = state.net === "T", field = dotsField(), scale = m.SCALES[field], focus = document.activeElement;
  const back = !$("scale").contains(focus) ? "" : focus.id ? `#${focus.id}` : focus.dataset.net ? `[data-net="${focus.dataset.net}"]` : "";
  const nets = !scale ? [] : all ? nt.netsOf(variable) : [state.net], found = nets.map((net) => [net, pointsOf(nt.fieldOf(variable, net))]);
  // With all the networks, only IPMA has colours: the others measure other hours or other things.
  const points = found.flatMap(([net, x]) => x.points.map((p) => ({ ...p, net, color: m.colorOf(scale, p.value), look: all && net !== "I" ? (p.look !== "none" ? "other" : net === "S" && state.oldStations ? "none" : "") : p.look }))).filter((p) => p.look || p.id === state.station);
  const picked = scale && state.station && !points.some((p) => p.id === state.station) && allStations().find((s) => s.id === state.station);
  if (picked) points.push({ ...picked, look: "other", text: `<strong>${esc(picked.name)}</strong>` });
  points.sort((a, b) => (a.id === state.station) - (b.id === state.station) || nt.ORDER.indexOf(a.look) - nt.ORDER.indexOf(b.look));
  let thinned = false;
  for (const slot of slots) {
    slot.dots.clearLayers();
    slot.spain?.clearLayers();
    const inset = slot !== slots[0], extent = L.latLngBounds(sat.bounds(slot.region)), radius = dotRadius(slot, inset), hidden = inset ? new Set() : crowded(points, slot);
    if (!inset) thinned = hidden.size > 0;
    for (const p of points) {
      if (!extent.contains([p.lat, p.lon]) || hidden.has(p)) continue;
      addMark(slot.dots, { ...p, look: p.look || "other" }, p.lon < -12 && (inset || ["a", "p"].includes(slot.region)) ? radius * 0.62 : radius, // the circles hid the islands
        { selected: p.id === state.station, interactive: !(inset && small()) }).on("click", () => openStation(p.id));
    }
  }
  state.points = points;
  if (!scale) { drawEstimate("", null, null); setLegend("scale", ""); return; }
  const own = !all && state.net === "I", ipma = found.find(([net]) => net === "I")?.[1];
  if (own) { drawSpain(field, scale); drawSilent(scale); }
  const estimated = drawEstimate(own ? field : "", scale, ipma?.hour, ipma?.recordOf);
  const names = Object.entries(nt.NETS).map(([net, name]) => `<button type="button" data-net="${net}" aria-pressed="${net === state.net}"${nt.has(variable, net) ? "" : " disabled"}>${name}</button>`).join("");
  const body = all ? `<small class="keep"><strong>Só as estações do IPMA têm cor.</strong> Nas outras redes, toque para ver o valor e a data.</small>${found.map(([net, x]) => (net === "I" ? key("I", "full", x.hour ? `IPMA, ${m.at(x.hour, now())}` : "IPMA, sem medições nessa hora", scale.colors[3]).replace("key", "key keep") : x.waiting || key(net, "other", net === "A" ? "Aeródromos, vento e rajada comunicados" : "SNIRH, último dia recebido").replace("key", "key keep"))).join("")}${nets.includes("S") ? oldButton(found.find(([net]) => net === "S")[1].old) : ""}`
    : found[0][1].legend;
  setLegend("scale", `${scale.name}, ${scale.unit}`, `<div class="net" role="group" aria-label="Rede de estações">${names}</div>${state.netNote || !nt.has(variable, "A") ? `<small>${state.netNote || nt.missing(variable)}</small>` : ""}${
    ramp(scale.colors.map((c, i) => [c, i ? fmt(scale.from[i - 1]) : `&lt;${fmt(scale.from[0])}`]))}${body}${thinned ? "<small class=\"keep\">Ilhas: só algumas estações nesta vista</small>" : ""}${estimated}${own ? spainLegend(field) + silentLegend() : ""}`);
  if (back) $("scale").querySelector(back)?.focus();
}
function setNet(net) {
  state.net = net; state.netNote = "";
  loadDots(); drawInfo();
}
/** Another variable: a network that does not measure it gives way to IPMA. */
function setVariable() {
  const variable = $("dots").value, kept = variable === "off" || nt.has(variable, state.net);
  state.netNote = kept ? "" : `Mostra-se o IPMA. ${nt.missing(variable)}`;
  if (!kept) state.net = "I";
  loadDots(); drawInfo();
}

/** Map estimated between the stations for one hour, on the main map. Returns its legend. */
function drawEstimate(field, scale, hour, recordOf) {
  const [main] = slots;
  if (!(field in em.METHOD)) { dropLayer(main, "estimate"); return ""; }
  const button = `<button type="button" class="link keep" id="estimate">${state.estimate ? "Ocultar mapa estimado" : "Mostrar mapa estimado"}</button>`;
  if (!state.estimate || !hour || !state.elevation) {
    dropLayer(main, "estimate");
    return (!state.estimate ? "" : state.estimateError ? "<small>Mapa estimado indisponível: faltam as altitudes</small>" : !state.elevation ? "<small>A preparar o mapa estimado…</small>" : "") + button;
  }
  const { stations, grids } = state.elevation, regions = wide(main.region) ? ["c", "a", "m"] : [main.region];
  const values = [...state.stations.values()].map((s) => ({ s, r: recordOf(s) })).filter(({ r }) => r?.t === hour && r[field] !== null)
    .map(({ s, r }) => ({ lat: s.lat, lon: s.lon, height: stations[s.id], v: r[field], region: s.lon < -20 ? "a" : s.lon < -10 ? "m" : "c" }));
  const key = `${field} ${main.region} ${hour} ${values.length}`, old = main.layers.estimate;
  if (old?.key !== key) {
    dropLayer(main, "estimate");
    const overlay = L.layerGroup(), said = [];
    for (const region of regions) {
      const use = em.prepare(values.filter((v) => v.region === region), field, region);
      if (!use) continue;
      const grid = grids[region], filled = em.fill(grid, use), box = [[grid.ys[0], grid.xs[0]], [grid.ys.at(-1), grid.xs.at(-1)]], canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      paintField(canvas, grid, filled, em.halves(scale), box);
      L.svgOverlay(canvas, box, { className: "field", pane: "field" }).addTo(overlay);
      said.push([region, use]);
      if (field !== "press") continue;
      // Lines from the smooth estimate, sea included, so that the coast does not bend them
      const xs = range(box[0][1], box[1][1], 0.1), ys = range(box[0][0], box[1][0], 0.1), all = em.estimator(use.stations, use.terms);
      const lines = em.onLand(contours({ xs, ys, values: Float32Array.from(ys.flatMap((lat) => xs.map((lon) => all({ lat, lon })))) }, 1, 0.8), grid);
      for (const { line } of lines) L.polyline(line, { pane: "isobars", interactive: false, color: "#0B1216", weight: 2, dashArray: "7 5" }).addTo(overlay);
      for (const { lat, lon, level } of labels(lines, box, 1)) L.marker([lat, lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: "isobar", iconSize: [0, 0], html: `<span>${level}</span>` }) }).addTo(overlay);
    }
    main.layers.estimate = { key, said, overlay: overlay.addTo(main.map) };
  }
  const { said } = main.layers.estimate, names = { c: "continente", a: "Açores", m: "Madeira" };
  return `${said.length ? '<small class="keep only">A cor do fundo é um mapa estimado</small>' : ""}<small>${said.length ? `Mapa estimado entre estações${field === "temp" ? ", com a altitude" : ". Tracejado: de 1 em 1 hPa"}. Erro típico nesta hora: ${said.map(([r, x]) => `${fmt(x.error)} ${scale.unit} (${names[r]}, ${x.stations.length} estações)`).join("; ")}`
    : "Estações insuficientes para estimar o mapa desta região"}</small>${button}`;
}
const range = (a, b, step) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
async function loadEstimate() {
  drawDots();
  if (!state.estimate || state.elevation) return;
  try { state.elevation = await em.loadElevation(); state.estimateError = false; } catch (e) { console.error(e); state.estimateError = true; }
  drawDots();
}

/** Stations of IPMA's list without any data for more than a day, from the archive. */
function drawSilent(scale) {
  const [slot] = slots;
  if (!scale || small() || slot.region === "n") return;
  for (const s of state.silent) {
    if (state.stations.has(s.id)) continue;
    L.circleMarker([s.lat, s.lon], { radius: Math.max(1, dotRadius(slot, false) * 0.5), color: "#8FA3AB", weight: 1, dashArray: "2 2", fillOpacity: 0.2, fillColor: "#0B1216", bubblingMouseEvents: false })
      .bindTooltip(`${esc(s.name)}: ${st.since(s.last)}`).addTo(slot.dots);
  }
}
const silentLegend = () => (state.silent.length ? `<small><a href="episodios.html#estado">${state.silent.length} estações do IPMA sem dados</a></small>` : "");

// Gusts of aerodromes and rain of 7 and 30 days (files of the archive), and stations of Spain.
// Each is read only after it is chosen.

const DOTS_INFO = {
  gust: `<p><strong>Rajadas em aeródromos</strong></p><p>Rajadas comunicadas pelos aeródromos (METAR), em geral de meia em meia hora. As estações do IPMA só publicam o vento médio.</p>
    <p class="muted">A rajada só é comunicada quando excede claramente o vento médio, em regra em 19 km/h ou mais. A ausência de rajada não significa ausência de vento. Cada comunicado descreve os 10 min anteriores: podem faltar rajadas entre comunicados. O aeródromo não representa o distrito. Os dados chegam com uma a várias horas de atraso.</p>`,
  rain7: `<p><strong>Chuva em 7 e 30 dias</strong></p><p>Soma das horas medidas em cada estação, até à última hora do arquivo. Não muda com a linha do tempo.</p>
    <p class="muted">As horas em falta não são estimadas: nesses casos, o valor é um mínimo. O arquivo começou a 27 de dezembro de 2026. Os valores referem-se só ao local da estação.</p>`,
};
DOTS_INFO.rain30 = DOTS_INFO.rain7;
DOTS_INFO.snirh_rain = DOTS_INFO.snirh_wind = DOTS_INFO.snirh_temp = `<p><strong>Estações do SNIRH</strong></p><p>Rede da Agência Portuguesa do Ambiente. Cada quadrado mostra o último dia recebido, que varia de estação para estação. Não muda com a linha do tempo.</p>
    <p class="muted">Os dados são recebidos uma vez por dia e não representam a situação atual. Os valores passam pelo controlo de qualidade desta página. A chuva de um dia corresponde às 24 h que terminam às 09:00 desse dia. O vento máximo é o maior valor registado pela estação em cada hora desse dia.</p>`;
const ESTIMATE_INFO = `<p><strong>Mapa estimado entre estações</strong></p><p>Cálculo desta página, não é uma medição. Usa os valores medidos à mesma hora e tem em conta a latitude, a longitude, a altitude e as estações mais próximas.</p>
    <p class="muted">O erro típico é medido na própria hora: cada estação é escondida e calculada a partir das outras. É maior de noite e com nevoeiro nos vales, quando o ar frio fica em baixo. A chuva, o vento e a humidade não têm mapa, porque nos testes o cálculo quase não melhorava a média das estações. Altitudes: Copernicus DEM, via Open-Meteo, e Terrain Tiles (Mapzen).</p>`;

function gustPoints() {
  const future = cursor() > now() + 60e3, t = Math.min(cursor(), now()), hours = [], best = { v: 0 }, waiting = waitingText("gust", state.reports);
  let given = 0;
  const points = !state.reports ? [] : Object.entries(mt.AERODROMES).map(([id, [name, lat, lon]]) => {
    const list = state.reports.get(id), r = mt.reportAt(list, t, isPast() ? undefined : 4 * m.HOUR), top = mt.highest(list, t), said = r?.gust ?? null;
    if (r) hours.push(r.t);
    if (said !== null) { given++; if (said > best.v) Object.assign(best, { v: said, name }); }
    return { id, lat, lon, value: said, look: future || !r ? "none" : said !== null ? "full" : "open", faded: future,
      text: `<strong>${name}, aeródromo</strong><br>${!r ? "sem comunicado recente" : `${said === null ? "sem rajada comunicada" : `rajada comunicada: ${fmt(said, 0)} km/h`}${r.wind === null ? "" : `, vento médio ${fmt(r.wind, 0)} km/h`}, ${m.dayClock(r.t)}`}${top ? `<br>Mais alta em 24 h: ${fmt(top.gust, 0)} km/h, ${m.dayClock(top.t)}` : ""}` };
  });
  const hour = commonHour(hours), looks = new Set(points.map((p) => p.look));
  return { points, waiting, legend: waiting || (!state.reports.size ? "<small>O arquivo ainda não tem estes dados</small>" : `${looks.has("open") ? key("A", "open", "Sem rajada comunicada (não é zero)") : ""}${looks.has("none") && !future ? key("A", "none", "Sem comunicado recente") : ""}
    <small class="keep">${future ? "Ainda não há medições para esta hora" : hour ? `Comunicado pelos aeródromos ${m.at(hour, now())}. ${given ? `${given} de ${hours.length} com rajada comunicada, a mais alta em ${best.name}: ${fmt(best.v, 0)} km/h` : `Nenhum dos ${hours.length} comunicou rajadas`}` : "Sem comunicados nessa hora"}</small>
    <small>Toque num aeródromo para ver as últimas 24 h. <a href="https://aviationweather.gov/">Fonte: NOAA, Aviation Weather Center</a></small>`) };
}
function sumPoints(field, scale) {
  const future = cursor() > now() + 60e3, waiting = waitingText("sums", state.sums);
  const points = !state.sums ? [] : [...state.stations.values()].map((s) => {
    const x = state.sums.get(s.id)?.[field], value = x?.value ?? null;
    // Without rain in the hours measured and with hours missing, a colour would read as dry weather
    return { id: s.id, lat: s.lat, lon: s.lon, value, look: future || value === null ? "none" : x.enough ? "full" : value >= scale.from[0] ? "ring" : "none", faded: future,
      text: `<strong>${esc(s.name)}, IPMA</strong><br>${scale.name}: ${rs.sumText(x)}` };
  });
  const c = state.sums?.size && rs.coverage(state.sums, field);
  return { points, waiting, legend: waiting || (!c ? "<small>O arquivo ainda não tem estes dados</small>" : `<small>${c.whole ? `De ${m.fullClock(c.since)} a ${m.fullClock(c.end)}` : `<strong>O arquivo só cobre ${fmt(c.days)} de ${rs.DAYS[field]} dias</strong>, de ${m.fullClock(c.since)} a ${m.fullClock(c.end)}`}</small>
    ${key("I", "ring", "Faltam horas: valor mínimo", "#5FA3FA")}${key("I", "none", "Sem dados suficientes")}
    <small>${c.enough} de ${c.count} estações com pelo menos 92 % das horas. Valores só do local da estação</small>`) };
}
/** The last day of each station, and not the hour of the map. */
const oldButton = (count) => (count ? `<button type="button" class="link keep" id="oldstations">${state.oldStations ? "Ocultar" : "Mostrar"} ${count} estações do SNIRH sem valores recentes</button>` : "");
function snirhPoints(field) {
  const future = cursor() > now() + 60e3, waiting = waitingText("snirh", state.snirh), all = [...(state.snirh?.values() ?? [])], looks = new Map(all.map((s) => [s.id, sn.lookOf(s, field, now())]));
  const count = (look) => all.filter((s) => looks.get(s.id) === look).length, old = count("none");
  const points = all.filter((s) => looks.get(s.id) !== "none" || (state.oldStations && !future)).map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, value: future ? null : s[sn.FIELDS[field]], look: future ? "none" : looks.get(s.id), faded: future, text: sn.tip(s, field) }));
  const fresh = all.filter((s) => looks.get(s.id) === "full"), [top] = sn.datesOf(fresh, field).sort((a, b) => b[1] - a[1]);
  return { points, waiting, old, legend: waiting || (future ? '<small class="keep">Ainda não há medições para esta hora.</small><small>Os quadrados são as estações com valores recentes: toque para ver o último valor recebido.</small>'
    : `${key("S", "full", `${fresh.length} estações com valor dos últimos 3 dias${top ? `, a maioria de ${sn.dayName(top[0])}` : ""}`, "#5FA3FA").replace("key", "key keep")}${key("S", "ring", `${count("ring")} com valor mais antigo, até 30 dias`, "#5FA3FA")}${state.oldStations ? key("S", "none", `${old} sem valores nos últimos 30 dias`) : ""}
      <small>Só continente. Não muda com a linha do tempo. <a href="https://snirh.apambiente.pt/">Fonte: SNIRH, APA</a></small>${oldButton(old)}`) };
}

/** Only where there is room: the main map of a large window, with the mainland in it. */
const spainFits = (field) => es.FIELDS.includes(field) && !small() && ["c", "p"].includes(state.main);
function drawSpain(field, scale) {
  const [slot] = slots, future = cursor() > now() + 60e3;
  slot.spain ??= L.layerGroup().addTo(slot.map);
  slot.spain.clearLayers();
  if (!state.spain || !spainFits(field)) return;
  for (const s of state.spainStations ?? []) {
    const r = es.valueAt(s, field, Math.min(cursor(), now()), (isPast() ? 2 : 4) * m.HOUR), value = future ? null : r?.[field] ?? null, radius = dotRadius(slot, false);
    addMark(slot.spain, { net: "E", lat: s.lat, lon: s.lon, look: value === null ? "none" : "full", color: m.colorOf(scale, value), faded: future,
      text: `<strong>${esc(s.name)}, Espanha</strong><br>${r ? `${fmt(r[field])} ${scale.unit}${field === "wind" ? " (média de 10 min)" : ""}, ${future ? "última observação, " : ""}${m.dayClock(r.t)}` : "sem dados"}<br>Fonte: EUMETNET` }, radius);
  }
}
function spainLegend(field) {
  if (!spainFits(field)) return "";
  const text = state.failed.has("spain") && !state.spainStations ? "Estações de Espanha indisponíveis. Nova tentativa em breve" : !state.spainStations ? "A carregar as estações de Espanha…"
    : `Estações de Espanha${field === "wind" ? ", média de 10 min" : ""}. <a href="https://www.eumetnet.eu/">Fonte: EUMETNET</a>`;
  return `${state.spain ? key("E", "full", text, "#6FC3F0") : ""}<button type="button" class="link" id="spain">${state.spain ? "Ocultar estações de Espanha" : "Mostrar estações de Espanha"}</button>`;
}

/** Data beyond the observations of IPMA: how to read them, and how long they serve. */
const READ = {
  gust: [REFRESH - 5e3, async () => { state.reports = await mt.loadReports(ARCHIVE, now()); }],
  sums: [REFRESH - 5e3, async () => { state.sums = await rs.loadSums(ARCHIVE).catch((e) => { if (e.status === 404) return new Map(); throw e; }); }],
  snirh: [m.HOUR, async () => { state.snirh = await sn.loadRecent(); for (const s of state.snirh.values()) s.area = m.areaAt([s.lon, s.lat], state.areas.features); }],
  spain: [15 * 60e3, async () => { state.spainStations = await es.loadSpain(now()); }],
};
const reading = {};
function read(what) {
  const [age, load] = READ[what];
  if (now() - (state.readTimes[what] ?? 0) < age) return null;
  return reading[what] ??= load().then(() => { state.readTimes[what] = now(); state.failed.delete(what); })
    .catch((e) => { console.error(e); state.failed.add(what); }).finally(() => { delete reading[what]; });
}
/** Draw the chosen stations, and read what they need. The list of stations needs all the networks. */
async function loadDots() {
  const variable = $("dots").value, nets = variable === "off" ? [] : state.net === "T" ? nt.netsOf(variable) : [state.net], list = state.tab === "tempo";
  drawDots();
  const asked = [(list || nets.includes("A") || state.station in mt.AERODROMES) && read("gust"), (list || nets.includes("S") || state.station?.startsWith("snirh-")) && read("snirh"),
    variable in rs.DAYS && read("sums"), state.spain && state.net === "I" && spainFits(variable) && read("spain")].filter(Boolean);
  if (!asked.length) return;
  await Promise.all(asked);
  drawDots(); drawStation(); drawList();
}

/** Every station of the three networks, with its last value in words. */
function allStations() {
  const said = (...parts) => parts.filter(Boolean).join(", ");
  const rained = (id) => { const r = rainOf(state.series.get(id) ?? [], now()); return r && (r.least ? r.value > 0 && `pelo menos ${fmt(r.value)} mm em ${r.hours} h` : `${fmt(r.value)} mm em 24 h`); };
  return [...[...state.stations.values()].map((s) => ({ net: "I", id: s.id, name: s.name, lat: s.lat, lon: s.lon, value: now() - s.t < 4 * m.HOUR && said(s.temp !== null && `${fmt(s.temp)} °C`, rained(s.id), s.wind !== null && `${fmt(s.wind, 0)} km/h`), note: m.dayClock(s.t) })),
    ...state.silent.filter((s) => !state.stations.has(s.id)).map((s) => ({ net: "I", id: s.id, name: s.name, lat: s.lat, lon: s.lon, value: "", note: st.since(s.last), silent: true })),
    ...Object.entries(mt.AERODROMES).map(([id, [name, lat, lon]]) => { const r = mt.reportAt(state.reports?.get(id), now(), 4 * m.HOUR); return { net: "A", id, name, also: `${id} aeroporto aeródromo ${mt.ALSO[id] ?? ""}`, lat, lon, value: r && (r.gust !== null ? `rajada ${fmt(r.gust, 0)} km/h` : r.wind !== null && `${fmt(r.wind, 0)} km/h`), note: r ? m.dayClock(r.t) : "sem comunicado recente" }; }),
    ...[...(state.snirh?.values() ?? [])].map((s) => ({ net: "S", id: s.id, name: s.name, lat: s.lat, lon: s.lon, area: s.area, value: s.rain !== null ? `${fmt(s.rain)} mm` : s.temp !== null ? `${fmt(s.temp)} °C` : s.wind_max !== null && `${fmt(s.wind_max, 0)} km/h`,
      note: s.rain !== null ? sn.dayName(s.rain_day) : s.temp !== null ? sn.dayName(s.temp_day) : s.wind_max !== null ? sn.dayName(s.wind_max_day) : `histórico, ${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}` }))];
}
const areaOfStation = new Map();
const LIST = 8;
/** Stations of the place, in one list. With a municipality, the nearest first. */
function drawList() {
  if (state.tab !== "tempo") return;
  const mine = myAreas(), town = townNow();
  const townOf = nt.towns(state.places, state.towns), all = allStations().map((s) => ({ ...s, town: townOf(s) })), text = $("find").value.trim(), at = town?.at, here = all.filter((s) => { if (!mine) return true; if (!areaOfStation.has(s.id)) areaOfStation.set(s.id, s.area ?? m.areaAt([s.lon, s.lat], state.areas.features)); return mine.includes(areaOfStation.get(s.id)); });
  const local = nt.pick(here, { net: state.listNet, text, at }), away = Boolean(mine && text && !local.length);
  const found = away ? nt.pick(all, { net: state.listNet, text, at }) : local, shown = found.slice(0, state.listAll ? 60 : LIST);
  $("listnets").innerHTML = ["T", "I", "A", "S"].map((net) => `<button type="button" data-listnet="${net}" aria-pressed="${net === state.listNet}">${nt.NETS[net]}</button>`).join("");
  $("stationlist").innerHTML = (shown.length ? `${away ? `<p class="muted">Nenhuma em ${esc(pl.nameOf({ ...state.place, town: "" }, state.towns))}. No resto do país:</p>` : ""}<ul class="facts">${shown.map((s) => `<li>${s.silent ? `<span>${esc(s.name)}</span>` : `<button type="button" class="link" data-station="${esc(s.id)}">${esc(s.name)}</button>`}<strong>${s.value || "–"}</strong><small>${nt.icon(s.net, "open")} ${s.net === "A" ? "Aeródromo" : nt.NETS[s.net]}${s.town ? `, ${esc(s.town)}` : ""}, ${s.note}${s.km === null ? "" : `, a ${fmt(s.km, 0)} km`}</small></li>`).join("")}</ul>` : "<p>Nenhuma estação com este nome ou município.</p>")
    + (found.length > LIST ? `<button type="button" class="link" id="listall" aria-expanded="${state.listAll}">${state.listAll ? "Mostrar menos" : `Mostrar mais (${found.length})`}</button>` : "")
    + (state.listAll && found.length > 60 ? '<p class="muted">São mostradas as primeiras 60. Procure pelo nome ou escolha um local.</p>' : "")
    + (!state.snirh || !state.reports ? `<p class="muted">${state.failed.has("snirh") || state.failed.has("gust") ? "Dados dos aeródromos ou do SNIRH indisponíveis. Nova tentativa em breve." : "A ler os aeródromos e o SNIRH…"}</p>` : "");
}

const EXTREMES = { rain: ["Mais chuva", "mm"], hot: ["Mais calor", "°C"], cold: ["Mais frio", "°C"], wind: ["Mais vento médio", "km/h"] };

/** Stations of the chosen place, or of the region on the main map. */
function stationsHere() {
  const mine = myAreas(), inside = L.latLngBounds(sat.bounds(state.main));
  return (mine ? mine.flatMap((a) => state.areaStations.get(a) ?? []) : [...state.stations.values()].filter((s) => inside.contains([s.lat, s.lon])))
    .map((s) => ({ id: s.id, name: s.name, rows: state.series.get(s.id) ?? [] }));
}
/** Ranking for the place. Each station opens its sheet. */
function drawExtremes() {
  const mine = myAreas(), where = mine ? pl.nameOf({ ...state.place, town: "" }, state.towns) : wide(state.main) ? "Portugal" : REGION[state.main];
  $("h-extremes").textContent = `Extremos das últimas 24 h, ${where}`;
  if (!state.observations || !state.stations.size) {
    $("extremes").innerHTML = `<p class="muted">${state.observationsError || state.stationsError ? "Observações indisponíveis." : "A ler as observações…"}</p>`;
    return;
  }
  const top = extremes(stationsHere(), now());
  $("extremes").innerHTML = `<dl class="extremes">${Object.entries(EXTREMES).map(([k, [name, unit]]) => {
    const items = top[k].slice(0, state.top3 ? 3 : 1);
    return `<dt>${name}</dt><dd>${items.length ? items.map((x) =>
      `<button type="button" data-station="${esc(x.id)}"><strong>${x.least ? "Pelo menos " : ""}${fmt(x.value)} ${unit}</strong> <span>${esc(x.name)}${x.least ? `, em ${x.hours} h com dados` : k === "rain" ? "" : `, ${m.dayClock(x.t)}`}</span></button>`).join("")
      : k === "rain" ? `<span class="muted">${dryText(top)}</span>` : '<span class="muted">Sem dados</span>'}</dd>`;
  }).join("")}</dl><button type="button" class="link" id="top3" aria-expanded="${state.top3}">${state.top3 ? "Mostrar só o primeiro" : "Mostrar os três primeiros"}</button>
    ${top.whole < top.of ? `<p class="muted">Chuva: ${top.whole} de ${top.of} estações têm as 24 h completas.</p>` : ""}
    <p class="muted">Só estações do IPMA, sem controlo de qualidade. São valores horários: os extremos reais podem ser mais acentuados.</p>`;
}

/** Support for reading the warnings: it never assigns a level of its own. */
function drawNear() {
  const el = $("near");
  if (!state.observations || !state.warnings) {
    el.innerHTML = `<p class="muted">${state.observationsError || state.warningsError ? "Comparação indisponível." : "A ler as observações…"}</p>`;
    return;
  }
  const list = measured.nearCriteria(state.areaStations, state.series, state.warnings, now());
  const items = list.slice(0, state.nearAll ? 40 : 4);
  el.innerHTML = (items.length ? items.map((x) => `<button type="button" data-station="${esc(x.id)}"><strong>${fmt(x.value)} ${x.unit}</strong> ${x.label}, ${esc(x.station)}
      <small>${x.level ? `Atinge o critério ${m.LEVEL_NAME[x.level]}` : `Perto do critério amarelo (${fmt(x.limits[0])} ${x.unit})`}, ${x.warned ? "com aviso nessa hora" : "sem aviso nessa hora"}. ${esc(m.areaName(x.area))}, ${m.dayClock(x.t)}</small></button>`).join("")
    : [...state.series.values()].some((rows) => rows.some((r) => r.rain !== null && r.t > now() - 4 * m.HOUR)) ? "<p>Nenhuma estação perto dos critérios de chuva ou, nos Açores, de vento médio.</p>" : "<p>Sem medições de chuva nas últimas 4 h: não é possível comparar.</p>")
    + (list.length > 4 ? `<button type="button" class="link" id="nearall" aria-expanded="${state.nearAll}">${state.nearAll ? "Mostrar menos" : `Mostrar ${list.length > 40 ? "40" : "todas"} (${list.length})`}</button>` : "")
    + `<p class="muted">Não significa ausência de perigo: as rajadas, o mar e a trovoada não são medidos e as observações chegam com atraso. São comparadas a chuva em 1 h e em 6 h e, nos Açores, o vento médio. As temperaturas não são comparadas, porque o critério exige 48 h. <a href="${measured.CRITERIA_URL}">Critérios do IPMA</a></p>`;
}

// ------------------------------------------------------------------- forecast

let particles = null;

function dropLayer(slot, key) {
  slot.layers[key]?.overlay.remove();
  delete slot.layers[key];
}
const EMPTY = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** Show a rain map on one of the maps: at once if it is here, otherwise asked for when the
 *  cursor rests. The previous one stays until it arrives. */
function putMap(slot, key, url, className) {
  const old = slot.layers[key];
  if (old?.url === url && !old.failed) return;
  const entry = old ?? { overlay: L.imageOverlay(EMPTY, sat.bounds(slot.region), { className, alt: "", pane: "field" }).addTo(slot.map) };
  slot.layers[key] = entry;
  Object.assign(entry, { url, failed: false, pending: !sat.has(url) });
  if (!entry.pending) { entry.overlay.setUrl(sat.local(url)); return; }
  const wanted = () => slot.layers[key] === entry && entry.url === url;
  setTimeout(async () => {
    if (!wanted()) return;
    const [ok] = await fc.keepRain([url]);
    if (!wanted()) return;
    entry.pending = false;
    if (ok) entry.overlay.setUrl(sat.local(url)); else { entry.failed = true; entry.overlay.setUrl(EMPTY); }
    drawForecastScale();
  }, 120);
}
/** Up to now the radar takes the place of the rain forecast: the two on top of each other
 *  cannot be told apart. */
const radarInstead = (slot) => state.radar && cursor() <= now() + 60e3 && ((radarOn(slot) && !state.radarError)
  || isl.radarsIn(slot.region).some((kind) => islandFrame(kind) || islandLoading(kind)));

const waiting = {};
/** Values of DWD for time t: at once if they are here, otherwise asked for when the cursor
 *  rests, and drawn when they arrive. */
function dwdField(set, t) {
  const region = state.main, ready = fc.fieldAt(set, region, t);
  if (ready) { state.fieldError = false; return ready; }
  clearTimeout(waiting[set]);
  waiting[set] = setTimeout(() => Promise.all(fc.around(t).map((x) => fc.loadField(set, region, x))).then(() => { if (region === state.main) drawForecast(); })
    .catch((e) => { console.error(e); state.fieldError = true; dropLayer(slots[0], "field"); particles.show(null); drawForecastScale(); }), 120);
  return null;
}
function pressureNow(t) {
  const ready = fc.pressureAt(t);
  if (ready) { state.pressureError = false; return ready; }
  clearTimeout(waiting.pressure);
  waiting.pressure = setTimeout(() => Promise.all(fc.around(t).map((x) => fc.loadField("pressure", "", x))).then(drawForecast)
    .catch((e) => { console.error(e); state.pressureError = true; drawForecastScale(); }), 120);
  return null;
}

function drawForecast() {
  const layer = fc.LAYERS[state.forecast], t = cursor(), [main] = slots;
  for (const s of slots) {
    if (!s.el.clientWidth) continue;
    // During the animation the insets show only what has already arrived.
    const url = state.forecast === "rain" && !radarInstead(s) && fc.rainUrl(s.region, t);
    if (url && (s === main || !state.playing || sat.has(url))) putMap(s, "rain", url, "rainmap"); else dropLayer(s, "rain");
  }
  main.el.classList.toggle("busy", state.isobars); // no names of countries under the values of the isobars
  // Values are asked for the main map only, to stay within the limits of the sources.
  const wind = state.forecast === "wind" || state.forecast === "gusts" ? dwdField("wind", t) : null;
  const grid = layer?.source === "dwd" ? (layer.set === "wind" ? wind : dwdField(layer.set, t)) : layer?.kind === "grid" ? state.grid : null;
  const h = grid?.times ? fc.hourIndex(grid, t, layer.set === "gusts") : 0;
  const values = !grid || h < 0 ? null : grid.times ? grid[layer.field][h] : grid[layer.field];
  const old = main.layers.field;
  // While the next hour of the same layer is on its way, the previous one stays.
  if (!values && (!layer || old?.layer !== layer || layer.source !== "dwd" || state.fieldError)) dropLayer(main, "field");
  if (values) {
    if (old?.layer !== layer) dropLayer(main, "field");
    if (!main.layers.field) {
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      main.layers.field = { layer, canvas, overlay: L.svgOverlay(canvas, sat.bounds(main.region), { className: "field", pane: "field" }).addTo(main.map) };
    }
    const f = main.layers.field;
    if (f.values !== values) { f.values = values; paintField(f.canvas, grid, values, layer, sat.bounds(main.region)); }
  }
  if (wind) particles.show({ grid: wind, u: wind.u, v: wind.v });
  else if (!main.layers.field) particles.show(null);
  drawIsobars();
  drawForecastScale();
}

/** Isobars, with their values and the letters of the highs (A) and lows (B). They stay while
 *  the values for another time are on their way. */
function drawIsobars() {
  const [main] = slots, p = state.isobars ? pressureNow(cursor()) : null, step = wide(main.region) ? 5 : 2;
  const key = p ? `${main.region} ${Math.round(p.t / 6e5)} ${p.run}` : "";
  if (main.isobarKey === key || (state.isobars && !p && main.isobarKey?.startsWith(`${main.region} `))) return;
  main.isobarKey = key;
  main.isobars ??= { back: L.polyline([], { pane: "isobars", interactive: false, color: "#0B1216", weight: 4, opacity: 0.45 }).addTo(main.map),
    line: L.polyline([], { pane: "isobars", interactive: false, color: "#fff", weight: 1.75, opacity: 0.95 }).addTo(main.map), marks: L.layerGroup().addTo(main.map) };
  // Values go where they can be seen: the part of the region that the window shows at first.
  const seen = main.map.getBounds().pad(-0.08), box = sat.bounds(main.region), view = main.map.getZoom() > main.map.getMinZoom() + 0.1 ? box
    : [[Math.max(box[0][0], seen.getSouth()), Math.max(box[0][1], seen.getWest())], [Math.min(box[1][0], seen.getNorth()), Math.min(box[1][1], seen.getEast())]];
  const list = p ? contours(refine(p, p.values, box, wide(main.region) ? 2 : 6), step, wide(main.region) ? 3 : 1.5) : [];
  main.isobars.back.setLatLngs(list.map((c) => c.line));
  main.isobars.line.setLatLngs(list.map((c) => c.line));
  main.isobars.marks.clearLayers();
  const mark = (at, icon) => L.marker(at, { interactive: false, keyboard: false, icon: L.divIcon(icon) }).addTo(main.isobars.marks);
  for (const { lat, lon, level } of labels(list, view, step)) mark([lat, lon], { className: "isobar", iconSize: [0, 0], html: `<span>${level}</span>` });
  for (const c of p ? fc.centres(p, p.values) : []) {
    mark([c.lat, c.lon], { className: `centre ${c.high ? "high" : "low"}`, iconSize: [40 * unit(), 36 * unit()], html: `${c.high ? "A" : "B"}<small>${c.value}</small>` });
  }
}

/** The analysis of DWD up to now and, for the future, the chart closest in time. Each chart is
 *  for a fixed hour, so its fronts are moved to the time of the map with the wind of the model. */
function drawFronts(loaded = false) {
  const [main] = slots, chart = state.fronts ? fr.chartAt(state.frontCharts, cursor(), now()) : null, valid = Date.parse(chart?.valid);
  const t = !chart ? 0 : Math.min(valid + fr.REACH, Math.max(valid - fr.REACH, Math.round(cursor() / 6e5) * 6e5));
  const still = !chart || Math.abs(t - valid) < 9e5, moved = still ? null : fr.moved(chart, t, fc.pressureAt);
  if (!still && !moved && !loaded) {
    clearTimeout(waiting.fronts);
    waiting.fronts = setTimeout(() => fc.preloadFields(pressureFor(chart, t)).then(() => drawFronts(true)), 60);
  }
  const lines = moved ?? chart?.lines, key = chart ? `${chart.valid} ${chart.published} ${moved ? t : ""}` : "";
  if (!lines) dropLayer(main, "fronts");
  // The previous position stays while the pressure is on its way.
  else if (main.layers.fronts?.key !== key && (still || moved || loaded || !main.layers.fronts?.key.startsWith(chart.valid))) {
    dropLayer(main, "fronts");
    const overlay = L.layerGroup(), style = { pane: "isobars", interactive: false };
    for (const [kind, list] of Object.entries(lines)) for (const { line, symbols } of list) {
      const color = fr.FRONTS[kind][1], path = fr.curve(line);
      L.polyline(path, { ...style, color: "#0B1216", weight: 5.5, opacity: 0.55, className: "fronts" }).addTo(overlay);
      L.polyline(path, { ...style, color, weight: 3, className: "fronts" }).addTo(overlay);
      symbols.forEach(([lat, lon, turn], i) => L.marker([lat, lon], { interactive: false, keyboard: false, pane: "fronts", icon: L.divIcon({ className: "frontmark", iconSize: [0, 0],
        html: `<svg viewBox="-12 -12 24 24" style="transform:rotate(${turn}deg)"><path d="${fr.symbol(kind, i)}" fill="${color}"/></svg>` }) }).addTo(overlay));
    }
    main.layers.fronts = { key, overlay: overlay.addTo(main.map) };
  }
  const text = !chart ? (state.frontCharts ? "Sem carta para esta hora" : state.frontError ? "Cartas indisponíveis. Nova tentativa em breve" : "A carregar as cartas…")
    : `${moved ? `Posição estimada para as ${m.clock(t)}, a partir da carta ${chart.hours ? "prevista para" : "de"} ${m.dayClock(valid)}` : `${chart.hours ? "Previsto para" : "Carta de"} ${m.dayClock(valid)}`}${moved || still ? "" : loaded ? ", sem ajuste à hora do mapa" : ". A ajustar à hora do mapa…"}`;
  setNote("fronts", state.fronts && !state.frontCharts ? text : "", !state.frontError);
  setLegend("frontscale", state.fronts ? "Frentes" : "", `${chart ? `<p class="kinds">${Object.values(fr.FRONTS).map(([name, c]) => `<span style="--c:${c}">${name}</span>`).join("")}</p>` : ""}<small>${text}</small>${
    !chart ? "" : `<small>${chart.hours ? 'Com base na carta da <a href="https://ocean.weather.gov/Atl_tab.php">NOAA, Ocean Prediction Center</a>' : 'Com base na carta do <a href="https://www.dwd.de/">Deutscher Wetterdienst</a>'}</small>`}`);
}

/** Pressure needed to move the fronts of a chart to time t. */
const pressureFor = (chart, t) => {
  const from = Math.min(t, Date.parse(chart.valid)), to = Math.max(t, Date.parse(chart.valid)), times = new Set();
  for (let x = fc.around(from)[0]; x <= fc.around(to)[1]; x += 3 * m.HOUR) times.add(x);
  return [...times].map((x) => ["pressure", "", x]);
};

async function loadFronts() {
  $("fronts").setAttribute("aria-pressed", String(state.fronts));
  drawFronts();
  if (!state.fronts) return;
  try {
    const { charts } = await (await sat.get(`${ARCHIVE}fronts.json`, { cache: "no-cache" })).json();
    // The same objects are kept while nothing changed, so that the map is not drawn again.
    if (JSON.stringify(charts) !== JSON.stringify(state.frontCharts)) state.frontCharts = charts;
    state.frontError = false;
  } catch (e) { console.error(e); state.frontError = true; }
  drawFronts();
}

const radarOn = (slot) => ["n", "p", "c"].includes(slot.region); // the composite does not reach the islands
const radarAge = () => (state.t === null ? 90 : 30) * 60e3;
const radarFrame = () => (cursor() > now() + 60e3 ? null : rd.frameAt(state.radarFrames, cursor(), radarAge()));
const islandFrame = (kind) => (state.islandsShown === false || cursor() > now() + 60e3 ? null : isl.images.at(kind, cursor(), radarAge(), now()));
const islandLoading = (kind) => state.islandsShown !== false && isl.images.pending(kind, cursor(), radarAge(), now());
/** Radars of IPMA on the visible maps, those of the main map first. */
const islandsOnScreen = () => [...new Set(slots.filter((s) => s.el.clientWidth).flatMap((s) => isl.radarsIn(s.region)))];
/** The rain forecast comes back when the radar fails, in the wide views for the whole map, and
 *  the islands do not get rain on top of rain. */
const underForecast = (slot) => state.forecast === "rain" && !radarInstead(slot);
/** Images of IPMA with the rain seen by its radars. */
function drawIslands() {
  for (const slot of slots) for (const kind of Object.keys(isl.RADARS)) {
    const wanted = state.radar && state.islandsShown && slot.el.clientWidth && isl.radarsIn(slot.region).includes(kind) && !underForecast(slot);
    const frame = wanted && islandFrame(kind), old = slot.layers[kind];
    if (!frame) dropLayer(slot, kind);
    else if (!old) {
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      const limit = L.polyline(isl.coverage(kind), { pane: "field", interactive: false, color: "#CDDCE6", opacity: 0.85, weight: slot === slots[0] ? 1.2 : 0.8, dashArray: "6 4" });
      slot.layers[kind] = { canvas, overlay: L.layerGroup([L.svgOverlay(canvas, isl.RADARS[kind].box, { className: "islands", pane: "field" }), limit]).addTo(slot.map) };
    }
    const { canvas } = slot.layers[kind] ?? {};
    if (frame && canvas.wanted !== frame.image) { canvas.wanted = frame.image; isl.paint(canvas, frame.image, isl.RADARS[kind].scale).catch(console.error); }
  }
  if (!state.radar || state.playing || cursor() > now() + 60e3) return;
  if (state.islandsShown === null) {
    isl.check().catch((e) => { console.error(e); return false; }).then((ok) => {
      if (state.islandsShown !== null) return;
      state.islandsShown = ok;
      drawRadar(); drawForecast();
    });
    return;
  }
  const missing = state.islandsShown ? islandsOnScreen().filter((kind) => isl.images.due(kind, cursor(), radarAge(), now())) : [];
  clearTimeout(waiting.islands);
  if (missing.length) waiting.islands = setTimeout(() => missing.forEach((kind) => isl.images.find(kind, cursor(), radarAge(), now()).then(() => { drawRadar(); drawForecast(); })), 120);
}
const ago = (t) => { const min = Math.round((now() - t) / 60e3); return min < 120 ? `${min} min` : `${Math.round(min / 60)} h`; };
/** State of the radar of an archipelago, in words. */
function islandText(kind) {
  const frame = islandFrame(kind);
  return state.islandsShown === false ? "este navegador não mostra as cores certas" : frame && radarOn(slots[0]) && isl.radarsIn(slots[0].region).includes(kind) && underForecast(slots[0]) ? "escondido, o mapa mostra a previsão" : frame ? `imagem das ${m.clock(frame.t)}, há ${ago(frame.t)}` : islandLoading(kind) ? "a carregar o radar…"
    : state.t === null ? "sem imagem nos últimos 90 min" : "sem imagem para esta hora";
}
/** Part of the European image that the one of IPMA replaces. */
const replaced = new Map();
function underIpma(region, box, width, height) {
  if (!replaced.has(region)) replaced.set(region, isl.reached("por", box, width, height));
  return replaced.get(region);
}
/** Rain seen by the radars, up to now: the European image, and over it the ones of IPMA. */
function drawRadar() {
  const frame = state.radar ? radarFrame() : null;
  for (const slot of slots) {
    if (!frame || !slot.el.clientWidth || !radarOn(slot)) { dropLayer(slot, "radar"); continue; }
    const { width, height } = sat.mapBox(slot.region), box = sat.bounds(slot.region), own = Boolean(islandFrame("por")), key = `${slot.region} ${frame.t} ${own}`;
    if (slot.layers.radar?.key === key) continue;
    const classes = rd.loaded(frame, slot.region);
    if (!classes) {
      rd.load(frame, slot.region, box, width, height).then(() => { state.radarError = false; if (radarFrame() === frame) drawRadar(); })
        .catch((e) => { console.error(e); state.radarError = true; drawRadarScale(); });
      continue; // the previous image stays until the new one arrives
    }
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    rd.paint(canvas, classes, width, height, own ? underIpma(slot.region, box, width, height) : null);
    dropLayer(slot, "radar");
    slot.layers.radar = { key, rain: rainText(classes, slot.region, box, width, height), overlay: L.svgOverlay(canvas, box, { className: "radar", pane: "field" }).addTo(slot.map) };
  }
  drawIslands();
  drawRadarScale();
}
/** Pixels of each district of the mainland in the radar image of a region. */
const districts = new Map();
function districtPixels(region, [[south, west], [north, east]], width, height) {
  if (districts.has(region)) return districts.get(region);
  const point = (lon, lat) => L.CRS.EPSG3857.project(L.latLng(lat, lon)), a = point(west, south), b = point(east, north);
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const list = state.areas.features.filter((f) => m.regionOf(f.properties.code) === "c").map((f) => {
    const { type, coordinates } = f.geometry, path = new Path2D(), xs = [], ys = [];
    for (const ring of type === "Polygon" ? coordinates : coordinates.flat()) {
      ring.forEach(([lon, lat], i) => {
        const p = point(lon, lat), x = ((p.x - a.x) / (b.x - a.x)) * width, y = ((b.y - p.y) / (b.y - a.y)) * height;
        xs.push(x); ys.push(y);
        path[i ? "lineTo" : "moveTo"](x, y);
      });
      path.closePath();
    }
    ctx.clearRect(0, 0, width, height);
    ctx.fill(path, "evenodd");
    const [left, right] = [Math.min, Math.max].map((edge) => Math.floor(edge(...xs))), [top, bottom] = [Math.min, Math.max].map((edge) => Math.floor(edge(...ys)));
    const w = right - left + 1, { data } = ctx.getImageData(left, top, w, bottom - top + 1), pixels = [];
    for (let k = 3; k < data.length; k += 4) if (data[k] > 127) { const i = (k - 3) / 4; pixels.push((top + Math.floor(i / w)) * width + left + (i % w)); }
    return [f.properties.code, pixels];
  });
  districts.set(region, list);
  return list;
}
/** Answer to "is it raining, and where" for the mainland, when only the European image is here. */
function rainText(classes, ...image) {
  const { wet, hidden } = rd.rainIn(classes, districtPixels(...image)), names = wet.map((x) => m.areaName(x.code));
  if (hidden > 0.9) return "sem cobertura no continente";
  return `${!wet.length ? "sem chuva detetada no continente" : wet.length > 5 ? `chuva detetada em ${wet.length} dos 18 distritos, com maior extensão em ${names.slice(0, 3).join(", ")}`
    : `chuva detetada em ${names.join(", ")}`}${hidden > 0.1 ? ". Parte do continente sem cobertura" : ""}`;
}
function drawRadarScale() {
  if (!state.radar) { setLegend("radarscale", ""); setNote("radar", ""); return; }
  const frame = radarFrame(), future = cursor() > now() + 60e3, shownNow = slots[0].layers.radar, main = radarOn(slots[0]);
  const islands = islandsOnScreen(), drawn = slots.some((s) => s.layers.radar);
  const text = future ? "O radar não tem imagens para horas futuras" : state.radarError ? "Radar indisponível. Nova tentativa em breve" : !state.radarFrames ? "A carregar o radar…" : !frame ? "Sem radar para esta hora"
    : !drawn ? "A carregar o radar…" : `Imagem das ${m.clock(frame.t)}, há ${ago(frame.t)}`;
  const por = !future && islandFrame("por"), europe = `${text}${!future && frame && !por && !state.radarError && frame.mainland < 3 ? `, com ${frame.mainland} dos 3 radares do continente: pode faltar chuva` : ""}`, wait = !por && !future && islandLoading("por");
  const [first] = isl.radarsIn(slots[0].region), own = first && islandText(first), gone = main && !future ? isl.radarsIn(slots[0].region).filter((kind) => kind !== "por" && !islandFrame(kind) && !islandLoading(kind)) : [];
  const note = future ? (state.forecast ? "" : text) : !main ? `Radar ${isl.RADARS[first].of}: ${own}`
    : `${por ? `Radar do continente: ${islandText("por")}` : wait ? "A carregar o radar…" : shownNow && frame && !state.radarError ? `Radar europeu das ${m.clock(frame.t)}: ${shownNow.rain}${frame.mainland < 3 ? `. Só com ${frame.mainland} dos 3 radares do continente, pode faltar chuva` : ""}` : text}${gone.length ? `. Sem imagem recente do radar ${gone.map((kind) => isl.RADARS[kind].of).join(" e ")}` : ""}`;
  setNote("radar", note, note.endsWith("…"));
  const lines = future ? [text] : [...islands.map((kind) => `${isl.RADARS[kind].name}: ${islandText(kind)}`), ...(slots.some((s) => s.el.clientWidth && radarOn(s)) ? [`${por ? "Fora do alcance desses radares" : "Radar europeu"}: ${europe[0].toLowerCase()}${europe.slice(1)}`] : [])];
  setLegend("radarscale", "Radar: chuva, mm/h", `${ramp(rd.SCALE.colors.slice(1).map((c, i) => [c, fmt(rd.SCALE.from[i])]))}
    ${lines.map((x) => `<small>${x}</small>`).join("")}<small>Tracejado: limite da cobertura (${isl.REACH} km nos radares do IPMA)</small>
    <small>Continente: Arouca, Coruche e Loulé. Ilhas: Flores, Terceira, São Miguel e Porto Santo. <a href="https://www.ipma.pt/pt/otempo/obs.remote/">Fonte: IPMA</a></small>
    <small>Espanha e vizinhos: mosaico europeu. <a href="https://www.eumetnet.eu/">Fonte: EUMETNET OPERA</a></small>
    <small>São produtos diferentes: os valores podem não ser comparáveis</small>`);
}
async function loadRadar() {
  $("radar").setAttribute("aria-pressed", String(state.radar));
  drawRadar();
  drawForecast(); // the radar takes the place of the rain forecast, or gives it back
  if (!state.radar) return;
  try { state.radarFrames = await rd.list(now()); state.radarError = !rd.frameAt(state.radarFrames, now(), 90 * 60e3); }
  catch (e) { console.error(e); state.radarError = true; }
  drawRadar();
  drawForecast();
}

/** What the layers are doing, on the map itself: the legends can be closed, and on a phone they
 *  are below the map. The class "wait" shows only what takes longer than a moment. */
function setNote(key, text, wait = false) {
  state.notes[key] = text && { text, wait };
  const list = state.playing ? [] : Object.values(state.notes).filter(Boolean), el = $("mapstate");
  const html = list.map((n) => `<span class="${n.wait ? "wait" : ""}">${esc(n.text)}</span>`).join("");
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
  el.hidden = !html;
}

function drawForecastScale() {
  const key = state.forecast || (state.isobars ? "pressure" : ""), layer = fc.LAYERS[state.forecast];
  if (!key) { setLegend("fscale", ""); setNote("forecast", ""); return; }
  const t = cursor(), rain = key === "rain", end = fc.mapTime(t);
  const time = rain ? `${m.dayClock(end - 3 * m.HOUR)} às ${m.clock(end)}` : key === "pressure" ? m.dayClock(t) : layer.source === "dwd" ? m.dayClock(t) : layer.set === "gusts" ? `${m.dayClock(Math.ceil(t / m.HOUR) * m.HOUR - m.HOUR)} às ${m.clock(Math.ceil(t / m.HOUR) * m.HOUR)}` : m.dayClock(Math.round(t / m.HOUR) * m.HOUR);
  const failed = state.forecastError || (layer && state.fieldError) || (state.isobars && state.pressureError) || Object.values(slots[0].layers).some((x) => x.failed);
  const status = failed ? "Previsão indisponível. Nova tentativa em breve" : (!layer ? !fc.pressureAt(t) : layer.source === "dwd" ? !fc.fieldAt(layer.set, state.main, t) : layer.kind === "grid" ? !state.grid : slots[0].layers.rain?.pending) ? "A carregar a previsão…" : "";
  setNote("forecast", status, !failed);
  // Values of DWD know their run; for the others it is asked for apart.
  const start = !layer ? fc.pressureAt(t)?.run : layer.source === "dwd" ? fc.fieldAt(layer.set, state.main, t)?.run : state.forecastRun?.key === key && state.forecastRun.t;
  const run = layer?.kind === "grid" && layer.source !== "dwd" ? (state.grid?.readAt ? `, lido às ${m.clock(state.grid.readAt)}` : "") : start ? ` calculado ${m.at(start, now())}` : "";
  const source = !layer || rain || layer.source === "dwd" ? '<a href="https://www.dwd.de/">Fonte: Deutscher Wetterdienst</a>' : '<a href="https://open-meteo.com/" lang="en">Weather data by Open-Meteo.com</a>';
  const colors = layer ? ramp(layer.colors.flatMap((c, i) => (c ? [[c, i ? fmt(layer.from[i - 1]) : `&lt;${fmt(layer.from[0])}`]] : []))) : "";
  const focus = document.activeElement?.id === "particles";
  setLegend("fscale", `Previsto: ${layer ? `${layer.name.toLowerCase()}, ${layer.unit}` : "pressão, hPa"}`, `${colors}
    <small>${rain && radarInstead(slots[0]) ? "O mapa mostra o radar até à hora atual e a previsão nas horas seguintes" : status || time}</small><small>Modelo ${fc.modelOf(key, state.main)}${run}. Não é do IPMA</small><small>${source}</small>${
    layer?.unit === "km/h" ? `<button type="button" class="link" id="particles">${state.particles ? "Parar partículas" : "Mover partículas"}</button>` : ""}`);
  if (focus) $("particles")?.focus();
}

function forecastInfo() {
  const fronts = !state.fronts ? "" : `<p><strong>Frentes</strong></p><p>Uma frente separa massas de ar diferentes e costuma trazer nuvens e chuva. Os triângulos (fria) e semicírculos (quente) apontam para onde a frente avança; a oclusa tem os dois.</p>
    <p class="muted">Traçadas por meteorologistas do DWD para as 00, 06, 12 e 18 UTC e publicadas 1 a 5 h depois. <a href="https://www.dwd.de/DWD/wetter/wv_spez/hobbymet/wetterkarten/bwk_bodendruck_na_ana.png">Carta original (5 MB)</a></p>
    <p class="muted">Para as horas futuras são usadas as cartas previstas da NOAA, traçadas por meteorologistas a 24, 48, 72 e 96 h. Só existem para as 00 e as 12 UTC: é mostrada a mais próxima. <a href="https://ocean.weather.gov/Atl_tab.php">Cartas originais</a></p>
    <p class="muted">Entre a hora da carta e a hora do mapa, as frentes são deslocadas com o vento calculado a partir da pressão do modelo. É uma estimativa desta página: a forma mantém-se, o erro aumenta com a diferença horária e a deslocação é limitada a 9 horas.</p>`;
  if (!state.forecast && !state.isobars) return fronts;
  const what = { rain: "Chuva acumulada em cada período de 3 h.", wind: "As cores e as partículas mostram o vento médio a 10 m. A velocidade das partículas é proporcional ao vento, mas não está à escala do mapa.",
    temp: "Temperatura do ar a 2 m do solo, com a mesma escala de cores das estações. O modelo usa uma altitude média em cada célula: nas serras e nos vales a diferença pode ser de vários graus.",
    gusts: "As cores mostram as rajadas e as partículas seguem o vento médio.", waves: "Altura significativa: a média do terço mais alto das ondas. Junto à costa o valor é aproximado." }[state.forecast] ?? "";
  const grid = fc.LAYERS[state.forecast]?.kind === "grid";
  return `${fronts}<p><strong>Previsão</strong></p><p>${what}${state.isobars ? " As isóbaras unem pontos com a mesma pressão ao nível do mar, de 5 em 5 hPa nas vistas largas e de 2 em 2 nas outras. São desenhadas aqui a partir do modelo, que tem valores de 3 em 3 horas, e entre eles o movimento é interpolado. A marca um centro de alta pressão (anticiclone) e B um de baixa pressão (depressão), com o valor em hPa. Os centros pequenos podem faltar." : ""}</p>
    <p class="muted">Resultado de um modelo, sem revisão de um meteorologista. Pode não coincidir com os avisos do IPMA, que são a informação oficial.${grid ? ` A distância entre valores é de cerca de ${["wind", "temp"].includes(state.forecast) ? "25 km (50 km nas vistas largas)" : "50 km no continente e na Madeira, e mais no mar e nos Açores"}: os extremos locais ficam suavizados.` : ""}</p>
    `;
}

let asked = 0; // identifies the newest request; answers to older ones are ignored
async function loadForecast() {
  const id = ++asked, key = state.forecast || (state.isobars ? "pressure" : ""), layer = fc.LAYERS[state.forecast];
  state.forecastError = state.fieldError = state.pressureError = false;
  if (state.gridKey !== `${state.main} ${layer?.set}`) state.grid = null;
  $("isobars").setAttribute("aria-pressed", String(state.isobars));
  $("forecast").value = state.forecast;
  drawFields();
  drawForecast();
  drawInfo();
  if (state.isobars || state.fronts) fc.loadPressure().then(() => { if (id === asked) { drawForecast(); drawFronts(); } }).catch(console.error);
  if (!key) return;
  if (layer && layer.source !== "dwd") fc.loadRun(key, state.main).then((t) => { if (id === asked && t) { state.forecastRun = { key, t }; drawForecastScale(); } }).catch(console.error);
  if (layer?.kind !== "grid" || layer.source === "dwd") return;
  try {
    const region = state.main, grid = await fc.loadGrid(region, layer.set);
    if (id !== asked) return;
    state.grid = grid;
    state.gridKey = `${region} ${layer.set}`;
  } catch (e) { console.error(e); if (id === asked && !state.grid) state.forecastError = true; }
  if (id === asked) drawForecast();
}

// -------------------------------------------------------------- other hazards

const EXTRA_INFO = {
  incendio: `<p><strong>Perigo de incêndio rural</strong></p><p>Classe do IPMA para cada município do continente, para o dia do momento escolhido na linha do tempo.</p>
    <p class="muted">As cores são diferentes das oficiais para não se confundirem com as dos avisos. Os contornos dos distritos continuam a mostrar os avisos.</p>`,
  sismos: `<p><strong>Sismos</strong></p><p>Sismos registados pelo IPMA nos últimos 7 dias e sismos sentidos pela população nos últimos 30. O tamanho do círculo aumenta com a magnitude e a cor é mais viva nos mais recentes.</p><p>As linhas são os limites entre placas tectónicas. A oeste, a dorsal médio-atlântica separa a placa norte-americana das outras duas. O limite entre a euroasiática e a africana vai dos Açores a Gibraltar.</p>
    <p class="muted">Entre o Golfo de Cádis e Gibraltar o limite não é uma linha única, mas uma faixa larga de deformação. Os dados mais recentes são automáticos e podem ser revistos. A linha do tempo não altera esta camada.</p>`,
  inundacao: `<p><strong>Zonas inundáveis</strong></p><p>Áreas cartografadas pela APA para uma cheia com período de retorno de 100 anos, ou seja, com 1 % de probabilidade em cada ano.</p>
    <p class="muted">Não é uma previsão nem mostra cheias em curso. Só foram cartografadas algumas zonas críticas: uma zona sem cor também pode ser inundada. Os dados são do 2.º ciclo da Diretiva das Inundações no continente e do 1.º na Madeira. Sem dados para os Açores.</p>`,
  ventomar: `<p><strong>Vento no mar</strong></p><p>Vento a 10 m de altura sobre o mar, obtido pelos radares ASCAT dos satélites Metop-B e Metop-C a partir da ondulação da superfície. Cada seta indica para onde o vento sopra, e a cor indica a força.</p>
    <p class="muted">Os satélites passam de manhã e à noite, e os dados chegam cerca de 3 a 5 h depois. Entre as faixas de cada passagem há zonas sem dados. Junto à costa e com chuva forte, os valores são menos fiáveis. Não inclui rajadas. A linha do tempo não altera esta camada. Fonte: EUMETSAT, OSI SAF.</p>`,
};
let floodTimer = 0;
const onMainland = (slot) => wide(slot.region) || slot.region === "c";

async function loadExtra() {
  const key = state.extra;
  $("extra").value = key;
  drawFields();
  state.extraError = false;
  drawExtra(); drawAreas(); drawInfo();
  try {
    if (key === "incendio") [state.fire, state.municipalities] = await Promise.all([ex.loadFire(), state.municipalities ?? ex.loadMunicipalities()]);
    if (key === "sismos") state.quakes = await ex.loadQuakes();
    if (key === "ventomar") await loadSeaWind();
    if (hm.has(key)) await hm.load(key);
  } catch (e) { console.error(e); if (key === state.extra) state.extraError = true; }
  if (key === state.extra) drawExtra();
}

function drawExtra() { drawFire(); drawQuakes(); drawFloods(); drawSeaWind(); hm.draw(); drawExtraScale(); }

function drawFire() {
  const day = state.extra === "incendio" && state.municipalities ? ex.fireAt(state.fire, cursor()) : null;
  for (const slot of slots) {
    if (!day || !onMainland(slot)) { slot.fire?.remove(); continue; }
    slot.fire ??= L.geoJSON(state.municipalities, { interactive: false, pane: "fire" });
    if (slot.fireDay !== day) {
      slot.fireDay = day;
      slot.fire.setStyle((f) => {
        const color = ex.FIRE[day.values.get(f.properties.code) - 1]?.[1];
        return { fillColor: color ?? "#0B1216", fillOpacity: color ? 0.9 : 0, color: "#0B1216", weight: 1, opacity: 0.9 };
      });
    }
    slot.fire.addTo(slot.map);
  }
}
/** Last passes over each visible map. The arrows keep the size that EUMETSAT gives them, so the image has the size of the map on the screen. */
async function loadSeaWind() {
  await Promise.all(slots.filter((s) => s.el.clientWidth).map(async (slot) => {
    slot.seaWind ??= { region: "" };
    const { region, map } = slot, [a, b] = sat.bounds(region).map((p) => map.latLngToLayerPoint(p));
    const wind = await sw.load(region, Math.min(1600, Math.max(400, Math.round((b.x - a.x) / unit() / 100) * 100)), now());
    if (slot.region === region) slot.seaWind = { region, wind };
  }));
}
/** "Passagens de hoje, entre as 08:54 e as 14:15" */
function passes({ from, to }) {
  const [a, b] = [from, to].map((t) => m.plainClock(t, now())), [day, ...hour] = a.split(" "), same = b.startsWith(`${day} `);
  return same ? `Passagens de ${day}, entre ${hour.join(" ").replace(/^à/, "a")} e ${b.slice(day.length + 1).replace(/^à/, "a")}` : `Passagens entre ${a} e ${b}`;
}
function drawSeaWind() {
  // Another region was chosen: its image is asked for once
  const missing = state.extra === "ventomar" ? slots.filter((s) => s.el.clientWidth && s.seaWind && s.seaWind.region !== s.region) : [];
  if (missing.length) { missing.forEach((s) => { s.seaWind = null; }); loadSeaWind().then(() => { drawSeaWind(); drawExtraScale(); }, (e) => { console.error(e); state.extraError = true; drawExtraScale(); }); }
  for (const slot of slots) {
    const wind = state.extra === "ventomar" && slot.seaWind?.region === slot.region ? slot.seaWind.wind : null;
    if (slot.layers.seaWind?.canvas === wind?.canvas) continue;
    dropLayer(slot, "seaWind");
    if (!wind) continue;
    wind.canvas.setAttribute("aria-hidden", "true");
    slot.layers.seaWind = { canvas: wind.canvas, overlay: L.svgOverlay(wind.canvas, sat.bounds(slot.region), { className: "seawind", pane: "plates" }).addTo(slot.map) };
  }
}
/** Name and class of the municipality under the pointer. */
function drawFireHere() {
  const el = $("firehere"), day = ex.fireAt(state.fire, cursor());
  if (!el || !day || !state.fireAt || !state.municipalities) return;
  const code = m.areaAt(state.fireAt, state.municipalities.features, true), v = day.values.get(code);
  el.textContent = v ? `${state.towns.find((t) => t.code === code)?.name ?? code}: ${ex.FIRE[v - 1][0].toLowerCase()}` : "Passe ou toque num município para ver a classe";
}

const PLATES = [["Placa Euroasiática", 40.9, -17.5], ["Placa Africana", 34.4, -20.5], ["Placa Norte-americana", 38.2, -32.7]];
function plateLayer(names) {
  const lines = state.lines.plates.flatMap((p) => p.lines), style = { pane: "plates", interactive: false };
  return L.layerGroup([L.polyline(lines, { ...style, color: "#0B1216", weight: 5, opacity: 0.6 }), L.polyline(lines, { ...style, color: "#EBDDC5", weight: 2 }),
    ...(names ? PLATES.map(([name, lat, lon]) => L.marker([lat, lon], { ...style, keyboard: false, icon: L.divIcon({ className: "country plate", iconSize: [0, 0], html: `<span>${name}</span>` }) })) : [])]);
}

function drawQuakes() {
  const list = state.extra === "sismos" && state.quakes ? ex.recentQuakes(state.quakes, now(), state.minMag).reverse() : []; // small ones on top
  for (const slot of slots) {
    if (state.extra === "sismos" && state.lines) { slot.plates ??= plateLayer(slot === slots[0]); slot.plates.addTo(slot.map); } else slot.plates?.remove();
    slot.quakes ??= L.layerGroup().addTo(slot.map);
    slot.quakes.clearLayers();
    if (!slot.region) continue;
    const extent = L.latLngBounds(sat.bounds(slot.region));
    for (const q of list) {
      if (!extent.contains([q.lat, q.lon])) continue;
      L.circleMarker([q.lat, q.lon], { radius: ex.quakeRadius(q.mag) * (slot === slots[0] ? 1 : 0.7) * unit(), color: q.felt ? "#fff" : "#C8FFEC", weight: q.felt ? 2.5 : 0.75, fillColor: ex.quakeColor(q, now()), fillOpacity: q.felt ? 0.85 : 0.55, bubblingMouseEvents: true })
        .bindTooltip(`${quakeText(q)}${q.depth === null ? "" : `<br>Profundidade: ${fmt(q.depth, 0)} km`}${q.felt ? `<br>Sentido${q.degree ? `, intensidade ${esc(q.degree)}` : ""}${q.place ? `, ${esc(q.place)}` : ""}` : ""}`).addTo(slot.quakes);
    }
  }
}
const quakeText = (q) => `<strong>${q.mag === null ? "Magnitude por determinar" : `Magnitude ${fmt(q.mag)}`}</strong>, ${m.local(q.t).date.slice(5).split("-").reverse().join("/")} às ${m.clock(q.t)}, ${esc(q.region ?? "")}`;

/** The service draws a picture of what is on screen, so it is asked again when the map moves. */
function drawFloods() {
  const { map, el } = slots[0], on = state.extra === "inundacao", old = slots[0].floods ?? [];
  const view = map.getBounds(), key = on && el.clientWidth ? view.toBBoxString() : "";
  if (slots[0].floodKey === key) return;
  slots[0].floodKey = key;
  if (!key) { old.forEach((o) => o.remove()); slots[0].floods = []; return; }
  const a = L.CRS.EPSG3857.project(view.getSouthWest()), b = L.CRS.EPSG3857.project(view.getNorthEast());
  const size = map.getSize().multiplyBy(Math.min(2, devicePixelRatio || 1));
  const wanted = ex.FLOODS.filter((f) => view.intersects(f.bounds)), token = {};
  slots[0].floodToken = token;
  state.floodsLeft = wanted.length;
  state.extraError = false;
  if (!wanted.length) old.forEach((o) => o.remove());
  slots[0].floods = wanted.map((f) => {
    const layer = L.imageOverlay(ex.floodUrl(f, [a.x, a.y, b.x, b.y], [size.x, size.y]), view, { className: "floods", alt: "", pane: "floods" });
    const done = (failed) => { // the previous picture stays until the new one arrives
      old.forEach((o) => o.remove());
      if (slots[0].floodToken !== token) return;
      state.floodsLeft--;
      if (failed) { state.extraError = true; slots[0].floodKey = "failed"; } // asked again at the next refresh
      drawExtraScale();
    };
    layer.on("load", () => done(false)).on("error", () => done(true));
    return layer.addTo(map);
  });
  slots[0].floods.push(...old.filter((o) => map.hasLayer(o)));
  drawExtraScale();
}

/** Write one legend. It keeps the open or closed state that the person chose. */
function setLegend(id, title, body = "") {
  const el = $(id), html = title + body, fresh = el.hidden && title;
  el.hidden = !title;
  if (!title && el.dataset.auto) { delete el.dataset.auto; el.open = true; }
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.querySelector("summary").innerHTML = title;
    el.querySelector(".body").innerHTML = body;
  }
  $("legends").hidden = [...document.querySelectorAll(".scalebox")].every((x) => x.hidden);
  $("clearlayers").hidden = !(state.forecast || state.radar || state.estimate || !state.auto.dots || (state.extra && !state.auto.extra) || (state.isobars && !state.autoIsobars) || (state.fronts && !state.autoFronts));
  // Without room for all, the new legend stays open and the others keep their titles
  if (fresh && !small() && $("scales").scrollHeight > $("scales").clientHeight + 4)
    for (const other of LEGENDS) if (other !== id && !$(other).hidden && $(other).open) { $(other).dataset.auto = "1"; $(other).open = false; }
}
/** Back to the layers that go with the open tab, at the present time. */
function clearLayers() {
  stop();
  const [dots, extra] = TAB_LAYERS[state.tab]?.() ?? [DOTS_START(), ""], sea = state.main === "n";
  Object.assign(state, { forecast: "", radar: false, estimate: false, isobars: sea, autoIsobars: sea, fronts: sea, autoFronts: sea, extra, net: "I", auto: { dots: true, extra: true } });
  $("forecast").value = ""; $("dots").value = dots;
  setTime(null); setVariable(); loadForecast(); loadFronts(); loadRadar(); loadExtra(); drawCivil(); drawFields();
  $("said").textContent = "Camadas limpas";
}
const ramp = (list, kind = "") => `<div class="ramp ${kind}">${list.map(([c, text]) => `<span style="--c:${c}">${text}</span>`).join("")}</div>`;
const LEGENDS = ["extrascale", "radarscale", "frontscale", "fscale", "scale"];
function saveLegends() {
  const closed = LEGENDS.filter((id) => !$(id).open && !$(id).dataset.auto);
  if ($("legends").classList.contains("closed")) closed.push("all");
  try { localStorage.setItem("legends", closed.join()); } catch { /* kept for this visit only */ }
}
function foldLegends(closed) {
  $("legends").classList.toggle("closed", closed);
  $("legendtoggle").setAttribute("aria-expanded", String(!closed));
  $("legendtoggle").textContent = closed ? "Legenda e opções" : "Reduzir legenda";
}

/** Circles of the map, at their real size, for the magnitudes of the scale. */
function quakeSizes() {
  const k = unit(), mags = [1, 2, 3, 4, 5, 6], h = 54, width = 278;
  return `<svg class="sizes" viewBox="0 0 ${width} 72" style="width:${width * k}px" role="img" aria-label="Tamanho dos círculos para as magnitudes 1 a 6">${mags.map((v, i) => {
    const r = ex.quakeRadius(v), x = [8, 42, 80, 123, 174, 234][i];
    return `<circle cx="${x}" cy="${h - r}" r="${r.toFixed(1)}" fill="#2BB58C" fill-opacity=".55" stroke="#C8FFEC"/><text x="${x}" y="69" text-anchor="middle">${v}</text>`; }).join("")}</svg>`;
}

function drawExtraScale() {
  const sea = state.extra === "ventomar" && slots[0].seaWind?.region === slots[0].region ? slots[0].seaWind.wind : null;
  setNote("seawind", state.extra !== "ventomar" ? "" : sea ? `Vento no mar: p${passes(sea).slice(1)}` : state.extraError ? "Vento no mar indisponível. Nova tentativa em breve" : slots[0].seaWind?.wind === null ? "Vento no mar: sem passagens nas últimas 24 h" : "A carregar o vento no mar…", !sea && !state.extraError);
  const key = state.extra, failed = state.extraError ? "<small>Dados indisponíveis. Nova tentativa em breve</small>" : "";
  if (!key) { setLegend("extrascale", ""); return; }
  if (hm.has(key)) { setLegend("extrascale", ...hm.legend(key, failed)); hm.here(state.groundAt); return; }
  if (key === "incendio") {
    const day = ex.fireAt(state.fire, cursor()), l = m.local(cursor());
    setLegend("extrascale", `Perigo de incêndio rural, ${l.week} ${l.day}`, (failed || (!state.fire ? "<small>A carregar…</small>" : !day ? "<small>Sem previsão para este dia</small>"
      : `${ramp(ex.FIRE.map(([name, c]) => [c, name]), "words")}<small id="firehere">Passe ou toque num município para ver a classe</small>`)) + "<small>Fonte: IPMA. Só continente, cores não oficiais</small>");
  } else if (key === "sismos") {
    const extent = L.latLngBounds(sat.bounds(state.main)), list = ex.recentQuakes(state.quakes ?? [], now(), state.minMag).filter((q) => extent.contains([q.lat, q.lon]));
    const week = list.filter((q) => now() - q.t < 168 * m.HOUR), top = week.at(-1), felt = list.filter((q) => q.felt).sort((a, b) => b.t - a.t)[0];
    setLegend("extrascale", "Sismos, últimos 7 dias", `${state.quakes ? `<div class="chips" role="group" aria-label="Magnitude mínima">${[0, 2, 3].map((v) => `<button type="button" data-mag="${v}" aria-pressed="${v === state.minMag}">${v ? `M ≥ ${v}` : "Todos"}</button>`).join("")}</div>
      <small>${week.length} nesta vista${top?.mag != null ? `, o maior de magnitude ${fmt(top.mag)}` : ""}</small>
      <small class="head">Magnitude</small>${quakeSizes()}<small class="head">Há menos de</small>${ramp(ex.QUAKE_AGE.map(([, c, text]) => [c, text]))}
      <small class="ring">Contorno branco: sentido pela população, até 30 dias</small>
      <small>${felt ? `Último sentido: ${quakeText(felt).replace(/<[^>]+>/g, "")}` : "Nenhum sentido nesta vista em 30 dias"}</small>` : failed ? "" : "<small>A carregar…</small>"}${failed}
      <small class="plate">Limite de placas tectónicas, posição aproximada</small><small>Fontes: IPMA; Bird (2003)</small>`);
  } else if (key === "ventomar") {
    const { region, wind } = slots[0].seaWind ?? {}, mine = region === slots[0].region;
    setLegend("extrascale", "Vento no mar, km/h", `${ramp(sw.SCALE.colors.map((c, i) => [c, i ? fmt(sw.SCALE.from[i - 1]) : "0"]))}
      <small>${failed ? "" : !mine ? "A carregar…" : wind ? passes(wind) : "Sem passagens nas últimas 24 h"}</small>${failed}
      <small>Zonas sem setas: sem dados</small><small>Fonte: EUMETSAT, satélites Metop</small>`);
  } else if (key === "inundacao") {
    setLegend("extrascale", "Zonas inundáveis", `<p class="kinds"><span style="--c:#FF6FD8">Cheia com período de retorno de 100 anos</span></p><small>${state.main === "a" ? "Sem dados para os Açores" : failed ? "" : state.floodsLeft > 0 ? "A carregar…" : "Aproxime o mapa para ver o detalhe"}</small>${failed}
      <small>Não é uma previsão. Fonte: Agência Portuguesa do Ambiente</small>`);
  }
  drawFireHere();
}

// ---------------------------------------------------------------- municipality

const townNow = () => state.towns.find((t) => t.code === state.town);

async function loadTown() {
  const town = townNow();
  state.townError = false;
  drawTown();
  if (!town) return;
  try {
    const data = await tw.loadTown(town);
    if (town.code !== state.town) return;
    state.townData = data;
  } catch (e) { console.error(e); if (town.code === state.town) state.townError = !state.townData; }
  if (town.code === state.town) { drawTown(); drawSummary(); }
}
/** The series of measured values belong to a station, so the municipality points to the closest. */
function nearestStation(town) {
  const near = sr.nearest(town.at, state.stations.values());
  return near ? `<p>Valores medidos: estação <button type="button" class="link" data-station="${esc(near.station.id)}">${esc(near.station.name)}</button>, a ${fmt(near.km, 0)} km da sede</p>` : "";
}
const CHOOSE = '<p class="muted">Escolha a região, o distrito ou ilha e o município, no topo do painel.</p>';
/** The forecast is in two tabs: the weather, and the sea with the tides. */
function drawTown() {
  const town = townNow(), data = state.townData, azores = town?.areas.some((a) => m.regionOf(a) === "a") ? AZORES_TIME : "";
  $("h-town").textContent = town ? `Previsão, ${town.name}` : "Previsão por município";
  $("h-sea").textContent = town ? `Ondas e marés, ${town.name}` : "Ondas e marés por município";
  for (const [id, part] of [["townview", "weather"], ["seaview", "sea"]]) {
    const el = $(id);
    let html = CHOOSE;
    if (town && !data) html = `<p class="muted">${state.townError ? "Não foi possível ler a previsão. Nova tentativa em breve." : "A ler a previsão…"}</p>`;
    else if (town) html = azores + tw.townHtml(town, data, tw.warningsOf(town, state.warnings), m.areaName, now(), part).replace("<details>", `${part === "sea" ? tg.html(town) : nearestStation(town)}<details>`);
    if (el.dataset.html === html) continue;
    const open = el.querySelector("details")?.open;
    el.dataset.html = html;
    el.innerHTML = html;
    if (open && el.querySelector("details")) el.querySelector("details").open = true;
    const svg = el.querySelector("svg");
    if (!svg) continue;
    svg.onpointermove = (e) => {
      const box = svg.getBoundingClientRect();
      markTown(tw.chartTime(((e.clientX - box.left) / box.width) * tw.CHART_W, tw.windowOf(state.townData.times, now())));
    };
    svg.onpointerleave = () => markTown(cursor());
  }
  markTown(cursor());
}
/** Line and values for one hour: under the pointer, or the time chosen for the page. */
function markTown(t) {
  const data = state.townData;
  if (!data) return;
  for (const [id, part] of [["townview", "weather"], ["seaview", "sea"]]) {
    const el = $(id), hair = el.querySelector(".hair");
    if (!hair) continue;
    const w = tw.windowOf(data.times, now()), at = Math.max(w.from + m.HOUR, Math.ceil(t / m.HOUR) * m.HOUR), x = tw.chartX(at - m.HOUR / 2, w);
    hair.setAttribute("x1", x); hair.setAttribute("x2", x);
    hair.setAttribute("visibility", "visible");
    el.querySelector(".readout").textContent = tw.readout(data, at, part);
  }
}

// ----------------------------------------------------------------- side panel

/** Layers that go with a tab. They change only what the person did not choose in the menus. */
const DOTS_START = () => (Math.min(innerWidth, innerHeight) <= 700 && small() ? "off" : "temp");
const TAB_LAYERS = { resumo: () => [DOTS_START(), ""], avisos: () => ["off", ""], protecao: () => ["off", "ocorrencias"], tempo: () => ["temp", ""], mar: () => ["off", "caudal"] };
function openTab(id, { map = false, focus = false, show = "" } = {}) {
  state.tab = id;
  for (const name of pn.TABS) {
    const on = name === id, tab = $(`t-${name}`);
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`p-${name}`).hidden = !on;
    if (on && focus) tab.focus();
  }
  $("panes").scrollTop = 0;
  if (id === "protecao") loadCivil(true);
  if (id === "mar") { loadRivers(); loadBasins(); loadDams(); }
  if (id === "arquivo") showReady();
  if (id === "tempo") { drawList(); loadDots(); }
  if (!map || !TAB_LAYERS[id]) return;
  const [start, extra] = TAB_LAYERS[id](), dots = show || start;
  if (state.auto.dots && $("dots").value !== dots) { $("dots").value = dots; setVariable(); }
  if (state.auto.extra && state.extra !== extra) { state.extra = extra; loadExtra(); }
  drawFields();
}

/** Show the links of the pages that already have data. */
async function showReady() {
  const files = await Promise.all(["reports/index", "comparison/summary"].map((f) => sat.get(`${ARCHIVE}${f}.json`, { cache: "no-cache" }).then((r) => r.json()).catch(() => null)));
  const pages = ready(...files);
  for (const li of document.querySelectorAll("[data-ready]")) li.hidden = !pages.has(li.dataset.ready);
}

function drawSummary() {
  const el = $("summary"), towns = pl.townsOf(state.place, state.towns), mainland = towns.filter((x) => x.code < "31"), day = state.town && pn.fireText(state.fire, now(), towns);
  $("h-summary").textContent = pl.nameOf(state.place, state.towns);
  const top = state.observations && state.stations.size ? extremes(stationsHere(), now()) : null;
  el.innerHTML = pn.summaryHtml({ warnings: shown() && inPlace(shown()), at: cursor(), where: myAreas() || wide(state.main) ? "" : `, ${REGION[state.main]}`, now: now(), top, failed: state.warningsError, doubt: doubt(), silent: state.observationsError || state.stationsError, charts: top ? pn.sparks(stationsHere(), top, now()) : {}, openAt: hm.read("ocorrencias")?.dataAt, inland: state.town && !towns[0]?.sea ? towns[0]?.name : "", forecast: state.townData && tw.highlights(state.townData, now()),
    open: hm.read("ocorrencias") && !state.civilError && mainland.length ? hm.occurrencesIn(mainland) : null, fire: day });
}

/** The dots that a tab put on the map leave when a layer is chosen, and come back without it. */
function clearDots() {
  const dots = state.extra ? "off" : TAB_LAYERS[state.tab]?.()[0];
  if (state.auto.dots && dots && $("dots").value !== dots) { $("dots").value = dots; setVariable(); }
}

/** Open occurrences and fire risk. `more` also reads the earthquakes, for the open tab. */
async function loadCivil(more = false) {
  const old = now() - state.civilAt > REFRESH - 5e3;
  if (old) state.civilAt = now();
  const quakes = more && (old || !state.quakes);
  await Promise.all([
    old && hm.load("ocorrencias").then(() => { state.civilError = false; }).catch((e) => { console.error(e); state.civilError = true; }),
    old && Promise.all(Object.entries(pn.NOTICE_FILES).map(async ([r, name]) => [r, await fetch(`${ARCHIVE}notices/${name}.json`, { cache: "no-cache" }).then((x) => (x.ok ? x.json() : null)).catch(() => null) ?? state.notices?.[r] ?? null])).then((all) => { state.notices = Object.fromEntries(all); }),
    old && ex.loadFire().then((days) => { state.fire = days; }).catch(console.error),
    quakes && ex.loadQuakes().then((list) => { state.quakes = list; state.quakesError = false; }).catch((e) => { console.error(e); state.quakesError = true; })]);
  drawCivil(); drawSummary();
}
const show = (key, text = "Ver no mapa") => `<button type="button" class="link" data-layer="${key}" aria-pressed="${state.extra === key}">${state.extra === key ? "Retirar do mapa" : text}</button>`;
function drawCivil() {
  const towns = pl.townsOf(state.place, state.towns), mainland = towns.filter((x) => x.code < "31"), open = hm.read("ocorrencias"), list = open && mainland.length ? hm.occurrencesIn(mainland) : [];
  const islands = state.towns.length && !mainland.length;
  $("b-protecao").hidden = !list.length || state.civilError;
  $("b-protecao").innerHTML = `${list.length}<span class="vh"> ${list.length === 1 ? "ocorrência em aberto" : "ocorrências em aberto"}</span>`;
  $("open").innerHTML = islands ? pn.noOccurrences(state.place.region) : !open ? `<p class="muted">${state.civilError ? "Não foi possível ler as ocorrências." : "A ler as ocorrências…"}</p>`
    : `${state.civilError ? '<p class="muted">A última leitura falhou. Valores da leitura anterior.</p>' : ""}${open.dataAt && now() - open.dataAt > pn.OLD ? "<p><strong>Dados antigos.</strong> A fonte não os atualiza há mais de 3 h.</p>" : ""}${pn.openHtml(list)}<p class="muted">${open.dataAt ? `Dados de ${m.dayClock(open.dataAt)}` : `Lido ${m.dayClock(open.readAt)}`}. Só perigos naturais, no continente. Fonte: <a href="https://prociv.gov.pt/">ANEPC</a>${state.place.region ? "" : ". Açores e Madeira: sem dados públicos de ocorrências."}</p>${show("ocorrencias")}`;
  const days = ["Hoje", "Amanhã"].map((name, d) => [name, pn.fireDay(state.fire, d ? m.midnights(now())[0] + 12 * m.HOUR : now(), towns)]).filter(([, v]) => v);
  $("fire").innerHTML = (days.length ? `<ul class="facts">${days.map(([n, v]) => pn.row(n, v.value, v.note)).join("")}</ul>${!state.place.region ? `<p class="muted">Só o continente (${mainland.length} municípios). O IPMA não inclui as ilhas neste ficheiro.</p>` : ""}`
    : islands ? pn.noFireIndex(state.place.region) : `<p class="muted">${state.fire ? "Sem valor para este local." : "Sem dados."}</p>`) + (islands ? "" : show("incendio"));
  const recent = state.quakes ? ex.recentQuakes(state.quakes, now()).filter((q) => now() - q.t < 168 * m.HOUR) : [], strong = recent.filter((q) => q.mag !== null).at(-1);
  $("notices").innerHTML = state.notices === undefined ? '<p class="muted">A ler os avisos…</p>' : pn.noticesHtml(state.notices, now(), state.place.region);
  $("moredata").innerHTML = `<ul class="facts">${pn.row("Chuva e terreno", "", `Chuva prevista, chuva caída e áreas ardidas, por município. ${show("terreno")}`)}${pn.row("Sismos, 7 dias", state.quakes ? recent.length : state.quakesError ? "Indisponível" : "–", `${strong ? `Maior: magnitude ${fmt(strong.mag)}, ${m.dayClock(strong.t)}. ` : ""}${show("sismos")}`)}${
    pn.row("Área ardida, 12 meses", "", `Perímetros dos fogos com 10 ha ou mais. ${show("ardida")}`)}${pn.row("Zonas inundáveis", "", `Cheia com período de retorno de 100 anos. ${show("inundacao")}`)}${pn.row("Radão", "", `Índice de cada freguesia. Não muda com o tempo. ${show("radao")}`)}</ul>`;
}
async function loadRivers() {
  try { await hm.load("caudal"); state.riversError = false; } catch (e) { console.error(e); state.riversError = true; }
  drawRivers();
}
function drawRivers() {
  const rivers = hm.read("caudal");
  $("rivers").innerHTML = !rivers ? `<p class="muted">${state.riversError ? "Não foi possível ler os caudais." : "A ler os caudais…"}</p>` : `<ul class="facts">${rivers.map((r) => {
    const x = hz.riverAt(r, cursor());
    return x ? pn.row(esc(r.river), `${hz.flow(x.value)} m³/s`, `${esc(r.place)}: ${hz.RIVER_STATE[x.state][1]} (${hz.flow(x.usual[0])} a ${hz.flow(x.usual[1])})`) : pn.row(esc(r.river), "–", "Sem valor para este dia");
  }).join("")}</ul>${show("caudal")}<p class="muted">${myAreas() ? "A lista abrange todo o país, mas tem poucos rios: pode não incluir nenhum do local escolhido. " : ""}Caudal médio do dia escolhido, de um modelo de cerca de 5 km. Não é medição nem aviso de cheia. Fonte: <a href="https://global-flood.emergency.copernicus.eu/">GloFAS, Copernicus</a></p>`;
}

async function loadBasins() {
  const read = (url, options) => sat.get(url, options).then((r) => r.json());
  try {
    [state.basinPlaces, state.basinRain] = await Promise.all([state.basinPlaces ?? read("data/basins/places.json"),
      read(`${ARCHIVE}basins/latest.json`, { cache: "no-cache" }).then((j) => bs.parseForecast(j, now())).catch((e) => { console.error(e); return null; })]);
    state.basinsError = false;
  } catch (e) { console.error(e); state.basinsError = true; }
  drawBasins();
}
/** The basins of the place, or the three closest to rare rain. */
function drawBasins() {
  const places = state.basinPlaces;
  if (!places) { $("basins").innerHTML = `<p class="muted">${state.basinsError ? "Não foi possível ler as bacias." : "A ler as bacias…"}</p>`; return; }
  const codes = myAreas() ? pl.townsOf(state.place, state.towns).map((t) => t.code) : null, list = bs.nearest(codes, places, state.basinRain);
  $("basins").innerHTML = `${list.length ? `<ul class="facts">${list.map((x) => pn.row(`<a href="bacias.html${x.hash}">${esc(x.name)}</a>`, x.value, x.note)).join("")}</ul>`
    : `<p class="muted">Ainda sem bacias desenhadas neste local.</p>`}<p><a href="bacias.html">Ver o mapa das bacias</a></p>
    <p class="muted">${codes ? "" : `As três mais perto da chuva rara, das ${Object.values(places.basins).filter((x) => x.rare).length} com essa comparação. `}Média da chuva prevista em toda a bacia, nos próximos 5 dias. Estimativa do modelo ICON, não é um aviso de cheia.</p>`;
}

async function loadDams() {
  try { await hm.load("albufeiras"); state.damsError = false; } catch (e) { console.error(e); state.damsError = true; }
  drawDams();
}
/** The reservoirs of the place, or the largest ones. */
function drawDams() {
  const all = hm.read("albufeiras"), mine = myAreas(), few = 8;
  if (!all) { $("dams").innerHTML = `<p class="muted">${state.damsError ? "Não foi possível ler os volumes." : "A ler os volumes…"}</p>`; return; }
  const list = (mine ? all.filter((r) => mine.includes(r.area)) : all).filter((r) => r.volume !== null);
  $("dams").innerHTML = `${list.length ? `<ul class="facts">${list.slice(0, few).map((r) => pn.row(esc(r.name), ...rv.words(r))).join("")}</ul>` : '<p class="muted">Sem albufeiras com dados neste local.</p>'}${show("albufeiras")}
    <p class="muted">${list.length > few ? `As ${few} maiores de ${list.length}. ` : ""}<a href="episodios.html#albufeiras">Ver todas</a>. ${rv.METHOD} Não é um aviso de cheia. Fonte: <a href="https://snirh.apambiente.pt/">SNIRH</a></p>`;
}

async function openStation(id) {
  state.station = id;
  if (state.tab !== "tempo") openTab("tempo");
  drawDots();
  drawStation();
  $("panes").scrollTop = 0;
  $("station").scrollIntoView({ block: "nearest", behavior: "smooth" });
  if (/^[LS]|^snirh/.test(id)) loadDots();
  if (!state.observations) await loadObservations();
}

async function loadObservations() {
  try {
    state.observations = await (await sat.get(`${STATIONS}observations.json`, { cache: "no-cache" })).json();
    state.observationsError = false;
    state.series = new Map([...state.stations.keys()].map((id) => [id, m.series(state.observations, id)]));
  } catch (e) { console.error(e); state.observationsError = true; }
  drawDots();
  drawExtremes();
  drawNear();
  drawStation();
  drawList();
  render();
}

const CHARTS = {
  temp: { name: "Temperatura", unit: "°C" },
  rain: { name: "Precipitação", unit: "mm" },
  wind: { name: "Vento", unit: "km/h" },
};

function chart(rows) {
  const { name, unit } = CHARTS[state.chart];
  const W = 380, H = 150, left = 34, right = 8, top = 10, base = H - 22;
  const data = rows.map((r) => ({ t: r.t, v: r[state.chart] }));
  const known = data.filter((d) => d.v !== null);
  if (!known.length) return '<p class="muted">Sem valores nas últimas 24 h.</p>';
  let lo = Math.min(...known.map((d) => d.v)), hi = Math.max(...known.map((d) => d.v));
  if (state.chart !== "temp") lo = 0;
  const need = (hi - lo) / 4;
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => s >= need) ?? 100;
  lo = Math.floor(lo / step) * step;
  hi = Math.max(Math.ceil(hi / step) * step, lo + step * 2);
  const w = (W - left - right) / data.length;
  const x = (i) => left + (i + 0.5) * w, y = (v) => base - ((v - lo) / (hi - lo)) * (base - top);
  let grid = "";
  for (let v = lo; v <= hi + 1e-9; v += step) grid += `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}" stroke="#33444C"/><text x="${left - 5}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const hours = data.map((d, i) => (+m.clock(d.t).slice(0, 2) % 6 ? "" : `<text x="${x(i)}" y="${H - 5}" text-anchor="middle">${m.clock(d.t)}</text>`)).join("");
  let marks;
  if (state.chart === "rain") {
    marks = data.map((d, i) => (d.v ? `<rect x="${x(i) - w / 2 + 1}" width="${w - 2}" y="${y(d.v)}" height="${base - y(d.v)}" rx="1.5" fill="#6CB6E8"/>` : "")).join("");
  } else {
    let path = "", pen = false;
    data.forEach((d, i) => { if (d.v === null) pen = false; else { path += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(d.v).toFixed(1)}`; pen = true; } });
    marks = `<path d="${path}" fill="none" stroke="#8FD3E8" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  const total = known.reduce((a, d) => a + d.v, 0);
  const text = state.chart === "rain"
    ? `Total: ${fmt(total)} mm em ${known.length} h com dados`
    : `Mínimo ${fmt(Math.min(...known.map((d) => d.v)))}, máximo ${fmt(Math.max(...known.map((d) => d.v)))} ${unit}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${name} nas últimas 24 h. ${text}">${grid}${hours}${marks}<line id="hair" y1="${top}" y2="${base}" stroke="#fff" visibility="hidden"/></svg>
    <p class="readout muted" data-text="${esc(text)}">${text}</p>`;
}

/** Statistics of a station of IPMA. Its record here is recent, so an older one is offered too. */
function statsLink(s) {
  const long = sr.LONG[s.id], near = long ? null : nt.longRecord(s, [...(state.snirh?.values() ?? [])]);
  return nt.toStats(`episodios.html#estacao=${s.id}`, "Médias, extremos e valores por dia, mês e ano, desde dezembro de 2026. Pode guardá-los em Excel ou CSV",
    long ? `<a href="episodios.html#historico=ipma-${long[0]}">Série longa do IPMA, de ${long[1]} a ${long[2]}</a>` : near ? nt.longText(near, `episodios.html#historico=${near.s.id}`) : "");
}
function drawStation() {
  const el = $("station"), s = state.stations.get(state.station), other = state.snirh?.get(state.station);
  const aerodrome = state.station in mt.AERODROMES;
  el.hidden = !s && !other && !aerodrome;
  $("p-tempo").classList.toggle("sheet", !el.hidden);
  if (other) { el.innerHTML = sn.panel(other); return; }
  if (aerodrome) {
    const list = state.reports?.get(state.station), t = now();
    el.innerHTML = state.reports ? mt.panel(state.station, list, t) : `<header><h2>${mt.AERODROMES[state.station][0]}, aeródromo</h2><button type="button" class="link" data-close>Voltar às estações</button></header><p class="muted">${state.failed.has("gust") ? "Não foi possível ler os comunicados." : "A ler os comunicados…"}</p>`;
    mt.wire(el, list, t);
    return;
  }
  if (!s) return;
  const area = m.areaAt([s.lon, s.lat], state.areas.features);
  const active = (state.warnings ?? []).filter((w) => w.area === area && m.stateAt(w, now()) === "on");
  const approx = ["MCN", "MCS", "MRM"].includes(area) ? " (área aproximada)" : "";
  const warned = !state.warnings ? "Avisos indisponíveis" : active.length
    ? active.map((w) => `<span class="chip on ${w.level}">${esc(m.typeName(w.type))}, ${m.LEVEL_NAME[w.level]}</span>`).join(" ")
    : doubt() ? "avisos por confirmar" : "sem avisos em vigor agora";
  const o = state.observations;
  const rows = o ? m.series(o, s.id) : null, rain24 = rows && rainOf(rows, now());
  el.innerHTML = `<header><h2>${esc(s.name)}</h2><button type="button" class="link" data-close>Voltar às estações</button></header>
    <p class="muted">Observação: ${m.fullClock(s.t)}</p>
    <dl><div><dt>Temperatura</dt><dd>${s.temp === null ? "sem dados" : `${fmt(s.temp)} °C${tr.html(rows, "temp", now())}`}</dd></div><div><dt>Humidade</dt><dd>${s.hum === null ? "sem dados" : `${fmt(s.hum, 0)} %`}</dd></div>
    <div><dt>Vento médio</dt><dd>${s.wind === null ? "sem dados" : `${fmt(s.wind, 0)} km/h ${m.windDir(s.dir)}${tr.html(rows, "wind", now())}`}</dd></div><div><dt>Chuva na hora</dt><dd>${s.rain === null ? "sem dados" : `${fmt(s.rain)} mm`}</dd></div></dl>
    ${s.press === null ? "" : `<p>Pressão: <strong>${fmt(s.press)} hPa</strong> ${tr.html(rows, "press", now())}</p>`}
    ${state.observations ? `<p>Chuva em 24 h: ${!rain24 ? "sem dados" : rain24.least ? `pelo menos ${fmt(rain24.value)} mm, com dados de ${rain24.hours} h` : `${fmt(rain24.value)} mm`}</p>` : ""}
    ${state.sums?.size ? `<p>${Object.entries(rs.DAYS).map(([k, n]) => `Chuva em ${n} dias: ${rs.sumText(state.sums.get(s.id)?.[k])}`).join("<br>")}</p>` : ""}
    <p>${esc(m.areaName(area))}${approx}: ${warned}</p>
    ${statsLink(s)}
    <div class="tabs" role="group" aria-label="Variável do gráfico">${Object.entries(CHARTS).map(([k, c]) => `<button type="button" data-chart="${k}" aria-pressed="${k === state.chart}">${c.name}</button>`).join("")}</div>
    ${sr.tabs(s.id)}
    ${sr.active() ? sr.html(s, state.chart) : rows ? chart(rows) : `<p class="muted">${state.observationsError ? "Não foi possível ler as últimas 24 h." : "A ler as últimas 24 h…"}</p>`}`;
  if (sr.active()) { sr.wire(el, state.chart); return; }
  const svg = el.querySelector("svg");
  if (!svg) return;
  const out = el.querySelector(".readout"), hair = svg.querySelector("#hair");
  svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect(), left = 34, w = (380 - left - 8) / rows.length;
    const i = Math.min(rows.length - 1, Math.max(0, Math.floor((((e.clientX - box.left) / box.width) * 380 - left) / w)));
    const v = rows[i][state.chart], c = CHARTS[state.chart];
    hair.setAttribute("x1", left + (i + 0.5) * w); hair.setAttribute("x2", left + (i + 0.5) * w);
    hair.setAttribute("visibility", "visible");
    out.textContent = `${m.dayClock(rows[i].t)}: ${v === null ? "sem dados" : `${fmt(v)} ${c.unit}`}`;
  };
  svg.onpointerleave = () => { hair.setAttribute("visibility", "hidden"); out.textContent = out.dataset.text; };
}

// --------------------------------------------------------------- time and play

function render() {
  // Lists are rebuilt, so keyboard focus and scroll position are put back.
  const f = document.activeElement, data = f?.dataset ?? {};
  const key = ["area", "group", "chart", "region", "station"].find((k) => data[k]);
  const value = key && data[key], scroll = $("rows").scrollTop;
  drawHeadline(); drawAreas(); drawImageTime(); drawWarnings(); drawTimeline(); drawTown(); drawSummary();
  if (state.tab === "mar") { drawRivers(); drawBasins(); drawDams(); }
  $("rows").scrollTop = scroll;
  if (key && !f.isConnected) document.querySelector(`[data-${key}="${CSS.escape(value)}"]`)?.focus({ preventScroll: true });
}

function setTime(t) {
  state.t = t;
  drawImages();
  drawForecast();
  drawFronts();
  drawRadar();
  drawFire(); hm.draw(); drawExtraScale();
  drawDots();
  render();
}

// Two animations: the images of the past 3 h, and the forecast.
const PLAY = { playpast: ["Últimas 3 h", "Animar: Últimas 3 h de satélite e radar"], play: ["Próximos 3 dias", "Animar: Próximos 3 dias de previsão"] };
function playLabel() {
  for (const [id, [text, name]] of Object.entries(PLAY)) {
    $(id).textContent = text;
    $(id).setAttribute("aria-label", name);
    $(id).setAttribute("aria-pressed", "false");
  }
  $("playpast").disabled = Boolean(sat.PRODUCTS[state.product].daily) || (state.latest !== null && sat.frames(state.product, now(), state.latest).length < 2);
}
/** On a phone the buttons, and the time are right below the map, to be seen with it. */
function placePlay() {
  if (small()) {
    if ($("slider").parentElement !== $("quick")) $("quick").append($("cursor"), $("slider"));
    if ($("plays").nextElementSibling !== $("quick")) $("quick").before($("plays"));
    return;
  }
  if ($("slider").parentElement === $("quick")) { document.querySelector(".bar .hint").before($("cursor")); $("ticks").after($("slider")); $("imagetime").before($("legends")); }
  if ($("plays").nextElementSibling !== $("cursor")) $("cursor").before($("plays"));
}
let run = 0; // identifies the animation in progress; a new one stops the old
function stop() {
  run++;
  state.playing = false;
  playLabel();
  setNote();
}
async function play(future) {
  const again = state.playing && state.playingAhead === future;
  if (again) { stop(); setTime(state.t); return; } // the map stays at the time it had
  if (state.playing) { stop(); setTime(null); }
  if ( (state.latest === null && !future)) return;
  if (future && !state.forecast && !state.isobars && !state.fronts) {
    state.forecast = "rain";
    loadForecast();
    notice("A mostrar a previsão de chuva. Pode escolher outra em Previsão.");
  }
  const id = ++run, button = $(future ? "play" : "playpast");
  state.playing = true;
  state.playingAhead = future;
  setNote();
  button.removeAttribute("aria-label");
  button.setAttribute("aria-pressed", "true");
  button.textContent = "A carregar…";
  const start = now(), steps = future ? fc.steps(start) : sat.frames(state.product, start, state.latest);
  const rain = future && state.forecast === "rain", set = fc.LAYERS[state.forecast]?.source === "dwd" ? fc.LAYERS[state.forecast].set : state.forecast === "gusts" ? "wind" : "";
  const jobs = !future ? [] : [...new Set(steps.flatMap(fc.around))].flatMap((t) => [set && [set, state.main, t], (state.isobars || state.fronts) && ["pressure", "", t]].filter(Boolean));
  const urls = !future ? steps.map((t) => sat.frameUrl(state.product, state.main, t)) : rain ? steps.map((t) => fc.rainUrl(state.main, t)) : [];
  let loaded = 0;
  const progress = () => { loaded++; if (id === run && button.textContent !== "Parar") button.textContent = `A carregar, ${Math.round((loaded / (urls.length + jobs.length)) * 100)} %`; };
  let ok = new Set(), finished = false;
  const all = Promise.all([future ? fc.keepRain(urls, progress) : sat.preload(urls, progress), fc.preloadFields(jobs, progress)]).then(([list]) => { ok = new Set(list); finished = true; });
  if (rain) all.then(() => id === run && fc.keepRain(slots.slice(1).filter((s) => s.el.clientWidth).flatMap((s) => steps.map((t) => fc.rainUrl(s.region, t)))));
  const box = sat.mapBox(state.main), radar = !future && state.radar && radarOn(slots[0]) ? state.radarFrames ?? [] : [];
  const pictures = !future && state.radar && state.islandsShown ? islandsOnScreen() : [];
  // The frames in the insets are drawn when they arrive.
  const islands = pictures.map((kind) => isl.images.all(kind, steps, start).catch(console.error));
  await Promise.all(islands.filter((_, i) => isl.radarsIn(state.main).includes(pictures[i])));
  await Promise.all(radar.filter((f) => f.t > start - 3.5 * m.HOUR).map((f) => rd.load(f, state.main, sat.bounds(state.main), box.width, box.height).catch(console.error)));
  if (!future) await all;
  // The forecast moves hour by hour and starts with the first 12 h, while the rest arrives.
  const times = future ? Array.from({ length: 73 }, (_, h) => start + h * m.HOUR) : steps;
  const ready = (t) => (!future ? ok.has(sat.frameUrl(state.product, state.main, t))
    : (!rain || sat.has(fc.rainUrl(state.main, t))) && (!set || fc.around(t).every((x) => fc.readyField(set, state.main, x))) && (!state.isobars || fc.pressureAt(t)));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  while (id === run && !finished && !times.slice(0, 13).every(ready)) await wait(100);
  if (id !== run) return;
  if (finished && times.filter(ready).length < 2) { stop(); if (future) notice("Não foi possível carregar a previsão. Tente mais tarde."); else { state.imageError = true; drawImageTime(); } return; }
  button.textContent = "Parar";
  for (let i = 0; id === run; i = (i + 1) % times.length) {
    while (id === run && !finished && !ready(times[i])) await wait(100);
    if (id !== run) return;
    if (!ready(times[i])) { await wait(0); continue; } // missing at the source
    setTime(times[i]);
    await wait(i === times.length - 1 ? 1200 : future ? 200 : 300);
  }
}

// -------------------------------------------------------------------- loading

async function loadWarnings() {
  try {
    const answer = await sat.get(`${IPMA}forecast/warnings/warnings_www.json`, { cache: "no-cache" }), payload = await answer.json();
    state.warnings = m.parseWarnings(payload);
    state.warningsFile = m.aboutFile(payload, answer.headers.get("last-modified"), now());
    state.readAt = now();
    state.warningsError = false;
  } catch (e) { console.error(e); state.warningsError = true; }
  render();
  drawNear();
  drawStation();
}
async function loadStations() {
  try {
    state.stations = m.parseStations(await (await sat.get(`${STATIONS}obs-surface.geojson`, { cache: "no-cache" })).json());
    state.stationsError = false;
    state.areaStations = new Map();
    for (const s of state.stations.values()) {
      const area = m.areaAt([s.lon, s.lat], state.areas.features);
      state.areaStations.set(area, [...(state.areaStations.get(area) ?? []), s]);
    }
  } catch (e) { console.error(e); state.stationsError = true; }
  drawDots(); drawHeadline(); drawStation(); drawList();
}
async function loadImage() {
  const product = state.product;
  try {
    const t = await sat.newest(product);
    if (product !== state.product) return;
    state.latest = t;
    state.imageError = false;
    if (!state.playing) playLabel();
    drawImages();
  } catch (e) { console.error(e); if (product === state.product && state.latest === null) state.imageError = true; }
  drawImageTime();
}
let last = 0;
async function refresh() {
  last = now();
  loadImage();
  loadChanges();
  if (state.forecast || state.isobars || state.fronts) loadForecast();
  if (state.radar) loadRadar();
  if (state.fronts) loadFronts();
  if (state.extra) loadExtra();
  loadDots();
  if (state.town) loadTown();
  loadCivil(state.tab === "protecao");
  if (state.tab === "mar") { loadRivers(); loadBasins(); loadDams(); }
  await Promise.all([loadWarnings(), loadStations()]);
  loadObservations(); // after the stations, which it needs
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => { $("notice").hidden = true; }, 8000);
}

async function share() {
  const areas = selectedAreas();
  const url = `${location.origin}${location.pathname}#${m.toLink({ main: state.main, product: state.product, dots: dotsField(), all: state.net === "T" && $("dots").value !== "off",
    area: areas.length === 1 ? areas[0] : null, station: state.station,
    forecast: state.forecast, warned: state.warned, isobars: state.isobars, fronts: state.fronts, estimate: state.estimate, radar: state.radar, extra: state.extra, town: state.town, tab: state.tab, t: state.playing ? null : state.t })}`;
  if (navigator.share && L.Browser.mobile) {
    try { await navigator.share({ title: document.title, url }); } catch { /* closed by the person */ }
    return;
  }
  try { await navigator.clipboard.writeText(url); notice("Ligação copiada. Abre esta vista com os dados disponíveis no momento da abertura."); }
  catch { prompt("Copie a ligação:", url); }
}

/** A link says what to show; it never changes the saved place. */
function openLink() {
  const link = m.fromLink(location.hash, sat.PRODUCTS, now(), fc.LAYERS, EXTRAS, pn.TABS);
  if (!Object.keys(link).length) return;
  if (link.main) state.main = link.main;
  if (link.product) { state.product = link.product; $("layer").value = link.product; }
  if (link.dots) { const { variable, net } = nt.ofField(link.dots); $("dots").value = variable; state.net = link.all && nt.has(variable, "T") ? "T" : net; state.auto.dots = false; }
  if (link.area) state.selected = { area: link.area };
  if (link.station) state.station = link.station;
  if (link.forecast) state.forecast = link.forecast;
  if (link.warned === false) state.warned = false;
  if (link.isobars) state.isobars = true;
  if (link.fronts) state.fronts = true;
  if (link.estimate && !link.forecast) state.estimate = true;
  if (link.radar) state.radar = true;
  if (link.extra) { state.extra = link.extra; state.auto.extra = false; }
  if (link.town) state.place = pl.ofTown(link.town, state.towns) ?? state.place;
  if (link.tab) state.tab = link.tab; else if (link.station) state.tab = "tempo"; else if (link.area) state.tab = "avisos";
  if (link.t) state.t = link.t;
  if (link.expired) notice("A hora desta ligação já não está disponível. A página mostra o momento atual.");
}

/** Selectors that have something on the map are highlighted. */
function drawFields() {
  for (const el of document.querySelectorAll(".pick")) el.classList.toggle("on", !["", "off"].includes(el.querySelector("select").value));
}

function listen() {
  $("layer").innerHTML = Object.entries(sat.PRODUCTS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join("");
  $("forecast").insertAdjacentHTML("beforeend", Object.entries(fc.LAYERS).map(([k, l]) => `<option value="${k}">${m.typeName(l.short ?? l.name)}</option>`).join(""));
  $("forecast").onchange = (e) => {
    stop(); state.forecast = e.target.value;
    if (state.forecast && state.estimate) { state.estimate = false; drawDots(); } // one coloured map at a time
    loadForecast(); drawRadar();
  };
  $("extra").insertAdjacentHTML("beforeend", Object.entries(EXTRA_GROUPS).map(([group, keys]) => `<optgroup label="${group}">${keys.map((k) => `<option value="${k}">${EXTRAS[k]}</option>`).join("")}</optgroup>`).join(""));
  $("extra").onchange = (e) => { state.extra = e.target.value; state.auto.extra = !state.extra; clearDots(); loadExtra(); drawCivil(); };
  $("region3").onchange = (e) => setPlace({ region: e.target.value });
  $("group").onchange = (e) => setPlace({ ...state.place, group: e.target.value, town: "" });
  $("town").onchange = (e) => setPlace({ ...state.place, town: e.target.value });
  $("tabs").onkeydown = (e) => {
    const i = pn.TABS.indexOf(state.tab), n = pn.TABS.length, next = { ArrowRight: (i + 1) % n, ArrowDown: (i + 1) % n, ArrowLeft: (i + n - 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    openTab(pn.TABS[next], { map: true, focus: true });
  };
  document.addEventListener("toggle", (e) => { if (e.target.id === "others") state.others = e.target.open; }, true);
  document.addEventListener("change", drawFields);
  $("rows").addEventListener("scroll", moreRows, { passive: true });
  let saved = "";
  try { saved = localStorage.getItem("legends") ?? ""; } catch { /* storage blocked */ }
  for (const id of LEGENDS) { $(id).open = !saved.split(",").includes(id); $(id).addEventListener("toggle", () => { if ($(id).open) delete $(id).dataset.auto; saveLegends(); }); }
  foldLegends(saved ? saved.split(",").includes("all") : true); // title and colours only
  $("layersbtn").onclick = () => $("layersbtn").setAttribute("aria-expanded", String($("layersbtn").getAttribute("aria-expanded") !== "true"));
  // Folded, the title of a legend opens them all: closing its colours is not what is asked
  $("scales").addEventListener("click", (e) => { if (e.target.closest("summary") && $("legends").classList.contains("closed")) { e.preventDefault(); foldLegends(false); saveLegends(); } });
  $("legendtoggle").onclick = () => { foldLegends(!$("legends").classList.contains("closed")); saveLegends(); };
  $("showwarnings").onclick = () => { state.warned = !state.warned; drawAreas(); };
  $("isobars").onclick = () => { stop(); state.isobars = !state.isobars; state.autoIsobars = false; loadForecast(); };
  $("fronts").onclick = () => { state.fronts = !state.fronts; state.autoFronts = false; stop(); loadFronts(); drawInfo(); };
  $("radar").onclick = () => { stop(); state.radar = !state.radar; if (state.radar && state.t > now()) setTime(null); loadRadar(); drawInfo(); };
  $("layer").onchange = (e) => { stop(); if (isPast()) state.t = null; state.product = e.target.value; playLabel(); state.latest = null; state.imageError = false; drawInfo(); drawDots(); render(); loadImage(); };
  $("clearlayers").onclick = clearLayers;
  $("share").onclick = share;
  $("about").onclick = () => { $("info").hidden = !$("info").hidden; $("about").setAttribute("aria-expanded", String(!$("info").hidden)); };
  $("play").onclick = () => play(true);
  $("playpast").onclick = () => play(false);
  $("dots").value = DOTS_START();
  $("dots").onchange = () => { state.auto.dots = false; setVariable(); };
  $("find").oninput = () => { state.listAll = false; drawList(); };
  $("now").onclick = () => { stop(); setTime(null); };
  // The arrow keys go hour by hour; the step of the slider itself is 13 minutes.
  $("slider").onkeydown = (e) => {
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!way || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    stop();
    const t = cursor() / m.HOUR, next = (way > 0 ? Math.floor(t + 0.001) + 1 : Math.ceil(t - 0.001) - 1) * m.HOUR;
    setTime(Math.min(now() + m.FUTURE_H * m.HOUR, Math.max(now() - m.PAST_H * m.HOUR, next)));
    e.target.value = m.toPos(cursor(), now());
  };
  $("slider").oninput = (e) => {
    stop();
    const p = +e.target.value;
    setTime(Math.abs(p - m.NOW_POS) < 0.5 ? null : m.toTime(p, now()));
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.region) showRegion(b.dataset.region);
    if ("warned" in b.dataset) { $("showwarnings").click(); $("showwarnings").focus(); return; }
    if (b.dataset.goto) { stop(); setTime(b.dataset.goto === "now" ? null : +b.dataset.goto); }
    if (b.dataset.mag) { state.minMag = +b.dataset.mag; drawQuakes(); drawExtraScale(); document.querySelector(`[data-mag="${state.minMag}"]`)?.focus(); }
    if (b.dataset.dust) { hm.setField(b.dataset.dust); hm.draw(); drawExtraScale(); document.querySelector(`[data-dust="${b.dataset.dust}"]`)?.focus(); }
    if (b.dataset.view) { showRegion(b.dataset.view); document.querySelector("[data-view]").focus({ preventScroll: true }); }
    if (b.dataset.same) { if (!state.openRows.delete(b.dataset.same)) state.openRows.add(b.dataset.same); drawTimeline(); $("rows").querySelector(`[data-same="${CSS.escape(b.dataset.same)}"]`)?.focus({ preventScroll: true }); }
    if (b.dataset.area) {
      select({ area: b.dataset.area });
      if (state.selected) { openTab("avisos"); if (small()) $("h-warnings").scrollIntoView({ block: "start" }); }
    }
    if (b.dataset.group) select({ group: b.dataset.group });
    if (b.dataset.tab) openTab(b.dataset.tab, { map: true, show: b.dataset.dots });
    if (b.dataset.layer) {
      state.extra = state.extra === b.dataset.layer ? "" : b.dataset.layer; state.auto.extra = !state.extra; clearDots();
      loadExtra(); drawCivil(); drawRivers(); drawBasins(); drawDams();
      document.querySelector(`#panes [data-layer="${b.dataset.layer}"]`)?.focus({ preventScroll: true });
    }
    if (b.dataset.station) { openStation(b.dataset.station); $("station").focus({ preventScroll: true }); }
    if (b.id === "particles") { state.particles = !state.particles; particles.move(state.particles); drawForecastScale(); }
    if (b.id === "estimate") { state.estimate = !state.estimate; if (state.estimate && state.forecast) { state.forecast = $("forecast").value = ""; loadForecast(); drawFields(); } loadEstimate(); drawInfo(); }
    if (b.dataset.net) { state.auto.dots = false; setNet(b.dataset.net); }
    if (b.dataset.listnet) { state.listNet = b.dataset.listnet; state.listAll = false; drawList(); document.querySelector(`[data-listnet="${state.listNet}"]`).focus(); }
    if (b.id === "listall") { state.listAll = !state.listAll; drawList(); $("listall").focus(); }
    if (b.id === "oldstations") { state.oldStations = !state.oldStations; drawDots(); }
    if (b.id === "spain") { state.spain = !state.spain; loadDots(); }
    if (b.id === "nearall") { state.nearAll = !state.nearAll; drawNear(); $("nearall").focus(); }
    if (b.id === "top3") { state.top3 = !state.top3; drawExtremes(); $("top3").focus(); }
    if ("clear" in b.dataset) { state.selected = null; render(); }
    if ("close" in b.dataset) { state.station = null; drawStation(); drawDots(); $("h-stations").focus({ preventScroll: true }); }
    if (b.dataset.chart) { state.chart = b.dataset.chart; drawStation(); document.querySelector(`[data-chart=${state.chart}]`)?.focus(); }
  });
  let resized = 0; // the maps follow their own size; marks and lists follow the window
  addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { placePlay(); drawDots(); drawQuakes(); render(); }, 200); });
  setInterval(() => { if (state.t === null) { drawForecast(); drawFronts(); drawRadar(); render(); } }, 60e3);
  setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && now() - last > REFRESH) refresh(); });
}

/** The place of the last visit. Before there was one, the page kept an area and a municipality. */
function savedPlace() {
  try {
    const saved = localStorage.getItem("place");
    if (saved) return pl.clean(JSON.parse(saved), state.towns);
    return pl.ofTown(localStorage.getItem("town"), state.towns) ?? pl.ofArea(localStorage.getItem("zone"), state.towns) ?? pl.NONE;
  } catch { return pl.NONE; } // storage blocked
}

listen();
keepLettering($("panes"));
addEventListener("hashchange", () => { if (location.hash.includes("=")) location.reload(); }); // another shared link in the same tab
sr.setup({ archive: ARCHIVE, redraw: drawStation });
tg.setup({ redraw: drawTown });
hm.setup({ archive: ARCHIVE, slots, state, cursor, now, isWide: wide, small, reload: loadExtra });
[state.areas, state.towns] = await Promise.all([sat.get("data/areas.json").then((r) => r.json()), tw.loadTowns().catch((e) => { console.error(e); state.townsError = true; return []; })]);
state.place = savedPlace();
// Only for the search and the list of stations, which work without it
sat.get("data/places.json").then((r) => r.json()).then((p) => { state.places = p; drawList(); }).catch((e) => console.error(e));
if (small()) state.main = "c"; // the whole country would be a strip beside the ocean
openLink();
placePlay();
playLabel();
drawInfo();
createMaps();
setPlace(state.place, { save: false, move: false });
openTab(state.tab, { map: state.tab !== "resumo" });
particles.move(state.particles);
render();
drawFields();
refresh();
if (state.estimate) loadEstimate();
st.loadStations(ARCHIVE).then((list) => { state.silent = st.silent(list); drawDots(); }).catch(console.error);
ex.loadLines().then((lines) => { state.lines = lines; slots.forEach(drawLines); drawQuakes(); }).catch(console.error);
