// Draws the hazards of hazards.js on the maps, with their legends and explanations.
import * as L from "../vendor/leaflet/leaflet.js";
import * as hz from "./hazards.js";
import { clock, dayClock, esc, fmt, HOUR, local } from "./model.js";
import { bounds } from "./satellite.js";
import { byTown, KINDS, loadOccurrences } from "./occurrences.js";
import { loadTowns } from "./town.js";

let app; // {archive, slots, state, cursor, now, isWide, small, reload}
export const setup = (parts) => { app = parts; };

const data = { dust: new Map(), asked: new Map() };
let field = "pm10";
const LINE = "#B9C6FF", BURNT = "#EDE7DF", WATER = "#7CC8F2";
const link = (url, name) => `<a href="${url}">${name}</a>`;
const LOADING = "<small>A carregar…</small>";

/** What each layer needs, draws and says. `draw` fills an empty group for one map. */
const LAYERS = {
  espanha: {
    async load() { [data.spain, data.zones] = await Promise.all([hz.loadSpain(app.archive), data.zones ?? hz.loadZones()]); },
    ready: () => data.spain,
    draw(slot, group, main) {
      const t = app.cursor(), known = hz.spainState(data.spain, t, app.now()) !== "none", on = known ? hz.spainAt(data.spain, t) : new Map();
      patterns();
      L.geoJSON(data.zones, { pane: "hazards", bubblingMouseEvents: false, interactive: main,
        style: (f) => {
          const top = on.get(f.properties.code)?.[0], n = top ? hz.SPAIN_LEVELS[top.level][1] : 0;
          return { color: LINE, weight: n ? 1 + n * 0.75 : 0.75, opacity: n ? 1 : 0.5, dashArray: n ? null : "2 4", fillColor: n ? `url(#hatch${n})` : LINE, fillOpacity: n ? 1 : 0 };
        },
        onEachFeature: (f, layer) => {
          const list = on.get(f.properties.code);
          if (main) layer.bindTooltip(`<strong>${esc(f.properties.name)}</strong> (Espanha)<br>${list ? list.map(warningText).join("<br>") : known ? "Sem avisos da AEMET a esta hora" : "Sem dados para esta hora"}`, { sticky: true });
          if (main && list && slot.region === "c" && !app.small()) label(layer.getBounds().getCenter(), "AEMET " + hz.SPAIN_LEVELS[list[0].level][0], group);
        } }).addTo(group);
    },
    legend() {
      const t = app.cursor(), { spain, zones } = data, state = hz.spainState(spain, t, app.now());
      const names = new Map(zones.features.map((f) => [f.properties.code, f.properties.name])), groups = new Map();
      for (const [zone, list] of hz.spainAt(spain, t)) for (const w of list) {
        const key = `${hz.SPAIN_LEVELS[w.level][1]}${w.type}`;
        groups.set(key, { w, names: [...(groups.get(key)?.names ?? []), names.get(zone) ?? zone] });
      }
      const rows = [...groups].sort((a, b) => b[0][0] - a[0][0]).map(([, g]) => `<li><strong>${capital(hz.SPAIN_LEVELS[g.w.level][0])}</strong>, ${hz.phenomenon(g.w.type)}: ${esc(g.names.join(", "))}</li>`);
      const next = spain.warnings.reduce((a, w) => (w.start > t && w.start < a ? w.start : a), Infinity);
      return `<div class="hatches">${Object.values(hz.SPAIN_LEVELS).map(([name, n]) => `<span><svg width="28" height="14" aria-hidden="true"><rect x="1" y="1" width="26" height="12" fill="url(#hatch${n})" stroke="${LINE}" stroke-width="${1 + n * 0.5}"/></svg>${name}</span>`).join("")}</div>
        ${state === "none" ? `<small>${t > spain.until ? "A AEMET ainda não publicou avisos para este dia" : "Dados com mais de 24 h, não são mostrados"}</small>` : rows.length ? `<ul class="plain">${rows.join("")}</ul>` : `<small>Sem avisos nestas zonas às ${clock(t)}${next < Infinity ? `. Próximo: ${dayClock(next)}` : ""}</small>`}
        <small>${state === "old" ? "Leitura atrasada, pode faltar algum aviso. " : ""}Lidos ${dayClock(spain.readAt)}. Só zonas perto de Portugal. Fonte: ${link("https://www.aemet.es/es/eltiempo/prediccion/avisos", "AEMET")}, via ${link("https://meteoalarm.org/", "MeteoAlarm")}. Não são avisos do IPMA</small>`;
    },
  },
  ardida: {
    async load() { data.burnt ??= await hz.loadBurnt(app.archive); },
    ready: () => data.burnt,
    draw(slot, group, main) {
      const [[s, w], [n, e]] = bounds(slot.region);
      for (const f of data.burnt.fires) {
        const [y, x] = f.rings[0][0];
        if (y < s || y > n || x < w || x > e) continue;
        const shape = L.polygon(f.rings, { pane: "hazards", color: BURNT, weight: 1, fillColor: "#1B1512", fillOpacity: 0.65, fillRule: "evenodd", interactive: main, bubblingMouseEvents: false });
        if (main) shape.bindTooltip(`<strong>${esc(f.place)}</strong>${f.country === "PT" ? "" : " (Espanha)"}<br>Fogo de ${hz.plainDate(f.date)}<br>${fmt(f.ha, 0)} ha ardidos`, { sticky: true });
        shape.addTo(group);
      }
    },
    legend() {
      const { count, ha, last } = hz.burntIn(data.burnt.fires.filter((f) => f.country === "PT"), bounds(app.state.main));
      return `<p class="kinds"><span class="burnt">Perímetro ardido</span></p>
        <small>${count ? `${fmt(count, 0)} fogos em Portugal nesta vista, ${fmt(ha, 0)} ha. O mais recente é de ${hz.plainDate(last)}` : "Nenhum fogo em Portugal nesta vista"}</small>
        <small>${app.isWide(app.state.main) ? "Aproxime o mapa e toque" : "Toque"} numa área para ver a data e os hectares</small>
        <small>Desde ${hz.plainDate(data.burnt.since)}, só com ${data.burnt.minHa} ha ou mais. Os fogos pequenos não estão mapeados. Lido ${dayClock(data.burnt.readAt)}. Fonte: ${link("https://forest-fire.emergency.copernicus.eu/", "EFFIS, Copernicus")}, por satélite</small>`;
    },
  },
  caudal: {
    async load() { if (!(app.now() - data.riversAt < HOUR)) { data.rivers = await hz.loadRivers(); data.riversAt = app.now(); } },
    ready: () => data.rivers,
    draw(slot, group, main) {
      if (!main) return;
      for (const r of data.rivers) {
        const now = hz.riverAt(r, app.cursor());
        if (!now) continue;
        const [sign, text] = hz.RIVER_STATE[now.state], brief = app.isWide(slot.region);
        mark(r.at, `<span class="flow">${sign}${brief ? "" : ` ${hz.flow(now.value)}`}</span>`, group, `<strong>${esc(r.river)}</strong>, ${esc(r.place)}<br>Caudal modelado: ${hz.flow(now.value)} m³/s, ${text}<br>Habitual neste mês: ${hz.flow(now.usual[0])} a ${hz.flow(now.usual[1])}<br>Maior valor previsto: ${hz.flow(now.top.value)} em ${hz.plainDate(now.top.day).slice(0, 5)}`);
      }
    },
    legend() {
      const t = app.cursor(), rows = data.rivers.map((r) => {
        const now = hz.riverAt(r, t);
        if (!now) return `<li><strong>${esc(r.river)}</strong><small>Sem valor para este dia</small></li>`;
        const [sign, text] = hz.RIVER_STATE[now.state];
        return `<li><span><strong>${esc(r.river)}</strong> ${sign} ${hz.flow(now.value)}</span>${spark(r, now)}<small>${text} (${hz.flow(now.usual[0])} a ${hz.flow(now.usual[1])})</small></li>`;
      });
      return `<small>Caudal médio do dia do momento escolhido, em m³/s</small><ul class="plain flows">${rows.join("")}</ul>
        <small>Linha: 4 dias antes e 8 depois. Faixa: habitual neste mês, de 1997 a 2020</small>
        <small><strong>Modelo de cerca de 5 km, não é medição nem aviso de cheia.</strong> Não segue as descargas reais das barragens. Fonte: ${link("https://global-flood.emergency.copernicus.eu/", "GloFAS, Copernicus")}, via ${link("https://open-meteo.com/", "Open-Meteo")}</small>`;
    },
  },
  poeiras: {
    async load() {
      const region = app.state.main;
      let ask = data.asked.get(region);
      if (!ask || ask.failed || app.now() - ask.at > HOUR) {
        ask = { at: app.now(), promise: hz.loadDust(region) };
        data.asked.set(region, ask);
      }
      try { data.dust.set(region, await ask.promise); } catch (e) { ask.failed = true; throw e; }
    },
    ready: () => data.dust.get(app.state.main),
    missing: () => !data.asked.has(app.state.main),
    draw(slot, group, main) {
      const now = main && hz.dustAt(data.dust.get(slot.region), app.cursor());
      if (!now) return;
      for (const p of now.points) {
        const v = p[field];
        if (v === null) continue;
        const color = hz.dustColor(v), dark = hz.DUST_SCALE.colors.indexOf(color) > 2;
        mark(p.at, `<span class="dust" style="background:${color};color:${dark ? "#0B1216" : "#fff"}">${fmt(v, 0)}</span>`, group, `PM10: ${fmt(p.pm10, 0)} µg/m³<br>Das quais poeiras do deserto: ${p.dust === null ? "sem dados" : `${fmt(p.dust, 0)} µg/m³`}<br>Modelo, ${dayClock(now.t)}`);
      }
    },
    legend() {
      const now = hz.dustAt(data.dust.get(app.state.main), app.cursor()), { from, colors } = hz.DUST_SCALE;
      return `<div class="chips" role="group" aria-label="Valor a mostrar">${Object.entries(hz.DUST_FIELDS).map(([k, name]) => `<button type="button" data-dust="${k}" aria-pressed="${k === field}">${name}</button>`).join("")}</div>
        <div class="ramp">${colors.map((c, i) => `<span style="--c:${c}">${i ? from[i - 1] : `&lt;${from[0]}`}</span>`).join("")}</div>
        <small>${now ? `Concentração junto ao solo em µg/m³, ${dayClock(now.t)}` : "Sem previsão para esta hora"}</small>
        <small>Modelo de cerca de 45 km, não é medição. Fonte: ${link("https://atmosphere.copernicus.eu/", "CAMS, Copernicus")}, via ${link("https://open-meteo.com/", "Open-Meteo")}</small>`;
    },
  },
  ocorrencias: {
    async load() { [data.open, data.towns] = await Promise.all([loadOccurrences(), data.towns ?? loadTowns()]); },
    ready: () => data.open,
    draw(slot, group, main) {
      const { towns } = byTown(data.open.list, data.towns), brief = app.isWide(slot.region) || towns.length > 40;
      if (main) for (const { town, list } of towns) {
        const count = Object.entries(KINDS).map(([k, [name, letter]]) => [name, letter, list.filter((o) => o.kind === k).length]).filter(([, , n]) => n);
        mark(town.at, `<span class="open">${brief ? list.length : count.map(([, letter, n]) => `${letter}${n > 1 ? ` ${n}` : ""}`).join(" ")}</span>`, group,
          `<strong>Concelho: ${esc(town.name)}</strong><br>${list.slice(0, 6).map((o) => `${esc(o.name)}, desde ${since(o.start)}`).join("<br>")}${list.length > 6 ? `<br>e mais ${list.length - 6}` : ""}`);
      }
    },
    legend() {
      const { list, skipped, dataAt, readAt } = data.open, { unknown } = byTown(list, data.towns);
      return `<small>${list.length ? `${list.length} em aberto agora no continente` : "Nenhuma em aberto agora no continente"}, de perigos naturais</small>
        <ul class="plain">${Object.entries(KINDS).map(([k, [name, letter]]) => `<li><span class="letter">${letter}</span> ${name}: <strong>${list.filter((o) => o.kind === k).length}</strong></li>`).join("")}</ul>
        ${unknown.length || skipped ? `<small>${unknown.length + skipped} não colocadas no mapa ou com classificação desconhecida</small>` : ""}
        <small>A marca está no concelho, não no local. A causa nem sempre é o tempo. Só continente</small>
        <small>${dataAt ? `Dados de ${dayClock(dataAt)}` : `Lido ${dayClock(readAt)}`}. Fonte: ${link("https://prociv.gov.pt/", "ANEPC")}</small>`;
    },
  },
};
export const has = (key) => Object.hasOwn(LAYERS, key);
/** What was read for a layer, or undefined. The side panel shows the same data in words. */
export const read = (key) => LAYERS[key].ready();
export const occurrencesIn = (towns) => { const codes = new Set(towns.map((t) => t.code)); return byTown(data.open.list, data.towns).towns.filter(({ town }) => codes.has(town.code)).flatMap(({ list }) => list); };

const TITLES = { espanha: "Avisos de Espanha (AEMET)", ardida: "Área ardida, últimos 12 meses", caudal: "Caudal dos rios, modelo", poeiras: "Poeiras e PM10, modelo", ocorrencias: "Ocorrências em aberto" };
export const INFO = {
  espanha: `<p><strong>Avisos de Espanha</strong></p><p>Avisos da agência espanhola AEMET para as zonas junto a Portugal, no momento escolhido na linha do tempo. O nível é o da AEMET e lê-se na densidade do tracejado e no texto.</p>
    <p class="muted">Os critérios da AEMET não são os do IPMA: o mesmo tempo pode ter níveis diferentes dos dois lados da fronteira. São lidos pelo arquivo cerca de uma vez por hora. Uma alteração recente pode ainda não aparecer.</p>`,
  ardida: `<p><strong>Área ardida</strong></p><p>Perímetros dos fogos dos últimos 12 meses, delimitados pelo EFFIS em imagens de satélite, em Portugal e junto à fronteira.</p>
    <p class="muted">Os fogos pequenos muitas vezes não são mapeados, e aqui só entram os de 10 ha ou mais. Os contornos foram simplificados. Não são os números oficiais, que são do ICNF, e não mostra fogos ativos. A linha do tempo não altera esta camada.</p>`,
  caudal: `<p><strong>Caudal dos rios</strong></p><p>Estimativa do modelo GloFAS para seis pontos de grandes rios, comparada com o que o mesmo modelo dá para esse mês entre 1997 e 2020.</p>
    <p class="muted">Não é uma medição nem um aviso de cheia, e “acima do habitual” não quer dizer que haja cheia. Os pontos foram comparados com estações hidrométricas. O Sado ficou de fora, porque aí o modelo dá quase o triplo do medido. Para níveis medidos, veja o <a href="https://snirh.apambiente.pt/">SNIRH</a>.</p>`,
  poeiras: `<p><strong>Poeiras e PM10</strong></p><p>PM10 são as partículas até 10 µm, de qualquer origem: poeiras do deserto, sal do mar, fumo ou tráfego. A outra opção mostra só as poeiras do deserto.</p>
    <p class="muted">São valores de cada hora de um modelo, que não vê as ruas nem as fontes locais. Não se comparam diretamente com o limite legal, que é para a média de 24 h. Para valores medidos, veja o <a href="https://qualar.apambiente.pt/">QualAr</a>.</p>`,
  ocorrencias: `<p><strong>Ocorrências em aberto</strong></p><p>Ocorrências da Proteção Civil (ANEPC) ainda em aberto no continente, só as de perigos naturais: cheias e inundações, movimentos de massa, queda de árvores ou estruturas e incêndios rurais.</p>
    <p class="muted">Um registo diz que houve um pedido de intervenção, não a gravidade. A causa nem sempre é o tempo: uma árvore pode cair por doença. Algumas ficam abertas durante meses. Só é pedido o concelho, sem morada nem local. O arquivo do projeto guarda quando cada uma abre e fecha. A linha do tempo não altera esta camada. Em emergência ligue 112.</p>`,
};

const since = (t) => { const d = local(t); return `${hz.plainDate(d.date).slice(0, 5)} às ${d.time}`; };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const warningText = (w) => `Aviso ${hz.SPAIN_LEVELS[w.level][0]} da AEMET, ${hz.phenomenon(w.type)}, até ${dayClock(w.end + 1000)}`;

/** Density of the lines for each level of AEMET. */
function patterns() {
  if (document.getElementById("hatch1")) return;
  const line = (size, width, cross) => `<path d="M0 ${size}L${size} 0M-1 1L1 -1M${size - 1} ${size + 1}L${size + 1} ${size - 1}${cross ? `M0 0L${size} ${size}` : ""}" stroke="${LINE}" stroke-width="${width}"/>`;
  document.body.insertAdjacentHTML("beforeend", `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${[[12, 1], [7, 1.5], [7, 1.75, true]].map(([size, width, cross], i) =>
    `<pattern id="hatch${i + 1}" width="${size}" height="${size}" patternUnits="userSpaceOnUse">${line(size, width, cross)}</pattern>`).join("")}</defs></svg>`);
}
function label(at, text, group) {
  L.marker(at, { interactive: false, keyboard: false, icon: L.divIcon({ className: "hzmark", iconSize: [0, 0], html: `<span class="level">${text}</span>` }) }).addTo(group);
}
function mark(at, html, group, tip) {
  L.marker(at, { pane: "hazards", keyboard: false, icon: L.divIcon({ className: "hzmark", iconSize: [0, 0], html }) }).bindTooltip(tip, { direction: "top", offset: [0, -10] }).addTo(group);
}
/** Discharge of the days around, with the usual range of the month behind. */
function spark(river, now) {
  const w = 84, h = 26, days = river.days, top = Math.max(now.usual[1], ...days.map((d) => d.value)) * 1.05;
  const x = (i) => 2 + (i * (w - 4)) / (days.length - 1), y = (v) => h - 1 - (v / top) * (h - 3), i = days.findIndex((d) => d.day === now.day);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><rect x="0" width="${w}" y="${y(now.usual[1]).toFixed(1)}" height="${(y(now.usual[0]) - y(now.usual[1])).toFixed(1)}" fill="#8FA3AB" opacity=".35"/>
    <polyline points="${days.map((d, k) => `${x(k).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ")}" fill="none" stroke="${WATER}" stroke-width="1.5"/><circle cx="${x(i).toFixed(1)}" cy="${y(now.value).toFixed(1)}" r="2.5" fill="#fff"/></svg>`;
}

// ------------------------------------------------------------ used by app.js

export const load = (key) => LAYERS[key].load();

/** Draw the chosen layer on every map, only when something changed. */
export function draw() {
  const key = app.state.extra, layer = LAYERS[key], ready = layer?.ready();
  for (const slot of app.slots) {
    const main = slot === app.slots[0];
    // Burnt areas and occurrences do not follow the time, and the other layers change by the hour at most.
    const id = ready && slot.region ? `${key} ${slot.region} ${field} ${["ardida", "ocorrencias"].includes(key) ? "" : Math.floor(app.cursor() / (HOUR / 4))} ${app.small()}` : "";
    if (slot.hazardId === id && slot.hazardData === ready) continue;
    slot.hazardId = id;
    slot.hazardData = ready;
    slot.hazards?.clearLayers();
    if (!id) continue;
    if (!slot.map.getPane("hazards")) slot.map.createPane("hazards").style.zIndex = 450; // above the areas, which take the pointer
    slot.hazards ??= L.layerGroup().addTo(slot.map);
    layer.draw(slot, slot.hazards, main);
  }
  // Another region was opened. The request is made first, so that it is not made twice.
  if (layer?.missing?.()) { layer.load().catch(() => {}); app.reload(); }
}

/** Title and body of the legend. */
export function legend(key, failed) {
  const layer = LAYERS[key];
  return [TITLES[key], `${layer.ready() ? layer.legend() : failed ? "" : LOADING}${failed}`];
}
export function setField(name) { field = name; }
