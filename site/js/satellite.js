// EUMETSAT WMS: available images, newest time and frame addresses.
import { HOUR } from "./model.js";

const HOST = "https://view.eumetsat.int/geoserver/";
const MTG = "Meteosat (MTG), instrumento FCI";
const MSG = "Meteosat Segunda Geração (MSG), instrumento SEVIRI";

/** `layers` are drawn in order; `step` is the interval in minutes. EUMETSAT leaves out
 *  `msg_fes:rdt` and `mtg_fd:frp` without an error over other backgrounds, such as
 *  GeoColour: over `ir105_hrfi` they are drawn. */
export const PRODUCTS = {
  geocolour: { name: "Cor natural", layers: ["mtg_fd:rgb_geocolour"], step: 10, source: MTG,
    read: "Cores próximas do natural durante o dia (produto GeoColour). À noite, usa infravermelho." },
  ir: { name: "Nuvens, dia e noite", layers: ["mtg_fd:ir105_hrfi"], step: 10, source: `${MTG}, 10,5 µm, 1 km nominal`,
    read: "Imagem de infravermelho, que mostra temperatura. Quanto mais claro, mais frio e, em geral, mais alto o topo da nuvem. Funciona de dia e de noite." },
  lightning: { name: "Relâmpagos", layers: ["mtg_fd:ir105_hrfi", "mtg_fd:li_afa"], step: 10,
    source: "Meteosat (MTG), instrumento LI sobre infravermelho FCI",
    read: "A cor marca a área dos topos das nuvens iluminada por relâmpagos. Não indica onde o raio tocou o solo. Sem cor, não foi detetada atividade." },
  rain: { name: "Chuva estimada", layers: ["mtg_fd:ir105_hrfi", "mtg_fd:h40b"], step: 10,
    source: "Produto H40B: FCI calibrado com satélites de órbita baixa",
    read: "A cor marca chuva estimada por satélite, sobre a imagem de infravermelho. É uma estimativa: para valores medidos, veja as estações." },
  fog: { name: "Nevoeiro e nuvens baixas", layers: ["mtg_fd:rgb_fog"], step: 10, source: MTG,
    read: "Destinada à noite: nevoeiro e nuvens baixas surgem em tons de verde-claro a azulado. De dia, a leitura não é fiável." },
  dust: { name: "Poeiras", layers: ["mtg_fd:rgb_dust"], step: 10, source: MTG,
    read: "Poeiras em suspensão surgem em magenta ou rosa. Nuvens altas e espessas surgem em vermelho-escuro, e as finas quase pretas." },
  ash: { name: "Cinzas vulcânicas", layers: ["msg_fes:rgb_ash"], step: 15, source: `${MSG}, produto Ash RGB`,
    read: "Cinzas a vermelho ou rosa-forte, dióxido de enxofre a verde-vivo, e os dois juntos a amarelo. As nuvens altas surgem a castanho ou laranja e podem confundir-se com cinzas. Manchas rosa-pálido no fundo são normais. Funciona de dia e de noite. Não é um aviso de cinzas." },
  snow: { name: "Neve no solo", layers: ["mtg_fd:rgb_snow"], step: 10, sunlit: true, source: `${MTG}, produto Snow RGB`,
    read: "A neve no solo surge a vermelho. O nevoeiro e as nuvens baixas são brancos, e as nuvens altas são alaranjadas. Só mostra imagens entre as 10:00 e as 14:00 UTC, porque com o sol baixo as cores enganam. Fora dessas horas, fica a última. Debaixo de nuvens não se vê a neve." },
  vapour: { name: "Vapor de água", layers: ["msg_fes:wv062"], step: 15, source: `${MSG}, 6,2 µm`,
    read: "Mostra a humidade nas camadas médias e altas. Claro é húmido ou nublado, escuro é seco. Não representa as condições junto ao solo." },
  airmass: { name: "Massas de ar", layers: ["msg_fes:rgb_airmass"], step: 15, source: MSG,
    read: "Verde é ar quente, azul é ar frio, e tons avermelhados indicam ar seco a descer de grande altitude. Nuvens altas surgem brancas." },
  storms: { name: "Possíveis trovoadas", layers: ["mtg_fd:ir105_hrfi", "msg_fes:rdt"], step: 15,
    source: `${MSG}, produto RDT da NWC-SAF sobre infravermelho`,
    read: "O contorno vermelho marca nuvens que o produto identifica como convectivas, com potencial de trovoada. O número é a temperatura do topo, em °C. Nem todas produzem trovoada e uma célula recente pode ainda não estar assinalada." },
  fires: { name: "Pontos quentes", layers: ["mtg_fd:ir105_hrfi", "mtg_fd:frp"], step: 10,
    source: "Meteosat (MTG), produto FRP (energia radiativa) sobre infravermelho",
    read: "Os quadrados vermelhos marcam pontos muito quentes. Fogos pequenos ou debaixo de nuvens não aparecem. Indústrias ou reflexos podem originar falsos focos." },
  sentinel: { name: "Imagem detalhada do dia", layers: ["copernicus:daily_sentinel3ab_olci_l1_rgb_fulres"], step: 1440, daily: true,
    source: "Copernicus Sentinel-3A e 3B, instrumento OLCI, 300 m nominais",
    read: "Imagem de pormenor, montada com as passagens da manhã. Não mostra a situação atual. As faixas escuras são zonas sem passagem do satélite." },
};

/** Image extent of each region: west, south, east, north in degrees. */
const EXTENT = { n: [-70, 15, 30, 65], p: [-46, 20, 8, 51], c: [-18, 35, 2, 44], a: [-38, 32.5, -18, 43.5], m: [-20.5, 30.5, -13.5, 35] };
export const bounds = (r) => { const [w, s, e, n] = EXTENT[r]; return [[s, w], [n, e]]; };

const R = 6378137;
const mx = (lon) => (R * lon * Math.PI) / 180;
const my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const WIDTH = Math.min(window.innerWidth * Math.min(devicePixelRatio, 2), 1280) < 900 ? 900 : 1280;

/** Projected limits and size in pixels of the image of a region, for a WMS request. */
export function mapBox(region) {
  const [w, s, e, n] = EXTENT[region];
  const box = [mx(w), my(s), mx(e), my(n)].map(Math.round);
  const width = region === "p" || region === "n" ? 1600 : WIDTH; // the wide views need more pixels
  return { bbox: box.join(","), width, height: Math.round((width * (box[3] - box[1])) / (box[2] - box[0])) };
}

export function frameUrl(product, region, t) {
  const p = PRODUCTS[product];
  return `${HOST}wms?${new URLSearchParams({
    service: "WMS", version: "1.3.0", request: "GetMap", layers: p.layers.join(","),
    styles: p.layers.map(() => "").join(","), crs: "EPSG:3857", ...mapBox(region),
    format: "image/jpeg", bgcolor: "0x14202A", time: new Date(t).toISOString().slice(0, 19) + "Z" })}`;
}

/** Images that need the sun: the last one at or before t between 10 and 14 h UTC. With a low sun the
 *  high clouds get the red of the snow. */
export function sunny(t) {
  const day = Math.floor(t / (24 * HOUR)) * 24 * HOUR, from = day + 10 * HOUR, to = day + 14 * HOUR;
  return t < from ? to - 24 * HOUR : Math.min(t, to);
}
const lit = (product, t) => (PRODUCTS[product].sunlit ? sunny(t) : t);

/** Newest time that every layer of the product has. */
export async function newest(product) {
  const { layers, step } = PRODUCTS[product];
  const times = await Promise.all(layers.map(async (layer) => {
    const url = `${HOST}${layer.replace(":", "/")}/wms?service=WMS&version=1.3.0&request=GetCapabilities`;
    const xml = await (await get(url)).text();
    const t = Date.parse(xml.match(/<Dimension name="time" default="([^"]+)"/)?.[1]);
    if (Number.isNaN(t)) throw new Error("Hora da imagem em falta");
    return t;
  }));
  // The day of a daily image counts once its morning passes over the Azores are in.
  if (PRODUCTS[product].daily) return Math.floor((Math.min(...times) - 14 * HOUR) / (24 * HOUR)) * 24 * HOUR + 12 * HOUR;
  return lit(product, Math.floor(Math.min(...times) / (step * 60e3)) * step * 60e3);
}

/** Frame to show at time t: the last one available at or before it. */
export const frameAt = (product, t, latest) => {
  if (PRODUCTS[product].daily) return latest;
  const ms = PRODUCTS[product].step * 60e3;
  return lit(product, Math.min(latest, Math.floor(t / ms) * ms));
};
export function frames(product, now, latest) {
  if (PRODUCTS[product].daily) return [latest];
  const ms = PRODUCTS[product].step * 60e3, out = [];
  for (let t = Math.ceil((now - 3 * HOUR) / ms) * ms; t <= latest; t += ms) if (lit(product, t) === t) out.push(t);
  return out.length ? out : [latest];
}

/** GET with a time limit and one retry: the sources fail now and then. */
export async function get(url, options) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(25e3), ...options });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, reason: r.status === 429 ? await r.text().catch(() => "") : "" });
      return r;
    } catch (e) {
      if (attempt || e.status === 404 || e.status === 429) throw e; // another request would only add to the count
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
}

/** Images kept in memory. DWD does not let the browser keep them, and an animation that asked
 *  for each one again would move on before they arrive. */
const kept = new Map();
export const local = (url) => kept.get(url) ?? url;
export const has = (url) => kept.has(url);
export async function keep(urls, done, change = (blob) => blob) {
  const queue = [...new Set(urls)].filter((u) => !kept.has(u));
  await Promise.all([1, 2, 3, 4, 5, 6].map(async () => {
    for (let u; (u = queue.shift());) {
      try { kept.set(u, URL.createObjectURL(await change(await (await get(u)).blob()))); } catch (e) { console.error(e); }
      done?.();
    }
  }));
  for (const [u, blob] of kept) { if (kept.size <= 200) break; if (!urls.includes(u)) { URL.revokeObjectURL(blob); kept.delete(u); } }
  return urls.filter((u) => kept.has(u));
}

/** Load images, four at a time; resolves with the addresses that worked. `done` is called after each. */
const loaded = new Set();
export async function preload(urls, done) {
  const queue = urls.filter((u) => !loaded.has(u));
  const one = (u) => new Promise((ok) => {
    const img = new Image();
    img.onload = () => { loaded.add(u); ok(true); };
    img.onerror = () => ok(false);
    img.src = u;
  });
  const worker = async () => { for (let u; (u = queue.shift());) { (await one(u)) || (await one(u)); done?.(); } };
  await Promise.all([1, 2, 3, 4].map(worker));
  return urls.filter((u) => loaded.has(u));
}
