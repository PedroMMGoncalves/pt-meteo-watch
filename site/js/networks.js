// The three networks of stations: which variables each one has, and their symbols. The shape
// says the network and the filling says the state, so neither depends on colour.
// Pure functions, tested in tests/.
export const NETS = { I: "IPMA", A: "Aeródromos", S: "SNIRH", T: "Todas" };
/** Name of the layer for each network. A variable that is not here is only measured by IPMA. */
const FIELD = { temp: { I: "temp", S: "snirh_temp" }, rain24: { I: "rain24", S: "snirh_rain" }, wind: { I: "wind", A: "gust", S: "snirh_wind" } };
export const netsOf = (variable) => Object.keys(FIELD[variable] ?? { I: variable });
export const has = (variable, net) => (net === "T" ? netsOf(variable).length > 1 : netsOf(variable).includes(net));
export const fieldOf = (variable, net) => FIELD[variable]?.[net] ?? variable;
/** Variable and network of a layer name, as kept in the shared links. */
export function ofField(field) {
  for (const [variable, nets] of Object.entries(FIELD)) for (const [net, name] of Object.entries(nets)) if (name === field) return { variable, net };
  return { variable: field, net: "I" };
}
/** Why a network cannot be chosen for a variable. */
export const missing = (variable) => (netsOf(variable).length === 1 ? "Só o IPMA tem esta variável." : has(variable, "A") ? "" : "Os aeródromos só têm vento.");

/** Long series of IPMA that no station of today surely continues (scripts/build_history.py). */
export const OLD = [["320", "Angra do Heroísmo", 38.66, -27.23, "1865", "2010"], ["360", "Ponta Delgada", 37.74, -25.67, "1865", "2010"], ["549", "Coimbra, Geofísico", 40.207, -8.417, "1865", "2010"], ["557", "Évora", 38.57, -7.9, "1871", "2008"]]
  .map(([code, name, lat, lon, from, to]) => ({ id: `ipma-${code}`, source: "IPMA", name, lat, lon, from, to }));
/** Closest long record, for a station of IPMA whose own is still short: a series of IPMA up to 10 km
 *  away, or else a station of SNIRH. */
export function longRecord({ lat, lon }, list, { km = 20, years = 20 } = {}) {
  const nearest = (some, most) => some.map((s) => ({ s, km: 111.2 * Math.hypot(lat - s.lat, (lon - s.lon) * Math.cos((lat * Math.PI) / 180)) })).filter((x) => x.km <= most).sort((a, b) => a.km - b.km)[0] ?? null;
  return nearest(OLD, 10) ?? nearest(list.filter((s) => s.id.startsWith("snirh-") && s.lat !== null && s.from && s.to.slice(0, 4) - s.from.slice(0, 4) >= years), km);
}
/** The place of the old series of IPMA is not exact, so they may be of the same station. */
export const notSame = (s) => (s.source === "IPMA" ? "Pode não ser a mesma estação" : "É outra estação");
export const longText = ({ s, km }, href) => `Histórico mais próximo: <a href="${href}">${s.name.replace(/[<&]/g, "")}</a> (${s.source === "IPMA" ? "IPMA" : "SNIRH"}), a ${Math.max(1, Math.round(km))} km, de ${s.from.slice(0, 4)} a ${s.to.slice(0, 4)}. ${notSame(s)}: os valores podem ser diferentes.`;
/** The way from a station on the map to its statistics, the same for the three networks. */
export const toStats = (href, what, more = "") => `<div class="tostats"><a class="cta" href="${href}">Estatísticas desta estação</a><small>${what}</small>${more ? `<small>${more}</small>` : ""}</div>`;

const n = (v) => +v.toFixed(1);
/** Outline of a symbol: circle for IPMA, triangle for aerodromes, square for SNIRH and diamond for Spain. */
export function shape(net, x, y, r) {
  if (net === "A") return `M${n(x)} ${n(y - 1.25 * r)}L${n(x + 1.2 * r)} ${n(y + 0.85 * r)}H${n(x - 1.2 * r)}Z`;
  if (net === "S") return `M${n(x - 0.9 * r)} ${n(y - 0.9 * r)}H${n(x + 0.9 * r)}V${n(y + 0.9 * r)}H${n(x - 0.9 * r)}Z`;
  if (net === "E") return `M${n(x)} ${n(y - 1.3 * r)}L${n(x + 1.3 * r)} ${n(y)}L${n(x)} ${n(y + 1.3 * r)}L${n(x - 1.3 * r)} ${n(y)}Z`;
  return `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
}

const DARK = "#0B1216", LIGHT = "#DCE8EC";
/** Drawing of each state, from back to front: relative size, filling, line, its width, and the
 *  colour and width of the outer line that separates it from any background. "" is the class colour. */
export const LOOKS = {
  none: [0.5, DARK, "#8FA3AB", 1.25, DARK, 1], // without a value
  other: [0.8, DARK, "#B4C4CC", 1.25, DARK, 1], // another network, when all are shown
  open: [1, DARK, LIGHT, 1.75, DARK, 1.25], // aerodrome without a reported gust
  ring: [1, DARK, "", 2, DARK, 1.25], // old value, or hours missing
  full: [1, "", DARK, 1.5, LIGHT, 1],
};
export const ORDER = Object.keys(LOOKS);
/** Radius and lines of a symbol. Small ones have thinner lines. */
export function styleOf(look, color, radius, selected) {
  const [size, fill, line, width, outer, edge] = LOOKS[look], thin = radius < 4 ? 0.5 : 1;
  const base = { radius: Math.max(look === "none" ? 1 : 2, radius * size), fill: fill || color, line: line || color, width: width * thin, outer, outerWidth: (width + 2 * edge) * thin };
  return selected ? { ...base, radius: radius + 3, line: "#fff", width: 3, outer: DARK, outerWidth: 6 } : base;
}
/** The same symbol for the legends and lists. */
export function icon(net, look = "full", color = "#6FD3B5") {
  const s = styleOf(look, color, 5.5), d = shape(net, 10, 10, s.radius);
  return `<svg class="sym" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="${s.outer}" stroke-width="${s.outerWidth}" stroke-linejoin="round"/><path d="${d}" fill="${s.fill}" stroke="${s.line}" stroke-width="${s.width}" stroke-linejoin="round"/></svg>`;
}

const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const km = ([a, b], s) => 111.2 * Math.hypot(a - s.lat, (b - s.lon) * Math.cos((a * Math.PI) / 180));
/** Name of the municipality of a station, from data/places.json and data/towns.json. */
export function towns(places, list) {
  const names = new Map((list ?? []).map((t) => [t.code, t.name]));
  return (s) => names.get(places?.[s.id]) ?? "";
}
/** Stations for the list: of a network and with words that start as the text. Those with that
 *  very name come first, then those with the words in the name, before those with them in the
 *  municipality; then those with a recent value, the nearest first when a point is given.
 *  `also` has the other names of a station, such as the code of an aerodrome, and `town` its municipality. */
export function pick(stations, { net = "T", text = "", at = null }) {
  const split = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean), words = split(text), whole = words.join(" ");
  const same = (s) => whole !== "" && split(s.name).join(" ") === whole;
  const inName = (s) => { const names = split(`${s.name} ${s.also ?? ""}`); return words.every((w) => names.some((x) => x.startsWith(w))); };
  return stations.filter((s) => {
    if (net !== "T" && s.net !== net) return false;
    const names = words.length ? split(`${s.name} ${s.also ?? ""} ${s.town ?? ""}`) : [];
    return words.every((w) => names.some((x) => x.startsWith(w)));
  })
    .map((s) => ({ ...s, km: at ? km(at, s) : null }))
    .sort((a, b) => same(b) - same(a) || (words.length ? inName(b) - inName(a) : 0) || !a.value - !b.value || (at ? a.km - b.km : a.name.localeCompare(b.name, "pt")));
}
