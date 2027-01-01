// Radon susceptibility index by parish, as published. Pure functions, tested in tests/.
import { esc, fmt } from "./model.js";

const NAMES = ["Baixo", "Moderado", "Elevado"];
const APA = "https://apambiente.pt/prevencao-e-gestao-de-riscos/mapa-de-suscetibilidade-ao-radao", MADEIRA = "https://madeira.gov.pt//Portals/12/Documentos/Ambiente/Programas%20Ambientais/%c3%8dndice%20de%20Suscetibilidade%20ao%20Rad%c3%a3o%20por%20Freguesia_2711.pdf";

/** Number of parishes with low, moderate and high index in some municipalities. */
export const count = (data, codes) => codes.reduce((a, c) => a.map((n, i) => n + (data[c]?.[i].length ?? 0)), [0, 0, 0]);

/** Parishes of each class, the highest first. With one municipality, also their names. */
export function radonHtml(data, codes) {
  const n = count(data, codes), all = n[0] + n[1] + n[2], madeira = codes.filter((c) => c >= "31" && c < "40").length, one = codes.length === 1;
  if (!all) return '<p class="muted">Não foi encontrado este índice para os Açores.</p>';
  const rows = [2, 1, 0].filter((i) => n[i]).map((i) => `<li><span>${NAMES[i]}</span><strong>${fmt(n[i], 0)} ${n[i] === 1 ? "freguesia" : "freguesias"}</strong>${one ? `<small>${data[codes[0]][i].map(esc).join("; ")}</small>` : ""}</li>`).join("");
  const sources = [madeira < codes.filter((c) => data[c]).length && `<a href="${APA}">APA</a>, 2022`, madeira && `<a href="${MADEIRA}">Governo Regional da Madeira</a>, 2024`].filter(Boolean).join("; ");
  return `<ul class="facts">${rows}</ul><p class="muted">${one ? "" : "Escolha um município para ver as freguesias. "}O radão é um gás natural que vem do solo e se acumula em espaços fechados. O índice indica onde é mais provável haver edifícios com valores altos. Não diz o valor de um edifício: para isso é preciso medir. Não muda com o estado do tempo. Fonte: ${sources}.</p>`;
}
