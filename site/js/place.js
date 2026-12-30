// The chosen place in three steps: region, district or island, and municipality.
// Pure functions, tested in tests/.
import { AREAS, esc, regionOf } from "./model.js";

export const NONE = { region: "", group: "", town: "" };
const NAMES = { "": "Portugal", c: "Continente", a: "Açores", m: "Madeira" };
export const regionOfTown = (town) => regionOf(town.areas[0]);
const byName = (a, b) => a.localeCompare(b, "pt");
export const groupsIn = (towns, region) => [...new Set(towns.filter((t) => regionOfTown(t) === region).map((t) => t.group))].sort(byName);

/** A place whose steps agree with each other; a step that does not is left out with those after it. */
export function clean(place, towns) {
  const region = place?.region in NAMES ? place.region : "";
  const group = region && groupsIn(towns, region).includes(place.group) ? place.group : "";
  const town = group && towns.some((t) => t.code === place.town && t.group === group) ? place.town : "";
  return { region, group, town };
}
export function ofTown(code, towns) {
  const town = towns.find((t) => t.code === code);
  return town ? { region: regionOfTown(town), group: town.group, town: code } : null;
}
/** Place for a warning area. In the Azores and Madeira an area can have several islands. */
export function ofArea(area, towns) {
  if (!(area in AREAS)) return null;
  const groups = [...new Set(towns.filter((t) => t.areas.includes(area)).map((t) => t.group))];
  return { region: regionOf(area), group: groups.length === 1 ? groups[0] : "", town: "" };
}
/** Municipalities of the place, all of them when nothing is chosen. */
export const townsOf = (place, towns) => towns.filter((t) => (place.town ? t.code === place.town : place.group ? t.group === place.group : !place.region || regionOfTown(t) === place.region));
/** Warning areas of the place, or null for the whole country. */
export function areasOf(place, towns) {
  if (!place.region) return null;
  if (!place.group) return Object.keys(AREAS).filter((a) => regionOf(a) === place.region);
  return [...new Set(townsOf(place, towns).flatMap((t) => t.areas))];
}
const shortGroup = (g) => g.replace(/^Ilha (da|do|das|de) (?=.)/, "");
export function nameOf(place, towns) {
  if (place.town) {
    const { name, group } = towns.find((t) => t.code === place.town);
    return name === group ? `${name}, município` : name;
  }
  return place.group || NAMES[place.region];
}

const option = (value, text, chosen) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(text)}</option>`;
/** Options of the three lists. The two last are empty until the step before is chosen. */
export function options(place, towns) {
  const island = place.region === "a" || place.region === "m";
  const names = towns.filter((t) => t.group === place.group).sort((a, b) => byName(a.name, b.name));
  return { label: island ? "Ilha" : "Distrito",
    region: Object.entries(NAMES).map(([k, n]) => option(k, n, place.region)).join(""),
    group: option("", place.region ? (island ? "Todas" : "Todos") : "–", place.group) + (place.region ? groupsIn(towns, place.region) : []).map((g) => option(g, shortGroup(g), place.group)).join(""),
    town: option("", place.group ? "Todos" : "–", place.town) + (place.group ? names : []).map((t) => option(t.code, t.name, place.town)).join("") };
}
