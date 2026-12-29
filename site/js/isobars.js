// Isobars drawn from pressure values. Pure functions, tested in tests/.

/** Cubic weights of the four values around a position between the second and the third. */
const cubic = (f) => [((2 - f) * f - 1) * f / 2, ((3 * f - 5) * f * f + 2) / 2, ((4 - 3 * f) * f + 1) * f / 2, (f - 1) * f * f / 2];

/** Part of a regular grid inside `box`, with a margin, and `k` times finer: isobars from
 *  the original points would have visible corners. */
export function refine({ xs, ys }, values, [[s, w], [n, e]], k) {
  const cut = (axis, a, b) => {
    const step = axis[1] - axis[0], first = Math.max(0, Math.floor((a - axis[0]) / step) - 1), last = Math.min(axis.length - 1, Math.ceil((b - axis[0]) / step) + 1);
    return Array.from({ length: (last - first) * k + 1 }, (_, i) => {
      const i0 = Math.min(first + Math.floor(i / k), axis.length - 2), f = first + i / k - i0;
      return { at: axis[0] + (first + i / k) * step, index: [-1, 0, 1, 2].map((d) => Math.min(axis.length - 1, Math.max(0, i0 + d))), weight: cubic(f) };
    });
  };
  const across = cut(xs, w, e), up = cut(ys, s, n), W = xs.length, out = new Float32Array(across.length * up.length);
  const rows = new Map(); // rows of the original grid, already finer from west to east
  const row = (j) => {
    if (!rows.has(j)) rows.set(j, Float32Array.from(across, ({ index, weight }) => index.reduce((sum, i, q) => sum + values[j * W + i] * weight[q], 0)));
    return rows.get(j);
  };
  up.forEach(({ index, weight }, y) => {
    const four = index.map(row);
    for (let x = 0; x < across.length; x++) out[y * across.length + x] = four[0][x] * weight[0] + four[1][x] * weight[1] + four[2][x] * weight[2] + four[3][x] * weight[3];
  });
  return { xs: across.map((c) => c.at), ys: up.map((c) => c.at), values: out };
}

/** Lines of equal value at every multiple of `step`: [{level, line: [[lat, lon], …]}]. Closed
 *  lines less than `least` degrees wide are left out: over mountains, pressure reduced to sea
 *  level has many that mean nothing. */
export function contours({ xs, ys, values }, step, least = 0) {
  const W = xs.length, H = ys.length, out = [];
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let level = Math.ceil(lo / step) * step; level <= hi; level += step) {
    const next = new Map(), point = new Map(), inner = new Set(); // sides of the cells crossed by the line
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
      const k = j * W + i, a = values[k], b = values[k + 1], c = values[k + W + 1], d = values[k + W];
      const above = (a >= level) + (b >= level) + (c >= level) + (d >= level);
      if (!above || above === 4) continue;
      const sides = [];
      const side = (p, q, key, lat, lon) => { if ((p >= level) !== (q >= level)) { point.set(key, [lat, lon]); sides.push([q >= level, key]); } };
      const x = xs[i], y = ys[j], dx = xs[i + 1] - x, dy = ys[j + 1] - y, f = (p, q) => (level - p) / (q - p);
      side(a, b, k * 2, y, x + dx * f(a, b));
      side(b, c, (k + 1) * 2 + 1, y + dy * f(b, c), x + dx);
      side(c, d, (k + W) * 2, y + dy, x + dx * (1 - f(c, d)));
      side(d, a, k * 2 + 1, y + dy * (1 - f(d, a)), x);
      sides.forEach(([enters, key], q) => { if (enters) { const to = sides[(q + 1) % sides.length][1]; next.set(key, to); inner.add(to); } });
    }
    const follow = (key) => {
      const line = [point.get(key)];
      while (next.has(key)) { const to = next.get(key); next.delete(key); key = to; line.push(point.get(key)); }
      const closed = line[0] === line.at(-1), size = (q) => Math.max(...line.map((p) => p[q])) - Math.min(...line.map((p) => p[q]));
      if (line.length > 4 && !(closed && Math.max(size(0), size(1)) < least)) out.push({ level, line });
    };
    for (const key of [...next.keys()]) if (!inner.has(key)) follow(key); // lines that start at the edge
    for (const key of [...next.keys()]) if (next.has(key)) follow(key); // closed lines
  }
  return out;
}

/** Places for the values: where each line crosses one of a few fixed meridians, or parallels
 *  when it runs from north to south, so that they move little from one hour to the next. */
export function labels(list, [[s, w], [n, e]], step) {
  const out = [], near = (e - w) * 0.035;
  for (const { level, line } of list) {
    const turn = Math.round(level / step);
    for (let q = 0; q < 8; q++) {
      const axis = q < 5 ? 1 : 0, from = axis ? w : s, size = axis ? e - w : n - s;
      const fixed = from + size * (axis ? [0.2, 0.5, 0.8, 0.35, 0.65][(turn * 2 + q) % 5] : [0.5, 0.35, 0.65][(turn + q) % 3]);
      const i = line.findIndex((p, j) => j && (p[axis] - fixed) * (line[j - 1][axis] - fixed) <= 0 && p[0] > s && p[0] < n && p[1] > w && p[1] < e);
      if (i < 0) continue;
      const [lat, lon] = line[i];
      if (out.some((o) => Math.abs(o.lat - lat) < near && Math.abs(o.lon - lon) < near * 1.6)) continue;
      out.push({ level, lat, lon });
      break;
    }
  }
  return out;
}
