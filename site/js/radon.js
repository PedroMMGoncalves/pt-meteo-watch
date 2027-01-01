// Radon susceptibility index by parish, as published. Pure functions, tested in tests/. hazardmap.js draws the layer.
import { get } from "./satellite.js";

/** One hue from dark to light, all lighter than the map, so that the lowest class does not look like missing data. Yellow, orange and red are only for warnings. */
export const CLASSES = [["Baixo", "#5F5191"], ["Moderado", "#9B7FD1"], ["Elevado", "#E6D3FF"]];
export const APA = "https://apambiente.pt/prevencao-e-gestao-de-riscos/mapa-de-suscetibilidade-ao-radao";
export const MADEIRA = "https://madeira.gov.pt//Portals/12/Documentos/Ambiente/Programas%20Ambientais/%c3%8dndice%20de%20Suscetibilidade%20ao%20Rad%c3%a3o%20por%20Freguesia_2711.pdf";

/** Studies with measurements inside buildings of the Azores: [address, authors and year, what they say]. Too few places for a map. */
export const AZORES = [
  ["https://www.lneg.pt/wp-content/uploads/2020/03/69_1773_ART_CG14_ESPECIAL_II.pdf", "Silva e outros, 2014", "Furnas e Ribeira Quente, 119 edifícios: médias anuais de 23 a 6403 Bq/m³"],
  ["https://www.lneg.pt/wp-content/uploads/2020/03/70_1774_ART_CG14_ESPECIAL_II.pdf", "Silva, Gaspar e Viveiros, 2014", "Ponta Delgada, um edifício: de 22 a 1082 Bq/m³"],
  ["https://opac.geologie.ac.at/ais312/dokumente/EGU/EGU2015-310.pdf", "Linhares e outros, 2015", "São Miguel: 115 Bq/m³ na zona hidrotermal das Furnas e 47 Bq/m³ numa zona sem essa atividade"],
  ["https://doi.org/10.1007/s10653-016-9893-2", "Linhares e outros, 2016", "Exposição ao radão numa zona hidrotermal e danos no ADN"],
];

/** Points of a ring, kept as a first point and changes, in units of 0.0001 degrees. */
function ring(list) {
  const out = [];
  for (let i = 0, x = 0, y = 0; i < list.length; i += 2) out.push([(x += list[i]) / 1e4, (y += list[i + 1]) / 1e4]);
  return [...out, out[0]];
}
/** GeoJSON of the parishes. The rings of one parish are one polygon, drawn with the even-odd rule. */
export function parse(rows) {
  if (!Array.isArray(rows) || !rows.every((r) => CLASSES[r[2]] && r[3]?.length)) throw new Error("Radão com formato diferente");
  return { type: "FeatureCollection", features: rows.map(([town, name, level, rings]) => ({ type: "Feature", properties: { town, name, level }, geometry: { type: "Polygon", coordinates: rings.map(ring) } })) };
}
export const count = (features) => features.reduce((a, f) => { a[f.properties.level]++; return a; }, [0, 0, 0]);

const crosses = ([x, y], points) => { let n = 0; for (let i = 1; i < points.length; i++) { const [x0, y0] = points[i - 1], [x1, y1] = points[i]; if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) n++; } return n; };
/** Parish at [longitude, latitude]. */
export const parishAt = (at, features) => features.find((f) => f.geometry.coordinates.reduce((n, r) => n + crosses(at, r), 0) % 2 === 1);
export const loadRadon = async () => parse(await (await get("data/radon.json")).json());
