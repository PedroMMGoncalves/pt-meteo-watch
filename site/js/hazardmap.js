// Draws the hazards of hazards.js on the maps, with their legends and explanations.
import * as L from "../vendor/leaflet/leaflet.js";
import * as hz from "./hazards.js";
import { areaAt, clock, dayClock, esc, fmt, HOUR, local } from "./model.js";
import { bounds, get } from "./satellite.js";
import * as rv from "./reservoirs.js";
import { loadMunicipalities } from "./extra.js";
import { byTown, KINDS, loadOccurrences } from "./occurrences.js";
import { loadTowns } from "./town.js";
import * as rd from "./radon.js";

let app; // {archive, slots, state, cursor, now, isWide, small, reload}
export const setup = (parts) => { app = parts; };

const data = { dust: new Map(), asked: new Map() };
let field = "pm10";
const LINE = "#B9C6FF", BURNT = "#EDE7DF", WATER = "#7CC8F2";
const link = (url, name) => `<a href="${url}">${name}</a>`;
const HERE = "Passe ou toque num município para ver os valores";
const RADON_HERE = "Passe ou toque numa freguesia para ver o índice";
const LOADING = "<small>A carregar…</small>";

/** What each layer needs, draws and says. `draw` fills an empty group for one map. */
const LAYERS = {
  terreno: {
    async load() {
      if (!(app.now() - data.groundAt < HOUR)) { data.ground = await hz.loadGround(app.archive); data.groundAt = app.now(); }
      [data.shapes, data.towns, data.burnt] = await Promise.all([data.shapes ?? loadMunicipalities(), data.towns ?? loadTowns(), data.burnt ?? hz.loadBurnt(app.archive)]);
    },
    ready: () => data.shapes && data.towns && data.burnt && data.ground,
    draw(slot, group, main) {
      const { ground } = data, day = hz.groundAt(ground, app.cursor(), app.now());
      if (!day || !(slot.region === "c" || app.isWide(slot.region))) return;
      patterns();
      // Under the stations and their names. The pointer is read by here(), as for the fire risk
      L.geoJSON(data.shapes, { pane: "fire", interactive: false,
        style: (f) => { const v = day.rain.get(f.properties.code), color = v === undefined ? null : hz.rainColor(v); return { color: "#0B1216", weight: app.isWide(slot.region) ? 0.3 : 1, opacity: 0.9, fillColor: color ?? "#22313A", fillOpacity: 0.9 }; } }).addTo(group);
      const wet = data.shapes.features.filter((f) => ground.towns[f.properties.code] && hz.isWet(ground.towns[f.properties.code]));
      if (wet.length && !(app.isWide(slot.region) && app.small())) L.geoJSON({ type: "FeatureCollection", features: wet }, { pane: "fire", interactive: false, style: { stroke: false, fillColor: "url(#wetdots)", fillOpacity: 1 } }).addTo(group);
      for (const f of data.burnt.fires) if (f.country === "PT") L.polygon(f.rings, { pane: "fire", color: BURNT, weight: slot.map.getZoom() < 9 ? 0.6 : 1, fillColor: "#1B1512", fillOpacity: 0.75, fillRule: "evenodd", interactive: false }).addTo(group);
    },
    legend() {
      const { ground } = data, day = hz.groundAt(ground, app.cursor(), app.now());
      if (!day) return `<small>${app.now() - ground.readAt > 12 * HOUR ? "A previsão guardada tem mais de 12 h e não é mostrada" : "Sem previsão para esta hora. A previsão cobre os próximos 3 dias"}</small>`;
      const { from, colors } = hz.RAIN_DAY, names = new Map(data.towns.map((t) => [t.code, t.name])), list = hz.together(ground, day), top = [...day.rain].reduce((a, b) => (b[1] > a[1] ? b : a));
      const facts = ([code, v]) => { const t = ground.towns[code]; return `<li><strong>${esc(names.get(code) ?? code)}</strong>: ${fmt(v, 0)} mm<small>${[hz.isWet(t) && `choveram ${fmt(t.d7, 0)} mm em 7 dias`, t.burnt >= hz.BURNT_HA && `arderam ${fmt(t.burnt, 0)} ha`].filter(Boolean).join(", ")}</small></li>`; };
      return `<small>Chuva prevista nas 24 h a partir de ${dayClock(day.from)}, em mm</small>
        <div class="ramp">${colors.map((c, i) => `<span style="--c:${c ?? "#22313A"}">${i ? from[i - 1] : `&lt;${from[0]}`}</span>`).join("")}</div>
        <p class="kinds"><span class="wet">Choveram ${hz.WET} mm ou mais em 7 dias</span><span class="burnt">Ardeu em 12 meses</span></p>
        <small id="groundhere">${HERE}</small>
        ${list.length ? `<small class="head">${hz.MUCH} mm ou mais, onde choveu muito ou ardeu</small><ul class="plain">${list.slice(0, 5).map(facts).join("")}</ul>${list.length > 5 ? `<small>e mais ${list.length - 5} ${list.length === 6 ? "município" : "municípios"}</small>` : ""}`
          : `<small>${top[1] < 1 ? "Sem chuva prevista neste período" : `Nenhum município com ${hz.MUCH} mm ou mais previstos onde choveu muito ou ardeu. O valor mais alto é de ${fmt(top[1], 0)} mm, em ${esc(names.get(top[0]) ?? top[0])}`}</small>`}
        <small><strong>Não é um aviso nem um nível de risco.</strong> Só continente. Chuva caída até ${hz.plainDate(ground.fallenTo)}. Fontes: ${link("https://www.dwd.de/", "ICON, DWD")}, via ${link("https://open-meteo.com/", "Open-Meteo")}; IPMA; EFFIS, Copernicus</small>`;
    },
  },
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
        ${state === "none" ? `<small>${t > spain.until ? "A AEMET ainda não publicou avisos para este dia" : "Dados com mais de 24 h: não são mostrados"}</small>` : rows.length ? `<ul class="plain">${rows.join("")}</ul>` : `<small>Sem avisos nestas zonas às ${clock(t)}${next < Infinity ? `. Próximo: ${dayClock(next)}` : ""}</small>`}
        <small>${state === "old" ? "Leitura atrasada: podem faltar avisos. " : ""}Lidos ${dayClock(spain.readAt)}. Só zonas perto de Portugal. Fonte: ${link("https://www.aemet.es/es/eltiempo/prediccion/avisos", "AEMET")}, via ${link("https://meteoalarm.org/", "MeteoAlarm")}. Não são avisos do IPMA</small>`;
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
  albufeiras: {
    async load() { if (!(app.now() - data.damsAt < HOUR)) { data.dams = await rv.load(get, app.archive, app.now()); data.damsAt = app.now(); } },
    ready: () => data.dams,
    draw(slot, group, main) {
      if (!main) return;
      const on = data.dams.filter((r) => r.volume !== null);
      for (const r of rv.apart(on, (r) => slot.map.project(r.at))) {
        const sign = r.doubt ? "?" : r.state ? rv.STATE[r.state][0] : "○";
        mark(r.at, `<span class="flow">${sign}${r.pct === null ? "" : ` ${fmt(r.pct, 0)} %`}</span>`, group, rv.tip(r));
      }
    },
    legend() {
      const on = data.dams.filter((r) => r.volume !== null), count = (k) => on.filter((r) => r.state === k).length, none = on.filter((r) => !r.state && !r.doubt).length;
      return `<small>Volume medido, em % do máximo registado em cada albufeira</small>
        <ul class="plain">${Object.entries(rv.STATE).map(([k, [sign, text]]) => `<li>${sign} ${text[0].toUpperCase()}${text.slice(1)}: <strong>${count(k)}</strong></li>`).join("")}${none ? `<li>○ Menos de 10 anos de dados: <strong>${none}</strong></li>` : ""}</ul>
        <small>Último valor de cada uma, até 30 dias. As maiores aparecem primeiro: aproxime o mapa para ver as outras</small>
        <small><strong>Não é um aviso de cheia.</strong> ${link("episodios.html#albufeiras", "Ver a tabela")}. Fonte: ${link("https://snirh.apambiente.pt/", "SNIRH")}</small>`;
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
  radao: {
    async load() { [data.radon, data.towns] = await Promise.all([data.radon ?? rd.loadRadon(), data.towns ?? loadTowns()]); },
    ready: () => data.radon,
    draw(slot, group) {
      if (slot.region === "a") return;
      // About 3000 parishes: a canvas is lighter than one element for each. The pointer is read by here()
      slot.radon ??= L.canvas({ pane: "fire", padding: 0.3 });
      // The parishes of Madeira are all of one class: lines between them show that each one has data.
      const lines = slot.region === "m" && slot.el.clientWidth > 300;
      L.geoJSON(data.radon, { pane: "fire", renderer: slot.radon, interactive: false,
        style: (f) => { const color = rd.CLASSES[f.properties.level][1]; return { color: lines ? "#1A1430" : color, weight: lines ? 1 : 0.5, opacity: 1, fillColor: color, fillOpacity: 1 }; } }).addTo(group);
    },
    legend() {
      const madeira = app.state.main === "m", n = rd.count(data.radon.features.filter((f) => madeira === f.properties.town > "31" || app.isWide(app.state.main)));
      const studies = `<ul class="plain studies">${rd.AZORES.map(([url, who, what]) => `<li><small>${link(url, who)}. ${what}</small></li>`).join("")}</ul><small>Nível de referência nacional: 300 Bq/m³</small>`;
      if (app.state.main === "a") return `<p>Açores: sem medições para todas as freguesias</p><small>Estudos locais, no interior de edifícios:</small>${studies}`;
      const total = n[0] + n[1] + n[2], only = n.indexOf(total); // all in one class: one sentence, and the colours as a key
      return `<small>Índice de suscetibilidade, por freguesia</small>${only < 0 ? "" : `<p>Todas as ${total} freguesias têm índice ${rd.CLASSES[only][0].toLowerCase()}</p>`}
        <ul class="plain radon">${rd.CLASSES.map(([name, color], i) => `<li><i style="background:${color}"></i>${name}${only < 0 ? `: <strong>${fmt(n[i], 0)}</strong> ${n[i] === 1 ? "freguesia" : "freguesias"}` : ""}</li>`).reverse().join("")}</ul>
        <small id="radonhere">${RADON_HERE}</small>
        <small><strong>Não diz o valor de um edifício:</strong> para isso é preciso medir. ${app.state.main === "c" ? "" : "Os índices do continente e da Madeira vêm de listas diferentes e podem não ser comparáveis. "}Fontes: ${link(rd.APA, "APA")}, 2022; ${link(rd.MADEIRA, "Governo Regional da Madeira")}, 2024. Limites: DGT</small>${app.isWide(app.state.main) ? `<details class="studies"><summary>Açores: sem medições para todas as freguesias. Ver 4 estudos locais</summary>${studies}</details>` : ""}`;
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
          `<strong>Município: ${esc(town.name)}</strong><br>${list.slice(0, 6).map((o) => `${esc(o.name)}, desde ${since(o.start)}`).join("<br>")}${list.length > 6 ? `<br>e mais ${list.length - 6}` : ""}`);
      }
    },
    legend() {
      const { list, skipped, dataAt, readAt } = data.open, { unknown } = byTown(list, data.towns);
      return `<small>${list.length ? `${list.length} em aberto agora no continente` : "Nenhuma em aberto agora no continente"}, de perigos naturais</small>
        <ul class="plain">${Object.entries(KINDS).map(([k, [name, letter]]) => `<li><span class="letter">${letter}</span> ${name}: <strong>${list.filter((o) => o.kind === k).length}</strong></li>`).join("")}</ul>
        ${unknown.length || skipped ? `<small>${unknown.length + skipped} não colocadas no mapa ou com classificação desconhecida</small>` : ""}
        <small>A posição indica o município, não o local exato. A causa nem sempre é meteorológica. Só continente</small>
        <small>${dataAt ? `Dados de ${dayClock(dataAt)}` : `Lido ${dayClock(readAt)}`}. Fonte: ${link("https://prociv.gov.pt/", "ANEPC")}</small>`;
    },
  },
};
export const has = (key) => Object.hasOwn(LAYERS, key);
/** What was read for a layer, or undefined. The side panel shows the same data in words. */
export const read = (key) => LAYERS[key].ready();
export const occurrencesIn = (towns) => { const codes = new Set(towns.map((t) => t.code)); return byTown(data.open.list, data.towns).towns.filter(({ town }) => codes.has(town.code)).flatMap(({ list }) => list); };

const TITLES = { terreno: "Chuva e terreno", espanha: "Avisos de Espanha (AEMET)", ardida: "Área ardida, últimos 12 meses", caudal: "Rios, caudal do modelo", albufeiras: "Albufeiras, volume medido", poeiras: "Poeiras, modelo", ocorrencias: "Ocorrências em aberto", radao: "Radão" };
export const INFO = {
  radao: `<p><strong>Radão</strong></p><p>Gás natural que vem do solo e das rochas e se acumula em espaços fechados. O índice oficial, em três classes, indica onde é mais provável haver edifícios com valores altos.</p>
    <p class="muted">Não prevê o valor de um edifício, que depende da construção e da ventilação: só uma medição o diz. Não muda com o estado do tempo, e a linha do tempo não altera esta camada. As freguesias são as de 2023, antes da separação de 2025. Os limites foram simplificados. Nos Açores não há medições para todas as freguesias, só estudos locais.</p>`,
  terreno: `<p><strong>Chuva e terreno</strong></p><p>Reúne três dados no mesmo mapa: a chuva prevista para as 24 h seguintes ao momento escolhido, a chuva dos últimos 7 dias e as áreas ardidas nos últimos 12 meses. A chuva forte causa mais facilmente cheias rápidas e deslizamentos onde o solo está saturado ou perdeu a vegetação.</p>
    <p class="muted">Não é um aviso nem um nível de risco: não considera o declive, o tipo de solo nem as linhas de água. A previsão é do modelo ICON para a sede do município: nas serras pode chover mais. A chuva caída é a estimativa do IPMA para o município. Nas áreas ardidas faltam os fogos com menos de 10 ha. Os limites de 20 mm, 50 mm e 100 ha só determinam o que aparece na lista e a ponteado.</p>`,
  espanha: `<p><strong>Avisos de Espanha</strong></p><p>Avisos da agência espanhola AEMET para as zonas junto a Portugal, no momento escolhido na linha do tempo. O nível é o da AEMET, indicado pela densidade do tracejado e no texto.</p>
    <p class="muted">Os critérios da AEMET não são os do IPMA: o mesmo tempo pode ter níveis diferentes dos dois lados da fronteira. São lidos pelo arquivo cerca de uma vez por hora. Uma alteração recente pode ainda não aparecer.</p>`,
  ardida: `<p><strong>Área ardida</strong></p><p>Perímetros dos fogos dos últimos 12 meses, delimitados pelo EFFIS em imagens de satélite, em Portugal e junto à fronteira.</p>
    <p class="muted">Os fogos pequenos muitas vezes não são mapeados, e aqui só entram os de 10 ha ou mais. Os contornos foram simplificados. Não são os números oficiais, que são do ICNF, e não mostra fogos ativos. A linha do tempo não altera esta camada.</p>`,
  caudal: `<p><strong>Rios (modelo)</strong></p><p>Estimativa do modelo GloFAS para seis pontos de grandes rios, comparada com os valores do mesmo modelo para esse mês entre 1997 e 2020.</p>
    <p class="muted">Não é uma medição nem um aviso de cheia, e “acima do habitual” não significa que haja cheia. Os pontos foram comparados com estações hidrométricas. O Sado foi excluído, porque o modelo indica quase o triplo do caudal medido. Para níveis medidos, veja o <a href="https://snirh.apambiente.pt/">SNIRH</a>.</p>`,
  albufeiras: `<p><strong>Albufeiras</strong></p><p>Último volume medido em cada albufeira do SNIRH. A percentagem é em relação ao volume mais alto registado. O habitual é a metade central dos anos desde 1990, para o mesmo mês.</p>
    <p class="muted">O máximo registado pode ser diferente da capacidade oficial. Uma albufeira cheia não significa que haja cheia nem descargas, que não estão nestes dados. Algumas têm um valor por dia, outras um por semana. A linha do tempo não altera esta camada.</p>`,
  poeiras: `<p><strong>Poeiras (modelo)</strong></p><p>PM10 são as partículas até 10 µm, de qualquer origem: poeiras do deserto, sal do mar, fumo ou tráfego. A outra opção mostra só as poeiras do deserto.</p>
    <p class="muted">São valores de cada hora de um modelo, que não representa as fontes locais, como o tráfego de uma rua. Não se comparam diretamente com o limite legal, que é para a média de 24 h. Para valores medidos, veja o <a href="https://qualar.apambiente.pt/">QualAr</a>.</p>`,
  ocorrencias: `<p><strong>Ocorrências em aberto</strong></p><p>Ocorrências da Proteção Civil (ANEPC) ainda em aberto no continente, só as de perigos naturais: cheias e inundações, movimentos de massa, queda de árvores ou estruturas e incêndios rurais.</p>
    <p class="muted">Um registo indica um pedido de intervenção, não a sua gravidade. A causa nem sempre é meteorológica: uma árvore pode cair por doença. Algumas ficam abertas durante meses. Só é lido o município, sem morada nem local. O arquivo do projeto regista a abertura e o fecho de cada uma. A linha do tempo não altera esta camada. Em emergência ligue 112.</p>`,
};

const since = (t) => { const d = local(t); return `${hz.plainDate(d.date).slice(0, 5)} às ${d.time}`; };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const warningText = (w) => `Aviso ${hz.SPAIN_LEVELS[w.level][0]} da AEMET, ${hz.phenomenon(w.type)}, até ${dayClock(w.end + 1000)}`;

/** Density of the lines for each level of AEMET. */
function patterns() {
  if (document.getElementById("hatch1")) return;
  const line = (size, width, cross) => `<path d="M0 ${size}L${size} 0M-1 1L1 -1M${size - 1} ${size + 1}L${size + 1} ${size - 1}${cross ? `M0 0L${size} ${size}` : ""}" stroke="${LINE}" stroke-width="${width}"/>`;
  document.body.insertAdjacentHTML("beforeend", `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${[[12, 1], [7, 1.5], [7, 1.75, true]].map(([size, width, cross], i) =>
    `<pattern id="hatch${i + 1}" width="${size}" height="${size}" patternUnits="userSpaceOnUse">${line(size, width, cross)}</pattern>`).join("")}<pattern id="wetdots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.7" fill="#fff" stroke="#0B1216" stroke-width=".6"/></pattern></defs></svg>`);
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
    const id = ready && slot.region ? `${key} ${slot.region} ${field} ${["ardida", "ocorrencias", "radao"].includes(key) ? "" : Math.floor(app.cursor() / (HOUR / 4))} ${app.small()}` : "";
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

/** Values of the municipality under the pointer, in the legend of rain and ground. */
export function here(at) {
  const radon = document.getElementById("radonhere");
  if (radon) {
    const found = at && rd.parishAt(at, data.radon.features)?.properties, main = app.state.main, p = found && (app.isWide(main) || (main === "m") === found.town > "31") ? found : null;
    radon.innerHTML = p ? `<strong>${esc(p.name)}</strong>${esc(data.towns.find((t) => t.code === p.town)?.name ?? "")}: índice ${rd.CLASSES[p.level][0].toLowerCase()}` : RADON_HERE;
    return;
  }
  const el = document.getElementById("groundhere"), day = el && at && data.ground && hz.groundAt(data.ground, app.cursor(), app.now());
  if (!day) return;
  const code = areaAt(at, data.shapes.features, true), town = data.ground.towns[code];
  el.innerHTML = town ? `<strong>${esc(data.towns.find((t) => t.code === code)?.name ?? code)}</strong><br>${hz.groundText(town, day.rain.get(code)).join("<br>")}` : HERE;
}
/** Title and body of the legend. */
export function legend(key, failed) {
  const layer = LAYERS[key];
  return [TITLES[key], `${layer.ready() ? layer.legend() : failed ? "" : LOADING}${failed}`];
}
export function setField(name) { field = name; }
