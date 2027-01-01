// Heat and cold waves in the comparison of stations and years. Pure functions, tested in tests/.
import { COLORS, mark } from "./compare.js";
import { esc, fmt } from "./model.js";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** Kinds of wave that go with each measure */
export const KINDS = { temp: ["heat", "cold"], tmax: ["heat"], tmin: ["cold"] };
const NAME = { heat: "Onda de calor", cold: "Onda de frio" };
const day = (d) => `${+d.slice(8)} ${MONTHS[d.slice(5, 7) - 1]}`;
/** Waves of each series in its year: [{k, name, year, list, known}]. `base`: series in which they could be looked for. */
export function wavesOf(series, m, waves, base) {
  return series.map((s, k) => ({ k, name: s.name, year: s.year, known: (KINDS[m] ?? []).filter((kind) => base.some((b) => b.id === s.id && b.kind === kind)),
    list: waves.filter((w) => w.id === s.id && KINDS[m]?.includes(w.kind) && w.from.slice(0, 4) <= s.year && w.to.slice(0, 4) >= s.year) }));
}
/** Place of a day in the chart, where each month has 72 units from 50. */
export function at(date, year, end) {
  if (date.slice(0, 4) < year) return 50;
  if (date.slice(0, 4) > year) return 914;
  const month = +date.slice(5, 7), size = new Date(Date.UTC(+year, month, 0)).getUTCDate();
  return 50 + 72 * (month - 1 + (+date.slice(8) - (end ? 0 : 1)) / size);
}
export const LANE = 16;
/** A row of bars for each series, above the chart: full for heat, outlined for cold. "" without any wave. */
export function lanesSvg(found) {
  if (!found.some((s) => s.list.length)) return "";
  // A series in which they could not be looked for has no row: an empty one would mean none
  return found.filter((s) => s.known.length).map((s, n, all) => {
    const y = -LANE * (all.length - n) - 4;
    return `${mark(s.k, 41, y + 6, 4)}<path class="grid" d="M50 ${y + 6}H914"/>${s.list.map((w) => {
      const a = at(w.from, s.year), b = at(w.to, s.year, true), heat = w.kind === "heat";
      return `<rect x="${a.toFixed(1)}" y="${y + 1}" width="${(b - a).toFixed(1)}" height="10" rx="1" fill="${heat ? COLORS[s.k] : "#10191E"}" stroke="${COLORS[s.k]}" stroke-width="2"><title>${esc(s.name)}, ${s.year}: ${NAME[w.kind].toLowerCase()} de ${day(w.from)} a ${day(w.to)}, ${w.days} dias</title></rect>`;
    }).join("")}`;
  }).join("");
}
export const keyHtml = (found) => {
  const has = (kind) => found.some((s) => s.list.some((w) => w.kind === kind)), sym = (fill) => `<svg viewBox="0 0 24 10" width="24" height="10" aria-hidden="true"><rect x="1" y="1" width="22" height="8" rx="1" fill="${fill}" stroke="#B4C4CC" stroke-width="2"/></svg>`;
  return `${has("heat") ? `<li>${sym("#B4C4CC")} Onda de calor</li>` : ""}${has("cold") ? `<li>${sym("none")} Onda de frio</li>` : ""}`;
};
export function tableHtml(found, m) {
  const kinds = KINDS[m];
  if (!kinds) return "";
  const title = kinds.length > 1 ? "Ondas de calor e de frio" : kinds[0] === "heat" ? "Ondas de calor" : "Ondas de frio";
  const rows = found.flatMap((s) => s.list.map((w) => ({ ...w, s }))), none = found.filter((s) => s.known.length && !s.list.length), unknown = [...new Set(found.filter((s) => !s.known.length).map((s) => esc(s.name)))];
  return `<h3>${title}</h3>${rows.length ? `<div class="scroll" tabindex="0" role="group" aria-label="Tabela das ondas"><table class="stats"><thead><tr><th>Série</th><th>Tipo</th><th>Início</th><th>Fim</th><th class="n">Dias</th><th class="n">Extremo, °C</th></tr></thead>
    <tbody>${rows.map((w) => `<tr><td>${esc(w.s.name)}, ${w.s.year}</td><td>${NAME[w.kind]}</td><td>${day(w.from)}${w.from.slice(0, 4) === w.s.year ? "" : ` ${w.from.slice(0, 4)}`}</td><td>${day(w.to)}${w.to.slice(0, 4) === w.s.year ? "" : ` ${w.to.slice(0, 4)}`}</td><td class="n">${fmt(w.days, 0)}</td><td class="n">${fmt(w.peak)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${none.length ? `<p>Nenhuma detetada: ${none.map((s) => `${esc(s.name)}, ${s.year}`).join("; ")}.</p>` : ""}
    ${unknown.length ? `<p>Sem anos suficientes para as calcular: ${unknown.join(", ")}.</p>` : ""}
    <p class="muted">${kinds.includes("heat") ? 'Onda de calor: 6 ou mais dias seguidos com a máxima mais de 5 °C acima da média das máximas desse mês em 1991-2020 (<a href="https://www.ipma.pt/pt/oclima/ondascalor/">definição do IPMA</a>). ' : ""}${kinds.includes("cold") ? `Onda de frio: ${kinds.includes("heat") ? "a mesma regra" : "6 ou mais dias seguidos com a mínima mais de 5 °C abaixo da média das mínimas desse mês em 1991-2020"}${kinds.includes("heat") ? ", com as mínimas abaixo da média" : ""}. ` : ""}São precisos 15 desses 30 anos. Um dia sem valor interrompe a contagem: pode haver ondas por detetar. Cálculo desta página, não do IPMA.</p>`;
}
