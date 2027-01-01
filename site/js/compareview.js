// The page that compares stations and years: reads the files and answers the controls.
// What it draws is in compare.js.
import * as cp from "./compare.js";
import { parseCsv } from "./episodes.js";
import * as csv from "./export.js";
import * as hs from "./history.js";
import * as wv from "./waves.js";

export const FRAME = `<div id="siderows"></div><p class="noprint"><button type="button" class="print" id="sideadd">Juntar série</button></p>
  <div class="statbar" id="sidebar"></div><p id="sidestate" role="status">A ler as estações…</p><section id="sidechart" hidden></section><section id="sidetable" hidden></section><section id="sidewaves" hidden></section>`;
/** Shown when the address has no series: a dry and a wet year in a gauge that measures as before. */
const EXAMPLE = "snirh-920685338:2017,snirh-920685338:2018";

export async function start(root, to, api, turn) {
  const $ = (id) => root.querySelector(`#${id}`), alive = () => api.current(turn), s = { m: to.measure, list: cp.parseList(to.list), usual: true };
  if (!s.list.length) s.list = cp.parseList(EXAMPLE);
  let stations, loss, waves, job = 0;
  const months = (id) => api.read(`months/${id}.csv`, hs.parseRows, api.HISTORY).then((r) => r ?? []);
  const fail = (e) => { console.error(e); if (alive()) $("sidestate").innerHTML = 'Não foi possível ler as estações. Verifique a ligação e <a href="" id="again">tente de novo</a>.'; };
  try {
    const [all, less] = await Promise.all([api.read("stations.csv", hs.parseRows, api.HISTORY), api.read("loss.csv", hs.parseRows, api.HISTORY)]);
    stations = new Map(all.filter((x) => x.area).map((x) => [x.id, x])); loss = new Map((less ?? []).map((r) => [r.id, r]));
  } catch (e) { return fail(e); }
  if (!alive()) return;
  s.list = s.list.filter((x) => stations.has(x.id));
  if (!s.list.length) s.list = cp.parseList(EXAMPLE);

  async function draw(focus) {
    const mine = ++job;
    $("sidestate").textContent = "A ler os valores…";
    let files;
    try { files = await Promise.all(s.list.map((x) => months(x.id))); } catch (e) { if (mine === job) fail(e); return; }
    if (!alive() || mine !== job) return;
    const years = files.map((f) => cp.yearsOf(f, s.m));
    const series = s.list.map((x, k) => ({ ...x, name: stations.get(x.id).name, values: cp.yearOf(files[k], x.year, s.m), usual: cp.usualOf(files[k], s.m) }));
    // The waves are an addition: the page works without them
    const found = s.m in wv.KINDS ? wv.wavesOf(series, s.m, ...(waves ??= await Promise.all(["waves", "waves-base"].map((f) => api.read(`${f}.csv`, parseCsv, api.HISTORY).then((r) => r ?? []))).catch((e) => { console.error(e); return null; })) ?? [[], []]) : [];
    if (!alive() || mine !== job) return;
    const lanes = wv.lanesSvg(found);
    // The usual values of a station, once, as one more series
    const withUsual = () => [...series, ...(s.usual ? series.filter((x, k) => x.usual && series.findIndex((o) => o.id === x.id) === k).map((x) => ({ ...x, year: cp.usualName(x.usual), values: x.usual.values, usual: undefined })) : [])];
    $("sidestate").textContent = "";
    $("siderows").innerHTML = s.list.map((x, k) => `<div class="siderow"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">${cp.mark(k, 12, 12, 7)}</svg>
      <select data-k="${k}" data-part="id" id="side${k}id" aria-label="Estação da série ${k + 1}">${cp.stationOptions([...stations.values()], x.id)}</select>
      <select data-k="${k}" data-part="year" id="side${k}year" aria-label="Ano da série ${k + 1}">${(years[k].includes(x.year) ? years[k] : [x.year, ...years[k]]).map((y) => `<option${y === x.year ? " selected" : ""}>${y}</option>`).join("")}</select>
      ${s.list.length > 1 ? `<button type="button" class="print" data-out="${k}" aria-label="Retirar a série ${k + 1}">✕</button>` : ""}</div>`).join("");
    $("sideadd").hidden = s.list.length >= cp.MOST;
    $("sidebar").innerHTML = `<div class="kinds" role="group" aria-label="Medida">${Object.entries(cp.MEASURES).map(([k, v]) => `<button type="button" id="side-${k}" data-m="${k}" aria-pressed="${k === s.m}">${v[0]}</button>`).join("")}</div><label class="tick"><input type="checkbox" id="sideusual"${s.usual ? " checked" : ""}>Mostrar o habitual</label>`;
    const [, unit, , title] = cp.MEASURES[s.m];
    $("sidechart").hidden = $("sidetable").hidden = false;
    $("sidechart").innerHTML = `<h3>${title}, ${unit}</h3>${cp.chartHtml(series, s.m, s.usual, lanes ? { svg: lanes, height: wv.LANE * found.filter((x) => x.known.length).length + 8, keys: wv.keyHtml(found) } : undefined)}`;
    $("sidewaves").hidden = !found.length;
    $("sidewaves").innerHTML = !found.length ? "" : waves?.[1].length ? wv.tableHtml(found, s.m) : "<h3>Ondas de calor e de frio</h3><p>Não foi possível ler as ondas de calor e de frio.</p>";
    $("sidetable").innerHTML = `<h3>Valores</h3>${csv.box([{ label: "Tabela e gráfico", excel: true, name: csv.bookName("comparar", cp.MEASURES[s.m][0], ...series.map((x) => `${x.name}-${x.year}`)), make: async () => (await import("./book.js")).compareBook({ series: withUsual(), measure: s.m, url: location.href }) }, { label: `${cp.MEASURES[s.m][0]}, séries desta página`, name: csv.fileName("comparar", cp.MEASURES[s.m][0], ...series.map((x) => `${x.name}-${x.year}`)), make: () => csv.compareCsv(withUsual(), s.m) }])}${cp.tableHtml(series, s.m, s.usual)}${cp.notesHtml(series, s.m, loss)}<p class="muted">Fontes: SNIRH, Agência Portuguesa do Ambiente; IPMA (séries longas). Valores verificados e resumidos por esta página.</p>`;
    history.replaceState(null, "", cp.link(s.list, s.m));
    if (focus) $(focus)?.focus({ preventScroll: true });
  }
  $("siderows").addEventListener("change", async (e) => {
    const x = s.list[e.target.dataset.k], id = e.target.id;
    x[e.target.dataset.part] = e.target.value;
    if (e.target.dataset.part === "id") try { const y = cp.yearsOf(await months(x.id), s.m); if (y.length && !y.includes(x.year)) x.year = y[0]; } catch (err) { return fail(err); }
    draw(id);
  });
  $("siderows").addEventListener("click", (e) => { const k = e.target.closest("[data-out]")?.dataset.out; if (k !== undefined) { s.list.splice(+k, 1); draw("side0id"); } });
  $("sideadd").addEventListener("click", async () => {
    const x = s.list.at(-1), used = s.list.filter((o) => o.id === x.id).map((o) => o.year);
    try { const f = await months(x.id), free = cp.yearsOf(f, s.m).filter((y) => !used.includes(y)); s.list.push({ id: x.id, year: free.find((y) => !cp.yearOf(f, y, s.m).includes(null)) ?? free[0] ?? x.year }); } catch (e) { return fail(e); }
    draw(`side${s.list.length - 1}id`);
  });
  $("sidebar").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) { s.m = b.dataset.m; draw(b.id); } });
  $("sidebar").addEventListener("change", (e) => { if (e.target.id === "sideusual") { s.usual = e.target.checked; draw("sideusual"); } });
  await draw();
}
