// The page of one day and of a storm: reads the files, draws the parts and answers the controls.
// What it draws is in day.js and pictures.js.
import * as dy from "./day.js";
import * as pc from "./pictures.js";
import * as hs from "./history.js";
import * as sr from "./storms.js";
import * as st from "./stats.js";
import * as ev from "./event.js";
import * as mt from "./metar.js";
import { esc, local, regionOf } from "./model.js";
import { stored } from "./forecast.js";
import * as es from "./hourly.js";

const BACK = { none: "Só estações", day: "Satélite", rain: "Chuva por satélite" }, HOURS = [0, 6, 12, 18];
const two = (n) => String(n).padStart(2, "0");
const set = (name, label, list, on) => (list.length < 2 ? "" : `<div class="kinds" role="group" aria-label="${label}">${list.map(([v, t]) => `<button type="button" data-set="${name}" data-v="${v}" aria-pressed="${String(on) === String(v)}">${t}</button>`).join("")}</div>`);

/** Empty boxes, filled by start(). */
export const frame = (storm = null) => `<div class="statbar daybar" id="daybar"></div><p id="daystate" role="status">A ler as estações…</p>
  <div class="daygrid"><div class="daymapbox"><div id="daymap"></div><div id="dayback" class="noprint"></div><p id="daybacknote" class="muted" role="status"></p></div>
    <div><section id="daycard" hidden></section><section id="daylist" hidden></section></div></div>
  <section id="dayhours" hidden></section>
  <section id="daychart"><h3>Carta do dia</h3><div class="statbar" id="charthours"></div><div class="scroll" id="chartscroll" tabindex="0" role="group" aria-label="Carta do dia"><svg class="synoptic" viewBox="0 0 960 560" role="img" aria-label="Pressão ao nível do mar no Atlântico e na Europa ocidental"><image id="chartback" width="960" height="560" preserveAspectRatio="none"/><g id="chartlines"></g></svg></div><p id="chartnote" class="muted" role="status"></p></section>
  <section id="daygusts" hidden></section>${storm ? `<p class="noprint"><a href="${ev.link("c", storm.from, storm.to)}">Relatório completo destes dias</a>, com todas as tabelas e os valores em CSV</p>` : ""}`;

const blocks = new Map(); // pressure of 14 days, kept while the page is open
function pressure(day, last) {
  const recent = day > last, b = recent ? { from: ev.plus(last, 1), to: local(Date.now()).date } : pc.blockOf(day, last), key = b.from + b.to;
  if (!blocks.has(key)) blocks.set(key, stored(`pressure-${key}`, pc.pressureUrl(b, recent)).then(pc.parsePressure).catch((e) => { blocks.delete(key); throw e; }));
  return blocks.get(key);
}
const guesses = new Map(); // hourly estimates of a place
function estimate(url) {
  if (!guesses.has(url)) guesses.set(url, stored(`hours-${encodeURIComponent(url)}`, url).then(es.parseEstimate).catch((e) => { guesses.delete(url); throw e; }));
  return guesses.get(url);
}
/** Pixels of a picture. Both sources let other pages read their images. */
async function pixels(url, width, height) {
  const load = async () => { const image = Object.assign(new Image(), { crossOrigin: "anonymous", src: url }); await image.decode(); return image; };
  // NASA's service fails now and then, and answers when asked again
  const image = await load().catch(() => new Promise((go) => setTimeout(go, 1500)).then(load));
  const canvas = Object.assign(document.createElement("canvas"), { width, height }), c = canvas.getContext("2d", { willReadFrequently: true });
  c.imageSmoothingEnabled = false;
  c.drawImage(image, 0, 0, width, height);
  return { canvas, c, picture: c.getImageData(0, 0, width, height) };
}

export async function start(root, to, api, turn) {
  const $ = (id) => root.querySelector(`#${id}`), alive = () => api.current(turn), today = local(Date.now()).date;
  const s = { m: to.measure, id: to.station, day: to.at, i: 0, net: /^\d/.test(to.station) ? "I" : "S", region: "c", back: "none", hour: 12, chart: 12, cursor: null, all: false, aero: "" };
  let storm = null, at, features, ids, areas, last, past, marks, lines, days = [], rows = [], list = [], job = 0, seen = false, scroll = true;
  const fail = (e) => { console.error(e); if (alive()) $("daystate").innerHTML = 'Não foi possível ler as estações. Verifique a ligação e <a href="" id="again">tente de novo</a>.'; };
  try {
    const [old, now, areasFile, index, metar, loss, rare, shift] = await Promise.all([api.read("stations.csv", hs.parseRows, api.HISTORY), api.read("stats/stations.csv", st.parseStations), api.local("data/areas.json"), api.read("index.json", JSON.parse, api.HISTORY), api.read("metar/past.json", JSON.parse),
      ...["loss", "rare", "shift"].map((k) => api.read(`${k}.csv`, hs.parseRows, api.HISTORY))]);
    if (to.id) storm = await api.read(`storms/${to.id}.json`, JSON.parse);
    if (!alive()) return;
    const mine = old.filter((o) => o.id.startsWith("snirh-") && o.lat !== null && o.area);
    at = new Map([...mine.map((o) => [o.id, { ...o, net: "S" }]), ...(now ?? []).map((o) => [o.id, { ...o, net: "I" }])]);
    ids = new Set((now ?? []).map((o) => o.id)); areas = [...new Set(mine.map((o) => o.area))]; features = areasFile.features; last = index.last; past = new Set(metar ?? []); marks = { loss, rare, shift };
  } catch (e) { return fail(e); }
  const yesterday = ev.plus(today, -1), newest = last > yesterday ? last : yesterday;
  if (!storm && !s.day) s.day = last;
  if (s.day > today) s.day = today;

  const total = () => s.i === "t", dayOf = () => days[total() ? 1 : s.i];
  const address = () => (storm ? `#tempestade=${storm.id}${total() ? "" : `&dia=${days[s.i]}`}${s.m === "rain" ? "" : `&ver=${s.m}`}${s.id ? `&em=${s.id}` : ""}` : dy.link(s.day, s.m, s.id));

  async function load() {
    const mine = ++job;
    days = storm ? dy.stormDays(storm, s.m) : dy.around(s.day, newest > s.day ? newest : s.day);
    if (storm) { if (!total()) { const k = days.indexOf(s.day); s.i = k < 0 ? Math.min(s.i, days.length - 1) : k; if (s.day) s.day = days[s.i]; } } else s.i = days.indexOf(s.day);
    $("daystate").textContent = "A ler as estações…";
    try {
      const years = [...new Set(days.map((d) => d.slice(0, 4)))], recent = days.filter((d) => d >= ev.FIRST && d < today);
      const [snirh, ipma] = await Promise.all([
        Promise.all(areas.flatMap((a) => years.map((y) => api.read(`years/${a}/${y}.csv`, (t) => dy.parseYear(t, +y), api.HISTORY)))),
        Promise.all(recent.map((d) => api.read(`stats/days/${d.slice(0, 4)}/${d}.csv`, st.parseRows))) ]);
      if (!alive() || mine !== job) return;
      const keep = storm ? sr.trusted(storm) : () => true;
      const nets = { S: dy.snirhRows(snirh.flatMap((r) => r ?? []).filter((r) => at.has(r.id) && keep(r)), s.m, days),
        I: recent.length ? dy.ipmaRows(days.map((day) => ({ day, rows: ipma[recent.indexOf(day)] ?? null })), s.m, ids) : [] };
      rows = nets;
      if (storm && !s.day) { // open on the day with the highest values
        const sum = days.map((_, i) => rows.S.reduce((a, r) => a + (r.doubt[i] ? 0 : r.values[i] ?? 0), 0));
        s.i = sum.indexOf(Math.max(...sum)); s.day = days[s.i];
      }
    } catch (e) { if (mine === job) fail(e); return; }
    draw();
  }
  const has = (net) => dy.ranked(rows[net], s.m, s.i).length > 0;

  function draw() {
    const held = document.activeElement?.closest?.("[data-set],[data-id],#dayall,#dayprev,#daynext,#daypick,#daystation"), key = held && root.contains(held) ? (held.id ? `#${held.id}` : held.dataset.set ? `[data-set="${held.dataset.set}"][data-v="${held.dataset.v}"]` : `button[data-id="${held.dataset.id}"]`) : "";
    const nets = ["S", "I"].filter(has);
    if (!nets.includes(s.net) && nets.length) s.net = nets[0];
    const every = dy.ranked(rows[s.net], s.m, s.i), regions = ["c", "a", "m"].filter((r) => every.some((x) => regionOf(at.get(x.id).area) === r));
    if (!regions.includes(s.region)) s.region = regions[0] ?? "c";
    list = every.filter((x) => regionOf(at.get(x.id).area) === s.region);
    if (!list.some((x) => x.id === s.id)) s.id = list[0]?.id ?? "";
    const [, unit, , title] = dy.MEASURES[s.m], short = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}`;
    $("daybar").innerHTML = `${storm ? set("day", "Dia", [...days.map((d, i) => [i, short(d)]), ...(s.m === "rain" ? [["t", "Total"]] : [])], s.i)
      : `<div class="daystep"><button type="button" class="print" id="dayprev" aria-label="Dia anterior">‹</button><input type="date" id="daypick" aria-label="Dia" value="${esc(s.day)}" min="1900-01-01" max="${today}"><button type="button" class="print" id="daynext" aria-label="Dia seguinte"${s.day >= today ? " disabled" : ""}>›</button></div>`}
      ${set("m", "Medida", Object.entries(dy.MEASURES).map(([k, v]) => [k, v[0]]), s.m)}${set("net", "Rede", nets.map((n) => [n, dy.NETS[n]]), s.net)}${set("region", "Região", regions.map((r) => [r, st.REGIONS[r]]), s.region)}`;
    if (!storm) { root.querySelector("#h-view").textContent = dy.longDay(s.day); document.title = `${dy.longDay(s.day)}, arquivo de avisos`; }
    $("daystate").textContent = list.length ? "" : `Sem valores desta medida ${total() ? "nestes dias" : `a ${st.periodName(days[s.i])}`}. ${s.day > last ? "Os do SNIRH chegam um a dois dias depois." : "Experimente a chuva, que tem as séries mais antigas."}`;
    $("daymap").innerHTML = dy.mapHtml(list, at, s.m, s.region, features, s.id, total());
    $("daylist").hidden = !list.length;
    const good = list.filter((x) => !x.q).length, note = s.net === "I" ? { rain: "Dias das 00 às 23 h UTC, só com as 24 horas completas.", wind_max: "Hora com o vento médio mais forte. Não é a rajada.", tmax: "Médias horárias: o extremo real é mais acentuado.", tmin: "Médias horárias: o extremo real é mais acentuado." }[s.m]
      : { rain: "Cada data corresponde às 24 h que terminam às 09:00 desse dia.", wind_max: "Vento máximo registado pela estação numa hora do dia. Não é a rajada.", tmax: "", tmin: "" }[s.m];
    $("daylist").innerHTML = `<h3>${total() ? "Chuva total dos dias da tempestade" : `${title}, ${short(days[s.i])}`}: ${list.length} ${list.length === 1 ? "estação" : "estações"}, ${unit}</h3>${dy.tableHtml(list, at, s.m, days, s.i, s.id, s.all)}<p class="muted">${dy.NETS[s.net]}. ${note} Traço: sem valor.${good < list.length ? " ? é um valor duvidoso, no fim da lista." : ""}</p>${storm ? sr.doubtHtml({ doubtful: storm.doubtful?.filter((d) => d.variable === s.m) }) : ""}`;
    if (key) root.querySelector(key)?.focus({ preventScroll: true });
    history.replaceState(null, "", address());
    station(); hourly(); back(); gusts(); if (seen) chart();
  }

  async function station() {
    const box = $("daycard"), r = list.find((x) => x.id === s.id), id = s.id;
    box.hidden = !r;
    if (!r) return;
    // With the total chosen, the place in the history is that of the highest day
    const i = dayOn(r), one = { ...r, v: r.values[i], q: r.doubt[i] }, day = days[i], o = at.get(id);
    const options = [...list].sort((a, b) => at.get(a.id).name.localeCompare(at.get(b.id).name, "pt")).map((x) => `<option value="${esc(x.id)}"${x.id === id ? " selected" : ""}>${esc(at.get(x.id).name)}</option>`).join("");
    const notes = s.m === "rain" && o.net === "S" ? ev.notesOf({ id, best: one.v, doubt: one.q }, [day], marks).map((n) => `${n[0].toUpperCase()}${n.slice(1)}.`) : [];
    const put = (place) => { const focused = document.activeElement?.id === "daystation"; box.innerHTML = dy.stationHtml(o, one, s.m, day, place, notes, options); if (focused) $("daystation").focus({ preventScroll: true }); };
    put(null);
    if (o.net !== "S") return;
    try {
      const rows = await api.read(`days/${id}.csv`, hs.parseRows, api.HISTORY);
      if (alive() && s.id === id && $("daycard") === box && rows && list.includes(r)) put(dy.placeOf(rows, s.m, one.v, storm ? days : [day]));
    } catch (e) { console.error(e); if (alive() && s.id === id) box.insertAdjacentHTML("beforeend", '<p role="status">Não foi possível ler o histórico da estação.</p>'); }
  }

  /** Day of the value on the card: with the total of a storm chosen, the highest of the station. */
  const dayOn = (r) => (total() ? r.values.indexOf(Math.max(...r.values.filter((v) => v !== null))) : s.i);
  /** Estimates of a model for every hour, at the place of the station. */
  async function hourly() {
    const box = $("dayhours"), r = list.find((x) => x.id === s.id), o = r && at.get(r.id), key = r ? `${r.id} ${days[0]} ${s.m} ${s.i}` : "";
    box.hidden = !r || days[0] < es.FIRST;
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    if (box.hidden) return;
    const live = () => alive() && $("dayhours") === box && box.dataset.key === key, i = dayOn(r), title = `<h3>Hora a hora em ${esc(o.name)}: estimado, não medido</h3>`;
    if (!box.firstElementChild) box.innerHTML = `${title}<p class="muted" role="status">A carregar…</p>`;
    await new Promise((go) => setTimeout(go, 400)); // several steps in a row ask only for the last
    if (!live()) return;
    try {
      const all = await estimate(es.estimateUrl(o, days, today)), hours = es.drawn(all, days);
      if (!live()) return;
      if (!hours.length || hours.every((h) => h.rain === null && h.temp === null && h.gust === null)) { box.innerHTML = `${title}<p class="muted" role="status">Sem estimativas para estes dias.</p>`; return; }
      const [a] = es.windowOf(s.m, o.net, days[i]), first = hours.findIndex((h) => h.t >= a), held = document.activeElement?.id === "hourpick";
      s.cursor = Math.min(hours.length - 1, Math.max(0, hours.findIndex((h) => h.t === s.time) >= 0 ? hours.findIndex((h) => h.t === s.time) : first + 12));
      box.innerHTML = `${title}${es.pairHtml(r.doubt[i] ? null : r.values[i], es.sameAs(all, s.m, o.net, days[i]), dy.MEASURES[s.m], days[i])}
        <label class="hour">Hora<input type="range" id="hourpick" min="0" max="${hours.length - 1}" value="${s.cursor}"></label><p id="hourtext"></p>
        ${es.hoursHtml(hours, days)}<p class="muted">${es.sourceText(days, today)} É a média de uma área de vários quilómetros: muitas vezes não representa os extremos de um local.</p>`;
      const pick = $("hourpick"), svg = box.querySelector("svg"), show = (k) => {
        s.cursor = k; s.time = hours[k].t; pick.value = k;
        $("hourtext").innerHTML = es.readout(hours[k], Date.now()); pick.setAttribute("aria-valuetext", $("hourtext").textContent);
        $("hourcursor").setAttribute("d", `M${es.xOf(k, hours.length).toFixed(1)} 24V352`);
      };
      show(s.cursor);
      if (held) pick.focus({ preventScroll: true });
      pick.addEventListener("input", () => show(+pick.value));
      for (const kind of ["pointermove", "pointerdown"]) svg.addEventListener(kind, (e) => { const b = svg.getBoundingClientRect(); show(es.hourAt((e.clientX - b.left) / b.width, hours.length)); });
    } catch (e) { console.error(e); if (live()) { box.innerHTML = `${title}<p class="muted" role="status">${e.status === 429 ? pc.limitText(e.reason) : "Não foi possível carregar as estimativas."}</p>`; box.dataset.key = ""; } }
  }

  /** Picture behind or over the stations. */
  async function back() {
    const day = dayOf(), can = ["none", ...(day >= pc.SINCE.day ? ["day"] : []), ...(day >= pc.SINCE.rain ? ["rain"] : [])];
    if (!can.includes(s.back)) s.back = "none";
    const held = document.activeElement?.id;
    $("dayback").innerHTML = `${set("back", "Fundo do mapa", can.map((k) => [k, BACK[k]]), s.back)}${s.back === "rain" ? `<label class="hour">Hora UTC<input type="range" id="dayhour" min="0" max="23" value="${s.hour}" aria-valuetext="${two(s.hour)}:00"><output>${two(s.hour)}:00</output></label>` : ""}`;
    if (held === "dayhour") $("dayhour")?.focus({ preventScroll: true });
    const under = $("under"), over = $("over"), note = $("daybacknote"), key = `${s.back} ${day} ${s.hour} ${s.region}`;
    under.dataset.key = key;
    $("daymap").firstElementChild.classList.toggle("photo", s.back === "day");
    if (s.back === "none") { note.textContent = ""; return; }
    note.textContent = "A carregar a imagem…";
    const box = dy.BOX[s.region], width = 500, height = Math.round((width * (box[3] - box[1])) / (box[2] - box[0])), live = () => alive() && $("under") === under && under.dataset.key === key;
    try {
      if (s.back === "day") {
        const { canvas, picture } = await pixels(pc.dayUrl(day, box, width), width, height);
        if (!live()) return;
        const blank = pc.isBlank(picture.data);
        if (!blank) under.setAttribute("href", canvas.toDataURL("image/jpeg", 0.9));
        note.textContent = blank ? "Não há imagem deste satélite para este dia." : `Nuvens observadas pelos satélites Terra e Aqua, da NASA, entre o fim da manhã e o início da tarde de ${st.periodName(day)}.`;
      } else {
        const { canvas, c, picture } = await pixels(pc.rainUrl(day, s.hour, box, width), width, height);
        if (!live()) return;
        const wet = pc.recolour(picture.data);
        c.putImageData(picture, 0, 0);
        over.setAttribute("href", canvas.toDataURL());
        note.innerHTML = wet ? `Chuva <strong>estimada</strong> por satélites às ${two(s.hour)}:00 UTC de ${st.periodName(day)} (IMERG, NASA), em quadrados de cerca de 10 km. Não é radar nem medição: pode não detetar chuva fraca ou chuva nas serras.` : `Sem chuva estimada, ou sem imagem, às ${two(s.hour)}:00 UTC.`;
      }
    } catch (e) { console.error(e); if (live()) note.textContent = "Não foi possível carregar a imagem."; }
  }

  async function gusts() {
    const box = $("daygusts"), mine = job, known = (storm ? dy.stormDays(storm, "wind_max") : days).filter((d) => d < today && (d >= ev.FIRST || past.has(d)));
    if (!known.length) { box.hidden = true; return; }
    try {
      const files = await Promise.all([...known, ev.plus(known.at(-1), 1)].filter((d) => d <= today && (d >= ev.FIRST || past.has(d))).map((d) => api.read(`metar/${d.slice(0, 4)}/${d}.csv`, (t) => t)));
      if (!alive() || mine !== job) return;
      const all = mt.parseReports(...files.filter(Boolean)), here = ev.aerodromesOf(Object.keys(Object.fromEntries(features.filter((f) => regionOf(f.properties.code) === s.region).map((f) => [f.properties.code, 1]))), features).filter((a) => all.get(a.id)?.some((r) => (r.gust ?? r.wind) !== null));
      box.hidden = !here.length;
      if (!here.length) return;
      if (!here.some((a) => a.id === s.aero)) s.aero = here[0].id;
      const held = document.activeElement?.dataset?.set === "aero";
      box.innerHTML = `<h3>Rajadas nos aeródromos, km/h</h3><div class="statbar">${set("aero", "Aeródromo", here.map((a) => [a.id, a.name]), s.aero)}</div>${dy.gustsHtml(all.get(s.aero), known)}`;
      if (held) box.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    } catch (e) { console.error(e); box.hidden = true; }
  }

  async function chart() {
    const day = dayOf(), t = Date.parse(day) + s.chart * 36e5, box = $("daychart"), note = $("chartnote"), image = $("chartback"), infrared = day >= pc.SINCE.infrared, key = `${day} ${s.chart}`;
    box.dataset.key = key;
    const live = () => alive() && $("daychart") === box && box.dataset.key === key, pause = () => new Promise((go) => setTimeout(go, 400)), held = document.activeElement?.dataset?.set === "chart";
    $("charthours").innerHTML = `${set("chart", "Hora UTC", HOURS.map((h) => [h, `${two(h)}:00`]), s.chart)}<span class="muted">${st.periodName(day)}, hora UTC</span>`;
    if (held) $("charthours").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    image.removeAttribute("href");
    note.textContent = "A carregar…";
    await pause(); // several steps in a row ask only for the last day
    if (!live()) return;
    lines ??= (await api.local("data/lines.json")).coast;
    if (!live()) return;
    $("chartlines").innerHTML = pc.chartHtml(null, lines, 960);
    if (scroll) { const w = $("chartscroll"); w.scrollLeft = 0.62 * w.scrollWidth - w.clientWidth / 2; scroll = false; } // on a phone, start over Iberia
    // Clouds come in about a second. The first request for a fortnight of pressure can take half a minute.
    const latest = es.lastEra5(today), said = { sky: "", isobars: "A carregar as isóbaras. Podem demorar cerca de meio minuto." }, tell = () => { note.textContent = `${said.sky} ${said.isobars}`.trim(); };
    const sky = async () => {
      if (day < pc.SINCE.day) { said.sky = "Não há imagens de satélite antes de 24 de fevereiro de 2000."; return; }
      let canvas = null;
      if (t <= Date.now()) try { const p = await pixels(infrared ? pc.infraredUrl(day, s.chart, pc.WIDE, 960) : pc.dayUrl(day, pc.WIDE, 960), 960, 560); if (!pc.isBlank(p.picture.data)) canvas = p.canvas; } catch (e) { console.error(e); }
      if (!live()) return;
      if (canvas) image.setAttribute("href", canvas.toDataURL("image/jpeg", 0.85));
      said.sky = !canvas ? "Sem imagem de satélite para esta hora." : infrared ? `Nuvens às ${two(s.chart)}:00: Meteosat, infravermelho (EUMETSAT).` : "Nuvens: satélites Terra e Aqua (NASA), numa só imagem do dia, entre o fim da manhã e o início da tarde.";
    };
    const isobars = async () => {
      if (day < pc.SINCE.pressure) { said.isobars = "As isóbaras começam em 1940."; return; }
      try {
        const values = pc.pressureAt(await pressure(day, latest), t);
        if (!live()) return;
        if (values) $("chartlines").innerHTML = pc.chartHtml(values, lines, 960);
        said.isobars = values ? `Isóbaras de 4 em 4 hPa${day > latest ? `${t > Date.now() ? ", previstas" : ""}: modelo ICON (DWD), por Open-Meteo. Ao fim de 6 dias passam a vir da reanálise ERA5.` : ": reanálise ERA5 (ECMWF, Copernicus), por Open-Meteo. É um modelo ajustado às observações da época."} A: alta pressão. B: baixa pressão, com o valor aproximado do centro.` : "Sem isóbaras para esta hora.";
      } catch (e) { console.error(e); said.isobars = e.status === 429 ? `Sem isóbaras. ${pc.limitText(e.reason)}` : "Não foi possível carregar as isóbaras."; }
    };
    tell();
    await Promise.all([sky, isobars].map((f) => f().then(() => { if (live()) tell(); })));
  }

  const go = (day) => { if (!day || day > today || day < "1900-01-01") return; s.day = day; load(); };
  root.querySelector(".daygrid").addEventListener("click", (e) => {
    if (e.target.id === "dayall") { s.all = !s.all; return draw(); }
    const id = e.target.closest("[data-id]")?.dataset.id;
    if (id) { s.id = id; return draw(); }
    const svg = e.target.closest(".daymap"); // a finger next to a circle chooses the closest one
    if (!svg || !list.length) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()), near = list.map((r) => { const [x, y] = dy.project(s.region, at.get(r.id).lon, at.get(r.id).lat); return [Math.hypot(x - p.x, y - p.y), r.id]; }).sort((a, b) => a[0] - b[0])[0];
    if (near[0] < 18) { s.id = near[1]; draw(); }
  });
  const controls = (e) => {
    const b = e.target.closest("[data-set]");
    if (e.target.id === "dayprev") return go(ev.plus(s.day, -1));
    if (e.target.id === "daynext") return go(ev.plus(s.day, 1));
    if (!b) return;
    const v = b.dataset.v;
    ({ m: () => { s.m = v; if (total()) s.i = 1; load(); }, net: () => { s.net = v; s.id = ""; draw(); }, region: () => { s.region = v; s.id = ""; draw(); }, back: () => { s.back = v; $("under").removeAttribute("href"); $("over").removeAttribute("href"); back(); root.querySelector(`[data-set=back][data-v=${v}]`)?.focus(); },
      day: () => { s.i = v === "t" ? "t" : +v; if (v !== "t") s.day = days[s.i]; draw(); }, aero: () => { s.aero = v; gusts(); }, chart: () => { s.chart = +v; chart(); } })[b.dataset.set]?.();
  };
  for (const id of ["daybar", "dayback", "daygusts", "daychart"]) $(id).addEventListener("click", controls);
  let wait;
  $("daybar").addEventListener("change", (e) => { if (e.target.id === "daypick") go(e.target.value); });
  $("dayback").addEventListener("input", (e) => { if (e.target.id !== "dayhour") return; s.hour = +e.target.value; e.target.nextElementSibling.textContent = `${two(s.hour)}:00`; clearTimeout(wait); wait = setTimeout(back, 250); });
  $("daycard").addEventListener("change", (e) => { if (e.target.id === "daystation") { s.id = e.target.value; draw(); } });
  // The chart is heavy: it is only read when it comes near the screen
  const watch = new IntersectionObserver((all) => { if (all.some((x) => x.isIntersecting)) { watch.disconnect(); seen = true; if (alive() && days.length) chart(); } }, { rootMargin: "300px" });
  watch.observe($("daychart"));
  await load();
}
