// Rain rate from the radars of IPMA: mainland, Madeira and the Azores. The European composite has
// no islands and often lacks radars of the mainland. IPMA publishes one transparent image for each
// of the three areas every 5 min, about 5 min late on the islands and 7 on the mainland. The
// page may show these images but not read them (no CORS), so their colours are changed by an SVG
// filter, and the newest one is found by asking for the possible names.
import { SCALE } from "./radar.js";

const MIN = 60e3, STEP = 5 * MIN, RAD = Math.PI / 180;
const STORE = "https://www.ipma.pt/resources.www/transf/radar/";
/** Limits of the images as in the page of IPMA, and places of the radars. Those of the Azores
 *  were measured on the mosaic of IPMA; no echo in the images is farther than 302 km. */
export const RADARS = {
  por: { name: "Continente", of: "do continente", file: "por/pcr-", box: [[34.011513, -12.454795], [43.792862, -4.345465]], sites: [[40.845, -8.28], [39.071, -8.4], [37.305, -7.952]], scale: 0.5 },
  azo: { name: "Açores", of: "dos Açores", file: "azo/pcr_azo-", box: [[32.83497, -35.01827], [44.06629, -21.19264]], sites: [[39.476, -31.271], [38.73, -27.325], [37.823, -25.745]] },
  pst: { name: "Madeira", of: "da Madeira", file: "mad/pcr_pst-", box: [[30.01467, -19.87034], [35.96053, -12.89697]], sites: [[33.07, -16.33]] },
};
export const REACH = 300; // km
/** Radars of IPMA in each region of the page. */
export const radarsIn = (region) => ({ c: ["por"], a: ["azo"], m: ["pst"], p: ["por", "azo", "pst"], n: ["por", "azo", "pst"] })[region] ?? [];

export const url = (kind, t) => `${STORE}${RADARS[kind].file}${new Date(t).toISOString().slice(0, 16).replace(/:/g, "")}.png`;
/** Times that an image for time t can have, newest first: all of the last 30 min and, before
 *  that, one every 10 min, to ask for few names when the source stops. */
export function candidates(t, age, now) {
  const out = [];
  for (let x = Math.floor(Math.min(t, now - 4 * MIN) / STEP) * STEP; t - x <= age; x -= STEP) if (t - x <= 30 * MIN || x % (2 * STEP) === 0) out.push(x);
  return out;
}

/** Store of images. `load` resolves when the image of an address is ready and fails otherwise.
 *  A failure does not say why, so a missing image is asked for again: after 5 min if it was
 *  recent and could still be published, after 30 min if not. */
export function store(load) {
  const known = new Map(), key = (kind, x) => `${kind} ${x}`;
  const again = (e, x, now) => !e || (e.failed && now - e.failed >= (e.failed - x < 20 * MIN ? 5 : 30) * MIN);
  async function one(kind, x, now) {
    const k = key(kind, x), old = known.get(k);
    if (!again(old, x, now)) return old.job;
    const e = { failed: 0, ready: false, tried: Boolean(old) };
    known.set(k, e);
    e.job = load(url(kind, x)).then((image) => { Object.assign(e, { image, ready: true, tried: true }); }, () => { Object.assign(e, { failed: now, tried: true }); });
    await e.job;
    for (const [id, v] of known) { if (known.size <= 200) break; if (v.tried) known.delete(id); }
  }
  const at = (kind, t, age, now) => { const x = candidates(t, age, now).find((c) => known.get(key(kind, c))?.ready); return x === undefined ? null : { t: x, image: known.get(key(kind, x)).image }; };
  const newer = (kind, t, age, now) => { const f = at(kind, t, age, now); return candidates(t, age, now).filter((x) => !f || x > f.t); };
  return {
    /** Newest image that is here for time t, at most `age` old. */
    at,
    /** Whether a newer image may exist and was never asked for, or is on its way. */
    pending: (kind, t, age, now) => newer(kind, t, age, now).some((x) => !known.get(key(kind, x))?.tried),
    /** Whether it is time to ask for a newer image. */
    due: (kind, t, age, now) => newer(kind, t, age, now).some((x) => again(known.get(key(kind, x)), x, now)),
    /** Ask for the images for time t, three at a time from the newest, until one exists. */
    async find(kind, t, age, now) {
      const list = newer(kind, t, age, now);
      for (let i = 0; i < list.length; i += 3) {
        await Promise.all(list.slice(i, i + 3).map((x) => one(kind, x, now)));
        if (list.slice(i, i + 3).some((x) => known.get(key(kind, x))?.ready)) break;
      }
      return at(kind, t, age, now);
    },
    /** One image for each step of an animation, four at a time. */
    async all(kind, times, now) {
      const queue = [...new Set(times.map((t) => candidates(t, STEP, now)[0]).filter(Boolean))];
      await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await one(kind, queue.shift(), now); }));
    },
  };
}
export const images = store(async (address) => { const i = new Image(); i.src = address; await i.decode(); return i; });

// ------------------------------------------------------------------- colours

/** First value of blue less twice the red (the blue of the scale falls from 253 at 0.05 mm/h to
 *  zero near 6 mm/h) for no rain and for the classes 1 to 3. The scale of IPMA has limits at 0.1,
 *  0.5, 2, 4, 6, 10 and 30 mm/h; the one at 5 is halfway between 4 and 6. Rain below 0.1 is not
 *  drawn, as in the other radar. */
const BLUE = [200, 173, 56, 25], RED = 250, WARM = 68; // 10 mm/h from full red, 30 when green is 68 below red
const table = (f) => Array.from({ length: 256 }, (_, v) => (f(v) / 6).toFixed(4)).join(" ");
const byBlue = (v) => (BLUE.findIndex((x) => v >= x) + 5) % 5; // 0 to 3, or 4 below the last limit
/** The same steps as the filter, for a colour of IPMA: class of rain, or null for the coastline. */
export const classOf = (r, g, b) => (r + g + b === 0 ? null
  : Math.min(6, byBlue(Math.max(0, b - 2 * r)) + (r >= RED ? 1 : 0) + (r - g >= WARM ? 2 : 0)));
const func = (c, values) => `<feFunc${c} type="discrete" tableValues="${values}"/>`;
const channel = (i) => func("RGB"[i], [0, ...SCALE.colors.slice(1).map((c) => (parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16) / 255).toFixed(4))].join(" "));
/** Red, red less green and blue less twice the red; a class from each; their sum; its colour. */
export const filter = (id) => `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
<feColorMatrix values="1 0 0 0 0 1 -1 0 0 0 -2 0 1 0 0 9 9 9 0 0"/>
<feComponentTransfer>${func("R", table((v) => (v >= RED ? 1 : 0)))}${func("G", table((v) => (v >= WARM ? 2 : 0)))}${func("B", table(byBlue))}</feComponentTransfer>
<feColorMatrix values="1 1 1 0 0 1 1 1 0 0 1 1 1 0 0 9 9 9 9 -9"/>
<feComponentTransfer>${[0, 1, 2].map(channel).join("")}</feComponentTransfer></filter>`;

/** Colours of IPMA on both sides of each limit, and its strongest ones. */
export const SAMPLES = [[0, 64, 253], [0, 195, 201], [0, 198, 198], [0, 171, 175], [0, 167, 170], [0, 131, 99], [0, 149, 56], [0, 151, 55], [0, 193, 38], [0, 211, 25], [0, 213, 24],
  [35, 254, 35], [248, 255, 30], [255, 254, 29], [255, 188, 0], [255, 187, 0], [255, 110, 0], [244, 29, 0], [198, 1, 62], [228, 0, 177], [255, 0, 255], [0, 0, 0]];
/** The same colours, one pixel each, in a PNG like those of IPMA. These carry a gamma, which some
 *  browsers apply: the colours change a little, and with them the class. */
const SAMPLE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABYAAAABCAMAAADtua4qAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAAQlBMVEUAQP0Aw8kAxsYAq68Ap6oAg2MAlTgAlzcAwSYA0xkA1Rgj/iP4/x7//h3/vAD/uwD/bgD0HQDGAT7kALH/AP8AAACFuxKlAAAAH0lEQVR42mNgYGRiZmFlY+fg5OLm4eXjFxAUEhYRBQAHAgDotHIXgwAAAABJRU5ErkJggg==";
const FILTER = "islandrain", onCanvas = () => "filter" in CanvasRenderingContext2D.prototype;

/** Draw an image with the colours of this page. The canvas works with standard colours whatever
 *  the screen is, unlike a CSS filter in Edge and Chrome, which gives wrong classes on screens
 *  with a wide gamut. Safari has no filter in the canvas, and there CSS changes the colours. */
export async function paint(canvas, image, scale = 1) {
  const raw = onCanvas() ? await createImageBitmap(image, { colorSpaceConversion: "none" }) : image;
  if (canvas.wanted && canvas.wanted !== image) return; // another image was asked for meanwhile
  canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (onCanvas()) ctx.filter = `url(#${FILTER})`; else canvas.style.filter = `url(#${FILTER})`;
  ctx.imageSmoothingEnabled = false; // a mean of two colours would be another class of rain
  ctx.drawImage(raw, 0, 0, canvas.width, canvas.height);
  raw.close?.();
}

/** Put the filter in the page and see whether this browser gives the right colour to the samples.
 *  If not, the page draws nothing: a wrong class of rain is worse than none. */
export async function check() {
  document.body.insertAdjacentHTML("beforeend", `<svg width="0" height="0" aria-hidden="true" style="position:absolute">${filter(FILTER)}</svg>`);
  const n = SAMPLES.length, image = new Image(), canvas = document.createElement("canvas");
  image.src = onCanvas() ? SAMPLE : `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="1">${filter("f")}<g filter="url(#f)">${SAMPLES.map((c, i) => `<rect x="${i}" width="1" height="1" fill="rgb(${c})"/>`).join("")}</g></svg>`)}`;
  await image.decode();
  await paint(canvas, image);
  const got = canvas.getContext("2d").getImageData(0, 0, n, 1).data;
  return SAMPLES.every((c, i) => {
    const color = SCALE.colors[classOf(...c) ?? 0], p = got.subarray(4 * i, 4 * i + 4);
    // In a drawing Safari is one unit off, which it is not on the map: colours next to a limit do not count.
    if (!onCanvas() && classOf(c[0], c[1], c[2] - 1) !== classOf(c[0], c[1], c[2] + 1)) return true;
    return color ? p[3] > 250 && [0, 1, 2].every((k) => Math.abs(p[k] - parseInt(color.slice(1 + 2 * k, 3 + 2 * k), 16)) < 4) : p[3] < 5;
  });
}

// ------------------------------------------------------------------ coverage

const km = ([a, b], [c, d]) => 12742 * Math.asin(Math.sqrt(Math.sin(((a - c) * RAD) / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(((b - d) * RAD) / 2) ** 2));
/** Pixels of a Mercator image that the radars reach: 1 inside, 0 outside. */
export function reached(kind, [[s, w], [n, e]], width, height) {
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), top = merc(n), low = merc(s), out = new Uint8Array(width * height);
  for (let j = 0, k = 0; j < height; j++) {
    const lat = (2 * Math.atan(Math.exp(top - ((j + 0.5) / height) * (top - low))) - Math.PI / 2) / RAD;
    const near = RADARS[kind].sites.filter((x) => Math.abs(x[0] - lat) < 3);
    for (let i = 0; i < width; i++, k++) if (near.some((x) => km(x, [lat, w + ((i + 0.5) / width) * (e - w)]) < REACH)) out[k] = 1;
  }
  return out;
}
/** Lines around the area that the radars reach: the circles, without the parts inside another. */
export function coverage(kind) {
  const { sites } = RADARS[kind], lines = [];
  for (const site of sites) {
    const r = REACH / 6371, lat = site[0] * RAD;
    let line = null;
    for (let a = 0; a <= 360; a += 2) {
      const p = Math.asin(Math.sin(lat) * Math.cos(r) + Math.cos(lat) * Math.sin(r) * Math.cos(a * RAD));
      const point = [p / RAD, site[1] + Math.atan2(Math.sin(a * RAD) * Math.sin(r) * Math.cos(lat), Math.cos(r) - Math.sin(lat) * Math.sin(p)) / RAD];
      if (sites.some((s) => s !== site && km(s, point) < REACH)) line = null;
      else if (line) line.push(point);
      else lines.push((line = [point]));
    }
  }
  return lines.filter((l) => l.length > 1);
}
