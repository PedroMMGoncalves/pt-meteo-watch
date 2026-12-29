// Open occurrences of civil protection (ANEPC), only those of natural hazards, by municipality.
// The browser reads them when the layer is chosen; scripts/occurrences.py stores when they open and close.
// Addresses, localities and coordinates are never asked for.
import { get } from "./satellite.js";

const SERVICE = "https://services-eu1.arcgis.com/VlrHb7fn5ewYhX6y/arcgis/rest/services/OcorrenciasSite/FeatureServer/0/query?";

/** Name, letter on the map and codes of ANEPC's classification, each with a word of its name. The service sends code and name:
 *  when they do not match, the classification changed and the record is only counted.
 *  Left out: fires in buildings (2xxx), waste and fuel management (3109, 32xx), interrupted
 *  supplies (3303, 3305) and building parts that fall through bad condition (3311). */
export const KINDS = {
  agua: ["Cheias e inundações", "C", { 1101: /cheia/i, 1115: /galgamento/i, 1125: /enxurrada|aluvi/i, 3315: /inunda/i }],
  terra: ["Movimentos de massa", "M", { 3313: /movimento de massa/i }],
  queda: ["Queda de árvores ou estruturas, vento e neve", "Q", { 1103: /vento/i, 1107: /nev/i, 3301: /rvore/i, 3309: /desabamento/i, 3329: /estrutura/i }],
  fogo: ["Incêndios rurais", "F", { 3101: /florestal/i, 3103: /mato/i, 3105: /agr/i }],
};
const CODES = Object.entries(KINDS).flatMap(([kind, [, , codes]]) => Object.entries(codes).map(([code, name]) => [+code, { kind, name }]));
const KIND_OF = new Map(CODES);

export function parseOccurrences(json) {
  if (!Array.isArray(json?.features) || json.exceededTransferLimit) throw new Error("Ocorrências com formato diferente ou incompletas");
  const all = json.features.map((f) => f.attributes);
  const list = all.filter((a) => KIND_OF.get(a.CodNatureza)?.name.test(a.Natureza ?? ""));
  if (all.length && !list.length) throw new Error("Classificação de ocorrências diferente");
  return { readAt: Date.now(), skipped: all.length - list.length, dataAt: all.reduce((t, a) => Math.max(t, a.DataDosDados ?? 0), 0) || null,
    list: list.map((a) => ({ kind: KIND_OF.get(a.CodNatureza).kind, name: a.Natureza.replace(/^\d+\s*-\s*/, ""), town: a.Concelho ?? "", start: a.DataOcorrencia })) };
}

const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
/** Occurrences together by municipality, at the point that the page uses for its forecast. */
export function byTown(list, towns) {
  const known = new Map(towns.filter((t) => t.code < "31").map((t) => [plain(t.name), t])), out = new Map(), unknown = [];
  for (const o of list) {
    const town = known.get(plain(o.town));
    if (!town) { unknown.push(o); continue; }
    if (!out.has(town.code)) out.set(town.code, { town, list: [] });
    out.get(town.code).list.push(o);
  }
  return { towns: [...out.values()], unknown };
}

/** The service can answer with a copy many hours old. An address that changes every 5 min
 *  avoids it, and still lets visitors share the recent answers. */
export async function loadOccurrences() {
  const query = new URLSearchParams({ where: `CodNatureza IN (${CODES.map(([code]) => code).join()})`,
    outFields: "CodNatureza,Natureza,Concelho,DataOcorrencia,DataDosDados", returnGeometry: "false", f: "json", _ts: Math.floor(Date.now() / 300e3) });
  return parseOccurrences(await (await get(SERVICE + query, { cache: "no-cache" })).json());
}
