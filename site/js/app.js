import * as L from "../vendor/leaflet/leaflet.js";
import * as m from "./model.js";
import * as sat from "./satellite.js";
import * as measured from "./measured.js";
import { extremes, rainTotal } from "./extremes.js";

const IPMA = "https://api.ipma.pt/open-data/";
const STATIONS = `${IPMA}observation/meteorology/stations/`;
const ARCHIVE = "https://raw.githubusercontent.com/PedroMMGoncalves/pt-meteo-watch/main/data/";
const REFRESH = 5 * 60e3;
const REGION = { p: "Tudo", c: "Continente", a: "Açores", m: "Madeira" };
const FIT = { p: [[32.3, -31.4], [42.3, -6.1]], c: [[36.85, -9.6], [42.25, -6.1]], a: [[36.8, -31.5], [39.9, -24.8]], m: [[32.35, -17.35], [33.2, -16.2]] };
const COLOR = { green: "#7FB58F", yellow: "#F6D72E", orange: "#F28C1E", red: "#E5383B" };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (v, digits = 1) => (v === null ? "–" : v.toLocaleString("pt-PT", { maximumFractionDigits: digits }));
const small = () => matchMedia("(max-width:700px)").matches;

const state = {
  t: null, // null follows the clock
  selected: null, // {area} or {group}
  main: "c", // region on the main map; "p" is the whole country
  product: "geocolour", latest: null, imageError: false,
  warnings: null, readAt: null, warningsError: false,
  snapshots: [], runs: [], // from the archive
  stations: new Map(), stationsError: false, station: null, observations: null, series: new Map(), top3: false, observationsError: false, areaStations: new Map(), chart: "temp",
  areas: null, playing: false, zone: "",
};
const now = () => Date.now();
const cursor = () => state.t ?? now();
const isPast = () => state.t !== null && state.t < now() - 60e3;

/** What the archive knew at the cursor, or null outside the past or without a record. */
const archived = () => (isPast() && state.runs.length && state.t < state.runs.at(-1) + 60e3
  ? m.archivedAt(state.snapshots, state.runs, state.t) : null);
/** Warnings to show: today's list, or the archived one when the cursor is in the past. */
const shown = () => archived()?.warnings ?? state.warnings;

// ---------------------------------------------------------------------- maps

const slots = []; // [main, inset, inset]: {map, image, areas, region}

function createMaps() {
  const boxes = [$("map"), ...document.querySelectorAll(".insetmap")];
  boxes.forEach((el, i) => {
    const main = i === 0;
    const map = L.map(el, {
      attributionControl: false, zoomControl: false, zoomSnap: 0, zoomDelta: 0.75, scrollWheelZoom: false,
      dragging: main && !L.Browser.mobile, doubleClickZoom: main, touchZoom: main, boxZoom: false, keyboard: main,
      maxBoundsViscosity: 1,
    });
    if (main) L.control.zoom({ position: "bottomleft", zoomInTitle: "Aproximar", zoomOutTitle: "Afastar" }).addTo(map);
    const areas = L.geoJSON(state.areas, {
      onEachFeature: (f, layer) => layer.on("click", () => pickArea(i, f.properties.code)),
    });
    slots.push({ map, areas, dots: L.layerGroup().addTo(map), image: null, region: null, el });
    new ResizeObserver(() => { if (!el.clientWidth) return; map.invalidateSize({ animate: false }); fit(slots[i]); }).observe(el);
  });
  // At the widest zoom of a region, "−" goes on to the whole country.
  slots[0].map.on("zoomend zoomlevelschange", () => {
    const out = $("map").querySelector(".leaflet-control-zoom-out");
    if (slots[0].region === "p") return;
    out.classList.remove("leaflet-disabled");
    out.setAttribute("aria-disabled", "false");
  });
  $("map").addEventListener("click", (e) => {
    const { map, region } = slots[0];
    if (e.target.closest(".leaflet-control-zoom-out") && region !== "p" && map.getZoom() <= map.getMinZoom() + 0.01) {
      e.preventDefault();
      showRegion("p");
    }
  }, true);
  assignRegions();
}

/** On a phone the insets are too small to pick an area: a touch enlarges them. */
function pickArea(slot, code) {
  if (slot && small()) showRegion(slots[slot].region);
  else select({ area: code });
}

/** The chosen region takes the main map and the other two stay in the insets. The
 *  view of the whole country has everything, so it hides the insets. */
function assignRegions() {
  $("mapbox").classList.toggle("whole", state.main === "p");
  const others = ["a", "m", "c"].filter((r) => r !== state.main).slice(0, 2);
  [state.main, ...others].forEach((region, i) => {
    const s = slots[i];
    s.region = region;
    s.image?.remove();
    s.image = null;
    s.map.setMaxBounds(null);
    fit(s);
    s.areas.addTo(s.map);
  });
}

function fit(slot) {
  if (!slot.region || !slot.el.clientWidth) return;
  const inset = slot !== slots[0];
  const box = slot.region === "p" ? (small() ? -10 : $("region").offsetWidth + 4) : document.querySelector(".inset").offsetWidth;
  slot.map.setMinZoom(0);
  slot.map.fitBounds(FIT[slot.region], {
    animate: false,
    paddingTopLeft: inset ? [4, small() ? 30 : 38] : [box + 20, 10],
    paddingBottomRight: inset ? [4, 4] : small() ? [8, 10] : [slot.region === "p" ? 220 : Math.min(210, slot.el.clientWidth * 0.2), 10],
  });
  if (!inset) {
    slot.map.setMinZoom(slot.map.getZoom());
    slot.map.setMaxZoom(slot.map.getZoom() + (slot.region === "p" ? 6 : 4));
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
      s.image = L.imageOverlay(url, sat.bounds(s.region), { className: "sat", alt: "" }).addTo(s.map);
      s.image.on("load", () => { s.tries = 0; s.failed = false; showImageState(); });
      s.image.on("error", () => { // EUMETSAT fails now and then: try again after 2, 6 and 15 s
        const failed = s.image, wanted = s.url, wait = [2e3, 6e3, 15e3][s.tries++];
        if (wait) setTimeout(() => { if (s.image === failed && s.url === wanted) failed.setUrl(`${wanted}&retry=${s.tries}`); }, wait);
        else { s.failed = true; showImageState(); }
      });
      s.image.bringToBack();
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
  return groups().find((g) => g.id === s.group)?.areas ?? [];
}
const groups = () => m.groupWarnings(shown() ?? [], cursor());

function drawAreas() {
  const t = cursor(), warnings = shown();
  const lists = m.byArea(warnings ?? []);
  const chosen = selectedAreas();
  const calm = warnings && !warnings.length;
  for (const slot of slots) {
    const inset = slot !== slots[0];
    slot.areas.eachLayer((layer) => {
      const { code } = layer.feature.properties;
      const s = m.summary(lists.get(code) ?? [], t);
      const sel = chosen.includes(code);
      const on = s.state === "on", none = s.state === "none";
      layer.setStyle({
        color: sel ? "#fff" : none ? (calm ? COLOR.green : "#fff") : COLOR[s.level],
        weight: sel ? 3 : none ? 1 : on && s.level === "red" ? 3 : 2,
        opacity: sel || !none || calm ? 1 : 0.65,
        dashArray: s.state === "future" && !sel ? "5 4" : null,
        fillColor: on ? COLOR[s.level] : "#fff",
        fillOpacity: on ? { yellow: 0.28, orange: 0.42, red: 0.62 }[s.level] : sel ? 0.14 : 0,
      });
      if (!none) layer.bringToFront();
      // Names stay visible for the selection and appear on hover for the rest.
      const fixed = sel && !inset && [m.regionOf(code), "p"].includes(slot.region) && chosen.length <= 6;
      const text = fixed ? m.areaName(code).replace(/^(Açores|Madeira), /, "")
        : `${m.areaName(code)}: ${!warnings ? "sem dados" : none ? "sem avisos" : `${m.LEVEL_NAME[s.level]}${on ? "" : ", por começar"}`}`;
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
    const s = m.summary(warnings.filter((w) => r === "p" || m.regionOf(w.area) === r), t);
    return { ...s, text: s.state === "on" ? m.LEVEL_NAME[s.level] : s.state === "future" ? "mais tarde" : "sem avisos" };
  };
  document.querySelectorAll(".inset>button").forEach((b, i) => {
    const r = slots[i + 1].region, s = region(r);
    b.innerHTML = `<span class="dot ${s.level} ${s.state}"></span><strong>${REGION[r]}</strong><span>${s.text}</span><em>Ampliar</em>`;
    b.setAttribute("aria-label", `Ampliar ${REGION[r]}, ${s.text}`);
    b.dataset.region = r;
  });
  $("region").innerHTML = Object.entries(REGION).map(([r, name]) => {
    const s = region(r);
    return `<button type="button" data-region="${r}" aria-pressed="${r === state.main}" aria-label="${name}, ${s.text}"><span class="dot ${s.level} ${s.state}"></span>${name}</button>`;
  }).join("");
}

/** Show a region, or the whole country ("p"), on the main map. */
function showRegion(r) {
  if (r === state.main) return;
  stop();
  state.main = r;
  state.t = state.t !== null && state.t < now() ? null : state.t;
  assignRegions(); drawImages(); drawDots(); drawExtremes(); render();
}

function drawImageTime() {
  const el = $("imagetime");
  if (state.latest === null || state.imageError) {
    el.textContent = state.imageError ? "Imagem de satélite em falta, nova tentativa em breve" : "A carregar a imagem…";
    return;
  }
  const t = sat.frameAt(state.product, Math.min(cursor(), now()), state.latest);
  const age = Math.round((now() - t) / 60e3);
  const ago = age < 60 ? `${age} min` : `${Math.floor(age / 60)} h ${String(age % 60).padStart(2, "0")}`;
  el.textContent = cursor() > now() + 60e3 ? `Última imagem: ${m.clock(t)}, há ${ago}` : `Imagem ${m.clock(t)}, há ${ago}`;
}

function drawInfo() {
  const p = sat.PRODUCTS[state.product];
  $("info").innerHTML = `<p><strong>${p.name}</strong></p><p>${p.read}</p>
    <p class="muted">${p.source}. Uma imagem a cada ${p.step} min, publicada com cerca de meia hora de atraso.</p>
    <p class="muted">Portugal fica longe do centro da imagem: a resolução real é pior do que a nominal, sobretudo nos Açores, e as nuvens altas surgem deslocadas da posição real.</p>`;
}

// ------------------------------------------------------------------- warnings

function drawHeadline() {
  const t = cursor(), warnings = shown();
  if (!warnings) {
    $("title").textContent = state.warningsError ? "Não foi possível ler os avisos" : "A ler os avisos…";
    $("when").innerHTML = state.warningsError ? 'Consulte os <a href="https://www.ipma.pt/pt/otempo/prev-sam/">avisos oficiais do IPMA</a>.' : "";
  } else {
    const record = archived();
    const note = !isPast() ? "" : record ? `Avisos registados às ${m.clock(record.checked)}`
      : "Sem registo do arquivo para esta hora: os avisos são os atuais";
    const h = m.headline(warnings, t);
    $("title").textContent = h.title;
    $("when").textContent = [`${state.t === null ? "Agora, " : ""}${m.fullClock(t)}`, h.later, note].filter(Boolean).join(". ");
  }
  $("read").textContent = state.readAt ? `Avisos lidos às ${m.clock(state.readAt)}` : "";
  const problems = [];
  if (state.warningsError && state.warnings) problems.push(`Não foi possível atualizar os avisos. Os mostrados foram lidos às ${m.clock(state.readAt)} e podem estar desatualizados.`);
  if (state.stationsError) problems.push("As observações das estações não estão disponíveis.");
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
    <p class="muted">${gusts ? "O critério de vento do IPMA usa rajadas, que as estações não publicam: aqui só há a média horária. " : ""}${temp ? "São médias horárias, por isso os extremos reais são mais acentuados, e o critério exige 48 h de duração. " : ""}As estações podem não apanhar o pior da área. <a href="${measured.CRITERIA_URL}">Critérios do IPMA</a></p>`;
}

/** "A minha zona": the answer for now, whatever the cursor shows. */
function drawZone() {
  const el = $("answer");
  let html = "";
  if (state.zone && state.warnings) {
    const a = m.areaAnswer(state.warnings, state.zone, now());
    html = `<p><span class="dot ${a.level} ${a.state}"></span><strong>${a.title}</strong></p>${a.lines.map((l) => `<p>${esc(l)}</p>`).join("")}`;
  } else if (state.zone && state.warningsError) html = "<p>Não foi possível ler os avisos.</p>";
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } // announced only when it changes
}
function setZone(code) {
  state.zone = code;
  try { localStorage.setItem("zone", code); } catch { /* private browsing: kept for this visit only */ }
  state.selected = code ? { area: code } : null;
  if (code && state.main !== "p") showRegion(m.regionOf(code));
  render();
}

const STATE_NAME = { on: "Em vigor", future: "Por começar", past: "Terminado" };

function drawWarnings() {
  const chosen = state.selected, warnings = shown();
  const area = chosen?.area;
  const has = area && (warnings ?? []).some((w) => w.area === area);
  $("selection").hidden = !chosen || !warnings;
  $("selection").innerHTML = chosen ? `<span>${area ? `<strong>${esc(m.areaName(area))}</strong>${has ? "" : ": sem avisos em vigor nem previstos"}` : "Aviso selecionado"}</span><button type="button" data-clear>Limpar</button>` : "";
  if (!warnings) { $("warnings").innerHTML = ""; return; }
  if (!warnings.length) {
    $("warnings").innerHTML = `<p class="calm"><strong>${archived() ? "Sem avisos nessa hora, em vigor ou previstos." : "Sem avisos nos próximos 3 dias."}</strong><br>${archived() ? "Segundo o arquivo, nenhuma das 25 áreas tinha avisos." : "O IPMA não tem avisos amarelos, laranja ou vermelhos em nenhuma das 25 áreas."}</p>`;
    return;
  }
  $("warnings").innerHTML = `<table><thead><tr><th scope="col">Nível</th><th scope="col">Aviso</th><th scope="col">Áreas</th><th scope="col">De</th><th scope="col">Até</th></tr></thead><tbody>${groups().map((g) => {
    const open = chosen?.group === g.id;
    const sel = open || g.areas.includes(area);
    const cls = `${sel ? "sel" : ""} ${g.state === "past" ? "past" : ""} ${open ? "open" : ""}`;
    return `<tr class="${cls}"><td><span class="chip ${g.level} ${g.state}">${m.typeName(m.LEVEL_NAME[g.level])}</span></td>
      <th scope="row"><button type="button" data-group="${esc(g.id)}" aria-expanded="${open}">${esc(m.typeName(g.type))}</button><small>${STATE_NAME[g.state]}</small>${measuredShort(g)}</th>
      <td>${esc(m.areaList(g.areas))}</td>${[g.start, g.end].map((t) => `<td class="when">${m.dayClock(t).replace(" ", "<br>")}</td>`).join("")}</tr>${
      open ? `<tr class="sel"><td colspan="5" class="detail">${g.text ? `<p>${esc(g.text)}</p>` : ""}${measuredDetail(g)}</td></tr>` : ""}`;
  }).join("")}</tbody></table>`;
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
    return p < (small() ? 24 : 17.5) || p > 97 ? "" : `<span style="left:${p}%">${m.typeName(l.week)}<span class="d" style="position:static;padding:0"> ${l.day}</span></span>`;
  }).join("")}`;
  const lane = small() ? 30 : 24, chosen = selectedAreas();
  const rows = m.areaRows(shown() ?? []).sort((a, b) => (b.area === state.zone) - (a.area === state.zone)).map((r) => {
    const bars = r.warnings.map((w, i) => {
      const a = m.toPos(w.start, t0), b = m.toPos(w.end, t0);
      const label = `${m.typeShort(w.type)}, ${m.LEVEL_NAME[w.level]}`;
      const side = b > 82 ? `right:${100 - a}%;padding-right:5px` : `left:${b}%;padding-left:5px`;
      return `<i class="${w.level} ${m.stateAt(w, t)}" style="left:${a}%;width:${Math.max(b - a, 0.5)}%;top:${i * lane + 3}px">${esc(label)}</i><b style="${side};top:${i * lane}px">${esc(m.typeShort(w.type))}</b>`;
    }).join("");
    const spoken = r.warnings.map((w) => `${m.typeName(w.type)} ${m.LEVEL_NAME[w.level]}, de ${m.dayClock(w.start)} a ${m.dayClock(w.end)}`).join("; ");
    return `<button type="button" class="row" data-area="${esc(r.area)}" aria-pressed="${chosen.includes(r.area)}" aria-label="${esc(`${m.areaName(r.area)}: ${spoken}`)}" style="height:${r.warnings.length * lane}px"><span>${r.area === state.zone ? "★ " : ""}${esc(m.areaName(r.area))}</span><span class="lanes">${bars}</span></button>`;
  }).join("");
  const guides = nights.map((n) => `<u style="left:${m.toPos(n, t0)}%"></u>`).join("");
  const empty = shown() ? "Nenhuma área com avisos nos próximos 3 dias." : state.warningsError ? "Avisos indisponíveis." : "";
  $("rows").innerHTML = rows ? `<div class="rowsin"><div class="guides"><s></s>${guides}<u class="cur" style="left:${pos}%"></u></div>${rows}</div>` : `<p class="muted legend">${empty}</p>`;
}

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
      : "<p>Sem alterações registadas hoje.</p>")
      + (snaps.length && snaps[0].t === from ? `<p class="muted">O arquivo começou hoje, às ${m.clock(from)}. Alterações anteriores não foram registadas.</p>` : "")
      + `<p class="muted">${run ? `Arquivo verificado ${m.local(run).date === today ? "às " + m.clock(run) : m.fullClock(run)}. ` : ""}A hora é a da deteção, que pode ter horas de atraso.</p>`;
  } catch {
    el.innerHTML = '<p class="muted">Não foi possível ler o arquivo de avisos.</p>';
  }
}

// ------------------------------------------------------------------- stations

function drawDots() {
  const field = $("dots").value, scale = m.SCALES[field];
  const past = isPast(), hours = [];
  for (const slot of slots) {
    slot.dots.clearLayers();
    if (!scale) continue;
    const inset = slot !== slots[0], extent = L.latLngBounds(sat.bounds(slot.region));
    for (const s of state.stations.values()) {
      if (!extent.contains([s.lat, s.lon])) continue;
      const total = { rain6: 6, rain24: 24 }[field];
      const r = total ? rainTotal(state.series.get(s.id) ?? [], total, past ? state.t : now()) : past ? m.recordAt(s, state.t) : s;
      const value = (total ? r?.value : r?.[field]) ?? null, sel = s.id === state.station;
      if (r) hours.push(r.t);
      const radius = (slot.region === "p" ? 2.5 : inset ? 3.5 : small() ? 6 : 5) + (sel ? 3 : 0);
      L.circleMarker([s.lat, s.lon], { radius: value === null && !sel ? radius - 1.5 : radius,
        color: sel ? "#fff" : value === null ? "#8FA3AB" : "#0B1216", weight: sel ? 2.5 : inset || slot.region === "p" ? 0.75 : 1.5, interactive: !(inset && small()),
        fillColor: m.colorOf(scale, value) ?? "#0B1216", fillOpacity: value === null ? 0.4 : 1, bubblingMouseEvents: false })
        .bindTooltip(`${esc(s.name)}: ${value === null ? "sem dados" : `${fmt(value)} ${scale.unit}, ${m.clock(r.t)}`}`)
        .on("click", () => openStation(s.id)).addTo(slot.dots);
    }
  }
  $("scale").hidden = !scale;
  if (!scale) return;
  // Stations report with different delays: name the hour that most of them show.
  const count = new Map();
  for (const h of hours) count.set(h, (count.get(h) ?? 0) + 1);
  const hour = [...count].sort((x, y) => y[1] - x[1])[0]?.[0];
  $("scale").innerHTML = `<p>${scale.name}, ${scale.unit}${hour ? ` (${m.clock(hour)})` : ": sem observações nessa hora"}</p>
    <div>${scale.colors.map((c, i) => `<span style="--c:${c}">${i ? fmt(scale.from[i - 1]) : `&lt;${fmt(scale.from[0])}`}</span>`).join("")}</div>`;
}

const EXTREMES = { rain: ["Mais chuva", "mm"], hot: ["Mais calor", "°C"], cold: ["Mais frio", "°C"], wind: ["Mais vento médio", "km/h"] };

/** Ranking for the region on the main map. Each station opens its panel. */
function drawExtremes() {
  const where = state.main === "p" ? "Portugal" : REGION[state.main];
  $("h-extremes").textContent = `Extremos das últimas 24 h, ${where}`;
  if (!state.observations || !state.stations.size) {
    $("extremes").innerHTML = `<p class="muted">${state.observationsError || state.stationsError ? "Observações indisponíveis." : "A ler as observações…"}</p>`;
    return;
  }
  const inside = L.latLngBounds(sat.bounds(state.main));
  const list = [...state.stations.values()].filter((s) => inside.contains([s.lat, s.lon]))
    .map((s) => ({ id: s.id, name: s.name, rows: state.series.get(s.id) ?? [] }));
  const top = extremes(list, now());
  $("extremes").innerHTML = `<dl class="extremes">${Object.entries(EXTREMES).map(([k, [name, unit]]) => {
    const items = top[k].slice(0, state.top3 ? 3 : 1);
    return `<dt>${name}</dt><dd>${items.length ? items.map((x) =>
      `<button type="button" data-station="${esc(x.id)}"><strong>${fmt(x.value)} ${unit}</strong> <span>${esc(x.name)}${k === "rain" ? "" : `, ${m.dayClock(x.t)}`}</span></button>`).join("")
      : k === "rain" ? '<span class="muted">Sem chuva registada</span>' : '<span class="muted">Sem dados</span>'}</dd>`;
  }).join("")}</dl><button type="button" class="link" id="top3" aria-expanded="${state.top3}">${state.top3 ? "Mostrar só o primeiro" : "Mostrar os três primeiros"}</button>
    <p class="muted">Só estações do IPMA, sem controlo de qualidade. São valores horários: os extremos reais podem ser mais acentuados.</p>`;
}

async function openStation(id) {
  state.station = id;
  drawDots();
  drawStation();
  $("station").scrollIntoView({ block: "nearest", behavior: "smooth" });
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
  drawStation();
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

function drawStation() {
  const el = $("station"), s = state.stations.get(state.station);
  el.hidden = !s;
  if (!s) return;
  const area = m.areaAt([s.lon, s.lat], state.areas.features);
  const active = (state.warnings ?? []).filter((w) => w.area === area && m.stateAt(w, now()) === "on");
  const approx = ["MCN", "MCS", "MRM"].includes(area) ? " (área aproximada)" : "";
  const warned = !state.warnings ? "Avisos indisponíveis" : active.length
    ? active.map((w) => `<span class="chip on ${w.level}">${esc(m.typeName(w.type))}, ${m.LEVEL_NAME[w.level]}</span>`).join(" ")
    : "sem avisos em vigor agora";
  const o = state.observations;
  const rows = o ? m.series(o, s.id) : null;
  el.innerHTML = `<header><h2>${esc(s.name)}</h2><button type="button" class="link" data-close>Fechar</button></header>
    <p class="muted">Observação: ${m.fullClock(s.t)}</p>
    <dl><div><dt>Temperatura</dt><dd>${fmt(s.temp)} °C</dd></div><div><dt>Humidade</dt><dd>${fmt(s.hum, 0)} %</dd></div>
    <div><dt>Vento médio</dt><dd>${fmt(s.wind, 0)} km/h ${s.wind === null ? "" : m.windDir(s.dir)}</dd></div><div><dt>Chuva na hora</dt><dd>${fmt(s.rain)} mm</dd></div></dl>
    ${s.press === null ? "" : `<p class="muted">Pressão: ${fmt(s.press)} hPa</p>`}
    <p>${esc(m.areaName(area))}${approx}: ${warned}</p>
    <div class="tabs" role="group" aria-label="Gráfico das últimas 24 h">${Object.entries(CHARTS).map(([k, c]) => `<button type="button" data-chart="${k}" aria-pressed="${k === state.chart}">${c.name}</button>`).join("")}</div>
    ${rows ? chart(rows) : `<p class="muted">${state.observationsError ? "Não foi possível ler as últimas 24 h." : "A ler as últimas 24 h…"}</p>`}`;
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
  drawHeadline(); drawZone(); drawAreas(); drawImageTime(); drawWarnings(); drawTimeline();
  $("rows").scrollTop = scroll;
  if (key && !f.isConnected) document.querySelector(`[data-${key}="${CSS.escape(value)}"]`)?.focus({ preventScroll: true });
}

function setTime(t) {
  state.t = t;
  drawImages();
  drawDots();
  render();
}

let run = 0; // identifies the animation in progress; a new one stops the old
function stop() {
  run++;
  state.playing = false;
  $("play").textContent = "Animar 3 h";
  $("play").setAttribute("aria-pressed", "false");
}
async function play() {
  if (state.playing) { stop(); setTime(null); return; }
  if (state.latest === null) return;
  const id = ++run;
  state.playing = true;
  $("play").setAttribute("aria-pressed", "true");
  $("play").textContent = "A carregar…";
  const times = sat.frames(state.product, now(), state.latest);
  const urls = times.map((t) => sat.frameUrl(state.product, state.main, t));
  const ok = new Set(await sat.preload(urls));
  if (id !== run) return;
  const ready = times.filter((_, i) => ok.has(urls[i]));
  if (ready.length < 2) { stop(); state.imageError = true; drawImageTime(); return; }
  $("play").textContent = "Parar animação";
  for (let i = 0; id === run; i = (i + 1) % ready.length) {
    setTime(ready[i]);
    await new Promise((done) => setTimeout(done, i === ready.length - 1 ? 1200 : 300));
  }
}

// -------------------------------------------------------------------- loading

async function loadWarnings() {
  try {
    state.warnings = m.parseWarnings(await (await sat.get(`${IPMA}forecast/warnings/warnings_www.json`, { cache: "no-cache" })).json());
    state.readAt = now();
    state.warningsError = false;
  } catch (e) { console.error(e); state.warningsError = true; }
  render();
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
  drawDots(); drawHeadline(); drawStation();
}
async function loadImage() {
  const product = state.product;
  try {
    const t = await sat.newest(product);
    if (product !== state.product) return;
    state.latest = t;
    state.imageError = false;
    drawImages();
  } catch (e) { console.error(e); if (product === state.product && state.latest === null) state.imageError = true; }
  drawImageTime();
}
let last = 0;
async function refresh() {
  last = now();
  loadImage();
  loadChanges();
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
  const url = `${location.origin}${location.pathname}#${m.toLink({ main: state.main, product: state.product, dots: $("dots").value,
    area: areas.length === 1 ? areas[0] : null, station: state.station, t: state.playing ? null : state.t })}`;
  if (navigator.share && L.Browser.mobile) {
    try { await navigator.share({ title: document.title, url }); } catch { /* closed by the person */ }
    return;
  }
  try { await navigator.clipboard.writeText(url); notice("Ligação copiada. Abre esta mesma vista, com os dados do momento em que for aberta."); }
  catch { prompt("Copie a ligação:", url); }
}

/** A link says what to show; it never changes the saved "A minha zona". */
function openLink() {
  const link = m.fromLink(location.hash, sat.PRODUCTS, now());
  if (!Object.keys(link).length) return;
  if (link.main) state.main = link.main;
  if (link.product) { state.product = link.product; $("layer").value = link.product; }
  if (link.dots) $("dots").value = link.dots;
  if (link.area) state.selected = { area: link.area };
  if (link.station) state.station = link.station;
  if (link.t) state.t = link.t;
  if (link.expired) notice("A hora desta ligação já não está disponível. A página mostra o momento atual.");
}

function listen() {
  $("layer").innerHTML = Object.entries(sat.PRODUCTS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join("");
  $("layer").onchange = (e) => { stop(); state.t = null; state.product = e.target.value; state.latest = null; state.imageError = false; drawInfo(); drawDots(); render(); loadImage(); };
  $("zone").insertAdjacentHTML("beforeend", [["Continente", "c"], ["Madeira", "m"], ["Açores", "a"]].map(([name, region]) =>
    `<optgroup label="${name}">${Object.entries(m.AREAS).filter(([c]) => m.regionOf(c) === region)
      .sort((a, b) => a[1].localeCompare(b[1], "pt")).map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</optgroup>`).join(""));
  try { state.zone = localStorage.getItem("zone") ?? ""; } catch { /* storage blocked */ }
  if (!(state.zone in m.AREAS)) state.zone = "";
  $("zone").value = state.zone;
  if (state.zone) state.main = m.regionOf(state.zone);
  $("zone").onchange = (e) => setZone(e.target.value);
  $("share").onclick = share;
  $("about").onclick = () => { $("info").hidden = !$("info").hidden; $("about").setAttribute("aria-expanded", String(!$("info").hidden)); };
  $("play").onclick = play;
  $("dots").value = small() ? "off" : "temp";
  $("dots").onchange = drawDots;
  $("now").onclick = () => { stop(); setTime(null); };
  $("slider").oninput = (e) => {
    stop();
    const p = +e.target.value;
    setTime(Math.abs(p - m.NOW_POS) < 0.5 ? null : m.toTime(p, now()));
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.region) showRegion(b.dataset.region);
    if (b.dataset.area) select({ area: b.dataset.area });
    if (b.dataset.group) select({ group: b.dataset.group });
    if (b.dataset.station) openStation(b.dataset.station);
    if (b.id === "top3") { state.top3 = !state.top3; drawExtremes(); $("top3").focus(); }
    if ("clear" in b.dataset) { state.selected = null; render(); }
    if ("close" in b.dataset) { state.station = null; drawStation(); drawDots(); }
    if (b.dataset.chart) { state.chart = b.dataset.chart; drawStation(); document.querySelector(`[data-chart=${state.chart}]`)?.focus(); }
  });
  setInterval(() => { if (state.t === null) render(); }, 60e3);
  setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && now() - last > REFRESH) refresh(); });
}

$("year").textContent = new Date().getFullYear();
listen();
openLink();
drawInfo();
state.areas = await (await sat.get("data/areas.json")).json();
createMaps();
render();
refresh();
