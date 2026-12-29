// Drawing of the forecast grids: colour field and moving particles.
import { colorOf } from "./model.js";
import { blend, locate, sample } from "./forecast.js";

const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const unmerc = (y) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;

/** Paint the colour classes of one hour on a canvas that covers `bounds`. */
export function paintField(canvas, grid, values, scale, [[s, w], [n, e]]) {
  const W = 480, top = merc(n), H = Math.round((W * (top - merc(s))) / (((e - w) * Math.PI) / 180));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const rgb = new Map(scale.colors.map((c) => [c, [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))]));
  const ctx = canvas.getContext("2d"), image = ctx.createImageData(W, H);
  const columns = Array.from({ length: W }, (_, x) => locate(grid.xs, w + ((x + 0.5) / W) * (e - w)));
  for (let y = 0, k = 0; y < H; y++) {
    const row = locate(grid.ys, unmerc(top - ((y + 0.5) / H) * (top - merc(s))));
    for (let x = 0; x < W; x++, k += 4) {
      const v = row && columns[x] ? blend(values, grid.xs.length, columns[x], row) : NaN;
      if (Number.isNaN(v)) continue;
      const [r, g, b] = rgb.get(colorOf(scale, v));
      image.data[k] = r; image.data[k + 1] = g; image.data[k + 2] = b; image.data[k + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

const CELL = 10; // px between precomputed wind values
const AGE = 80; // frames
/** Particles that follow the wind over a Leaflet map. When movement is off, the same
 *  paths are drawn once, brighter towards the end the wind blows to. */
export function createParticles(map) {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
  canvas.className = "particles";
  canvas.setAttribute("aria-hidden", "true");
  map.getContainer().append(canvas);
  let wind = null, moving = true, frame = 0, last = 0, W = 0, H = 0, cols = 0, field = null, list = [];

  const at = (x, y) => {
    const k = (Math.floor(y / CELL) * cols + Math.floor(x / CELL)) * 2;
    return x >= 0 && y >= 0 && x < W && y < H ? k : -1;
  };
  function prepare() {
    const ratio = Math.min(devicePixelRatio, 2), size = map.getSize();
    W = size.x; H = size.y;
    canvas.width = W * ratio; canvas.height = H * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 1.3; ctx.lineCap = "round";
    cols = Math.ceil(W / CELL);
    const rows = Math.ceil(H / CELL);
    field = new Float32Array(cols * rows * 2);
    for (let r = 0, k = 0; r < rows; r++) for (let c = 0; c < cols; c++, k += 2) {
      const { lat, lng } = map.containerPointToLatLng([(c + 0.5) * CELL, (r + 0.5) * CELL]);
      field[k] = sample(wind.grid, wind.u, lng, lat) * 0.05; // km/h to px per frame
      field[k + 1] = -sample(wind.grid, wind.v, lng, lat) * 0.05;
    }
  }
  const spawn = (p) => { p.x = Math.random() * W; p.y = Math.random() * H; p.age = Math.random() * AGE; return p; };
  /** Move one particle and draw its path; false when it left the forecast. */
  function step(p) {
    const k = at(p.x, p.y);
    if (k < 0 || Number.isNaN(field[k])) return false;
    ctx.moveTo(p.x, p.y);
    p.x += field[k]; p.y += field[k + 1];
    ctx.lineTo(p.x, p.y);
    return true;
  }
  function tick(time) {
    frame = requestAnimationFrame(tick);
    if (time - last < 32) return;
    last = time;
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "rgba(0,0,0,.92)";
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.beginPath();
    for (const p of list) if (p.age++ > AGE || !step(p)) spawn(p).age = 0;
    ctx.stroke();
  }
  function still() {
    const paths = list.slice(0, Math.ceil(list.length / 2)).map((p) => ({ ...p }));
    for (let i = 1; i <= 16; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${i / 18})`;
      ctx.beginPath();
      for (const p of paths) step(p);
      ctx.stroke();
    }
  }
  function start() {
    cancelAnimationFrame(frame);
    canvas.hidden = !wind;
    if (!wind || !map.getSize().x) return;
    prepare();
    const count = Math.min(1300, Math.round((W * H) / 700));
    if (list.length !== count) list = Array.from({ length: count }, () => ({}));
    list.forEach(spawn);
    if (moving) frame = requestAnimationFrame(tick); else still();
  }
  map.on("movestart zoomstart", () => { cancelAnimationFrame(frame); canvas.hidden = true; });
  map.on("moveend zoomend resize", start);
  return {
    /** wind: {grid, u, v}, or null to remove the particles. */
    show(next) { if (wind?.u !== next?.u) { wind = next; start(); } },
    move(on) { if (moving !== on) { moving = on; start(); } },
  };
}
