// Storms with a name: the measured values of their days, and links to photos of the damage kept by
// Arquivo.pt. No photo is copied or shown inside the page: the terms of Arquivo.pt do not allow
// its contents to be sent on to other sites, so each one opens there.
// Pure functions, tested in tests/.
import { esc } from "./model.js";
import { spanName } from "./event.js";
import { periodName } from "./stats.js";

export const link = (id) => `#tempestade=${esc(id)}`;
const FROM = { caption: "O local vem da legenda.", text: "O local vem do texto da página.", file: "O local vem do nome do ficheiro." };
const safe = (url, host) => { try { const u = new URL(url); return u.protocol === "https:" && (!host || u.hostname === host) ? esc(u.href) : ""; } catch { return ""; } };

export const listHtml = (list) => `<p class="muted">Tempestades com nome, com os valores medidos nesses dias e ligações a fotografias dos estragos.</p>
  <section><ul class="storms">${[...list].sort((a, b) => b.from.localeCompare(a.from)).map((s) => `<li><a href="${link(s.id)}">${esc(s.name)}</a><small>${spanName(s.from, s.to)}</small></li>`).join("")}</ul></section>`;

export const factsHtml = (storm) => `<section><h3>Valores registados</h3><div class="cards">${storm.facts.map((f) => `<div class="stat"><span>${esc(f.title)}</span><strong>${esc(f.value)}</strong><small>${esc(f.note)}. <a href="${safe(f.source)}">Fonte</a></small></div>`).join("")}</div>
  <p class="muted">Valores do IPMA e de notícias, não deste arquivo. O mapa e as tabelas usam as estações deste arquivo.</p>${storm.note ? `<p>${esc(storm.note)}</p>` : ""}</section>`;

/** Values that a comparison with the stations nearby shows to be wrong or very doubtful. They stay out of the lists. */
export const doubtHtml = (storm) => (storm.doubtful?.length ? `<p><strong>Excluídos destas listas, por serem duvidosos:</strong> ${storm.doubtful.map((d) => esc(d.text)).join("; ")}.</p>` : "");
export const trusted = (storm) => (row) => !storm.doubtful?.some((d) => d.id === row.id && d.variable === row.variable);

/** Photos by municipality. Only addresses of Arquivo.pt are shown. */
export function photosHtml(photos, towns, accessed) {
  const names = new Map(towns.map((t) => [t.code, t])), list = photos.filter((p) => names.has(p.town)).sort((a, b) => names.get(a.town).name.localeCompare(names.get(b.town).name, "pt"));
  const one = (p) => { const page = safe(p.page, "arquivo.pt"), image = safe(p.image, "arquivo.pt"); return !page || !image ? "" : `<li><h4>${esc([...new Set([names.get(p.town).name, names.get(p.town).group])].join(", "))}</h4><strong>${esc(p.title)}</strong>
      <small>${p.parish ? `Freguesia: ${esc(p.parish)}. ` : ""}${p.credit ? `Fotografia: ${esc(p.credit)}. ` : "Autor não indicado. "}Em ${esc(p.publisher)}, página guardada a ${periodName(p.archived)}. ${FROM[p.place_from] ?? ""}</small>
      <a href="${image}" aria-label="Ver fotografia no Arquivo.pt: ${esc(p.title)}">Ver fotografia</a><a href="${page}" aria-label="Ver página no Arquivo.pt: ${esc(p.title)}">Ver página</a></li>`; };
  return `<section><h3>Fotografias dos estragos</h3><ul class="photos">${list.map(one).join("")}</ul>
    <p class="muted">Fotografias selecionadas manualmente. Pertencem aos seus autores e não estão alojadas nesta página: abrem no Arquivo.pt, o que pode demorar alguns segundos. A freguesia só é indicada quando consta da fonte. [fonte: <a href="https://arquivo.pt/">Arquivo.pt</a>, ${accessed.split("-").reverse().join("/")}]</p></section>`;
}
