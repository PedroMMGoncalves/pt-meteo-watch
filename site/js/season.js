// Rain since 1 October against the other years of the same station. Pure functions, tested in tests/.
import { link } from "./history.js";
import { areaName, esc, fmt, fmtColumn } from "./model.js";
import { periodName } from "./stats.js";

const MONTHS = ["out", "nov", "dez", "jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set"];
const FIRST = [0, 31, 61, 92, 123, 151, 182, 212, 243, 273, 304, 335]; // place of the first day of each month
const INK = { total: "#5CC3F2", median: "#EFF5F7", driest: "#C99A6E", wettest: "#8FA31E", band: "#2E4752" };
const name = (year) => `${year}/${String((+year + 1) % 100).padStart(2, "0")}`;
/** Lower limit when days are missing */
const least = (r) => (r.missing > 0 ? "≥\u00a0" : "");
export const DOUBT = { low: "Muito abaixo das estações vizinhas: o udómetro pode estar entupido ou avariado.", high: "Muito acima das estações vizinhas: o udómetro pode estar avariado." };

/** Place among the years, from the nearest end: "3.º mais chuvoso de 21". */
export function placeText(r) {
  if (r.rank === null || r.rank === "") return "–";
  const dry = r.years - r.rank + 1;
  return r.rank <= dry ? `${r.rank}.º mais chuvoso de ${r.years}` : `${dry}.º mais seco de ${r.years}`;
}
/** Share of the usual rain, in %, or null */
export const share = (r) => (r.median > 0 ? (100 * r.total) / r.median : null);

export function chartHtml(r, curve) {
  const top = Math.max(...curve.flatMap((c) => [c.total ?? 0, c.p75, c.driest, c.wettest])), step = [10, 20, 50, 100, 200, 250, 500, 1000].find((n) => top / n <= 6) ?? 2000, hi = Math.ceil(top / step) * step || step;
  const x = (i) => +(50 + (864 * i) / 364).toFixed(1), y = (v) => +(290 - (270 * v) / hi).toFixed(1);
  const line = (k) => curve.map((c, i) => [c[k] ?? null, i]).filter(([v]) => v !== null).map(([v, i], n) => `${n ? "L" : "M"}${x(i)} ${y(v)}`).join("");
  const band = `${line("p75")}${curve.map((c, i) => `L${x(i)} ${y(c.p25)}`).reverse().join("")}Z`, last = curve.findLastIndex((c) => (c.total ?? null) !== null);
  let grid = "";
  for (let v = 0; v <= hi; v += step) grid += `<path class="grid" d="M50 ${y(v)}H914"/><text x="43" y="${y(v) + 4}" text-anchor="end">${fmt(v, 0)}</text>`;
  grid += MONTHS.map((m, i) => `<text x="${x((FIRST[i] + (FIRST[i + 1] ?? 365)) / 2)}" y="312" text-anchor="middle">${m}</text>`).join("");
  const stroke = (k, more = "") => `<path d="${line(k)}" fill="none" stroke="${INK[k]}" ${more}/>`;
  const key = (k, text, more = "") => `<li><svg viewBox="0 0 24 6" width="24" height="6" aria-hidden="true"><path d="M0 3h24" stroke="${INK[k]}" ${more}/></svg> ${text}</li>`;
  const thin = 'stroke-width="1.5"', dots = 'stroke-width="1.5" stroke-dasharray="2 3"', dash = 'stroke-width="2" stroke-dasharray="6 4"', thick = 'stroke-width="3"';
  return `<div class="scroll" tabindex="0" role="group" aria-label="Gráfico"><svg class="compare" viewBox="0 0 920 320" role="img" aria-label="Chuva acumulada desde 1 de outubro, em mm. Até ${periodName(r.to)}: ${least(r)}${fmt(r.total)} mm. Valor habitual: ${fmt(r.median)} mm.">
      <path d="${band}" fill="${INK.band}"/>${grid}${stroke("wettest", thin)}${stroke("driest", dots)}${stroke("median", dash)}${stroke("total", thick)}<circle cx="${x(last)}" cy="${y(curve[last].total)}" r="5" fill="${INK.total}"/></svg></div>
    <ul class="keys2">${key("total", name(r.season), thick)}${key("median", "Habitual (mediana)", dash)}<li><svg viewBox="0 0 24 10" width="24" height="10" aria-hidden="true"><path d="M0 0h24v10H0z" fill="${INK.band}"/></svg> Metade dos anos</li>${key("wettest", `${name(r.wettest)}, o mais chuvoso`, thin)}${key("driest", `${name(r.driest)}, o mais seco`, dots)}</ul>`;
}

/** Section of the page of one station. `r`: its row of season.csv. */
export function sectionHtml(r, curve) {
  if (!r || !curve?.length) return "";
  const pct = share(r), card = (title, value, note) => `<div class="stat"><span>${title}</span><strong>${value}</strong><small>${note}</small></div>`, [place, ...rest] = placeText(r).split(" ");
  return `<section class="season"><h3>Chuva desde 1 de outubro</h3>${r.doubt ? `<p><strong>Total duvidoso.</strong> ${DOUBT[r.doubt]} Por isso, não tem lugar entre os anos.</p>` : ""}
    <div class="cards">${card("Total", `${least(r)}${fmt(r.total)}\u00a0mm`, `até ${periodName(r.to)}${r.missing > 0 ? `, ${r.missing === 1 ? "falta 1 dia" : `faltam ${r.missing} dias`}` : ""}`)}${card("Habitual até esse dia", `${fmt(r.median)}\u00a0mm`, pct === null ? "" : `o total é ${fmt(pct, 0)} % deste valor`)}${r.doubt ? "" : card("Lugar", place, rest.join(" "))}</div>
    ${chartHtml(r, curve)}
    <p class="muted">Compara ${r.years - 1} épocas desta estação, desde ${name(r.since)}. O habitual é a mediana. Os anos mais seco e mais chuvoso são os que tinham menor e maior total neste mesmo dia.${r.left_out > 0 ? ` ${r.left_out === 1 ? "Ficou de fora uma época" : `Ficaram de fora ${r.left_out} épocas`} com totais incompatíveis com as estações vizinhas.` : ""} Ver <a href="#epoca">as outras estações</a>.</p></section>`;
}

/** Table of all stations. */
export function listHtml(rows, stations) {
  const by = new Map(stations.map((s) => [s.id, s])), list = rows.filter((r) => by.has(r.id)).sort((a, b) => !!a.doubt - !!b.doubt || (share(b) ?? 0) - (share(a) ?? 0));
  if (!list.length) return "<section><p>Nenhuma estação tem dados suficientes nesta época.</p></section>";
  const good = list.filter((r) => !r.doubt), above = good.filter((r) => share(r) > 100).length;
  return `<p class="muted">Chuva acumulada em cada estação do SNIRH na época de ${name(list[0].season)}, comparada com os outros anos da mesma estação até ao mesmo dia.</p>
    <section><h3>${above} de ${good.length} estações acima do habitual</h3><div class="scroll" tabindex="0" role="group" aria-label="Tabela"><table class="stats seasons"><thead><tr><th>Estação</th><th class="n">Face ao habitual</th><th class="n">Total, mm</th><th class="n">Habitual, mm</th><th>Lugar</th></tr></thead>
      <tbody>${list.map((r) => { const s = by.get(r.id), pct = share(r); return `<tr><td><a href="${link(r.id, "", false, "rain")}">${esc(s.name)}</a><small>${s.area ? `${esc(areaName(s.area))}, ` : ""}até ${+r.to.slice(8)}/${+r.to.slice(5, 7)}</small>${r.doubt ? `<small>Duvidoso. ${DOUBT[r.doubt]}</small>` : ""}</td><td class="n"><strong>${pct === null ? "–" : `${fmt(pct, 0)}\u00a0%`}${r.doubt ? " ?" : ""}</strong></td><td class="n">${least(r)}${fmtColumn(r.total, 1)}</td><td class="n">${fmtColumn(r.median, 1)}</td><td>${placeText(r)}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="muted">Só entram estações com pelo menos 10 épocas quase completas e no máximo 5 dias em falta nesta. ≥: faltam dias e o total é um mínimo. Nos udómetros que passaram a registar menos chuva, só conta desde 2002. O habitual é a mediana dos anos de cada estação, que não são os mesmos em todas.</p></section>`;
}
