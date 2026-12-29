// Tileable procedural noise (CPU). Every lattice lookup wraps modulo the period, so any texture built from these
// functions repeats seamlessly. Used by textures.ts / pbr.ts to build albedo / height / roughness / AO / emissive maps.

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10); // quintic (C2-continuous)
const mod = (a: number, n: number) => ((a % n) + n) % n;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** integer hash → [0,1) */
export function ihash(x: number, y: number, s: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** periodic value noise → [0,1] */
export function vnoise(x: number, y: number, px: number, py: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fade(fx), v = fade(fy);
  const x0 = mod(ix, px), x1 = mod(ix + 1, px), y0 = mod(iy, py), y1 = mod(iy + 1, py);
  const a = ihash(x0, y0, s), b = ihash(x1, y0, s), c = ihash(x0, y1, s), d = ihash(x1, y1, s);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** periodic gradient (Perlin) noise → roughly [-1,1] */
export function gnoise(x: number, y: number, px: number, py: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const x0 = mod(ix, px), x1 = mod(ix + 1, px), y0 = mod(iy, py), y1 = mod(iy + 1, py);
  const g = (cx: number, cy: number, dx: number, dy: number) => { const a = ihash(cx, cy, s) * 6.2831853; return Math.cos(a) * dx + Math.sin(a) * dy; };
  const u = fade(fx), v = fade(fy);
  const n00 = g(x0, y0, fx, fy), n10 = g(x1, y0, fx - 1, fy), n01 = g(x0, y1, fx, fy - 1), n11 = g(x1, y1, fx - 1, fy - 1);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.41421356;
}

/** fractal Brownian motion of gradient noise → ~[0,1]. Period doubles per octave so it always tiles. */
export function fbm(x: number, y: number, px: number, py: number, oct: number, s: number, gain = 0.5): number {
  let a = 0.5, sum = 0, norm = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    sum += a * gnoise(x * f, y * f, px * f, py * f, s + i * 31);
    norm += a; a *= gain; f *= 2;
  }
  return clamp01(sum / norm * 0.5 + 0.5);
}

/** ridged multifractal → [0,1] (sharp creases: cracks, rock, bark) */
export function ridged(x: number, y: number, px: number, py: number, oct: number, s: number): number {
  let a = 0.5, sum = 0, norm = 0, f = 1;
  for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(gnoise(x * f, y * f, px * f, py * f, s + i * 17)); sum += a * n * n; norm += a; a *= 0.5; f *= 2; }
  return clamp01(sum / norm);
}

/** domain-warped FBM (Inigo Quilez style): f(p + k·fbm(p + k·fbm(p))) → organic, non-repeating-looking blotches → [0,1] */
export function warped(x: number, y: number, px: number, py: number, oct: number, s: number, amt = 1.5): number {
  const qx = fbm(x, y, px, py, oct, s + 101) * 2 - 1, qy = fbm(x + 5.2, y + 1.3, px, py, oct, s + 202) * 2 - 1;
  const rx = fbm(x + amt * qx + 1.7, y + amt * qy + 9.2, px, py, oct, s + 303) * 2 - 1, ry = fbm(x + amt * qx + 8.3, y + amt * qy + 2.8, px, py, oct, s + 404) * 2 - 1;
  return fbm(x + amt * rx, y + amt * ry, px, py, oct, s);
}

/** Worley / cellular noise: distance to nearest (f1) and second nearest (f2) feature point, plus the nearest cell id → [0,1) */
export const W = { f1: 0, f2: 0, id: 0, cx: 0, cy: 0 };
export function worley(x: number, y: number, px: number, py: number, s: number, jitter = 1) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0, bx = 0, by = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j, wx = mod(cx, px), wy = mod(cy, py);
    const rx = 0.5 + (ihash(wx, wy, s) - 0.5) * jitter, ry = 0.5 + (ihash(wx, wy, s + 57) - 0.5) * jitter;
    const dx = cx + rx - x, dy = cy + ry - y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < f1) { f2 = f1; f1 = d; id = ihash(wx, wy, s + 913); bx = cx + rx; by = cy + ry; } else if (d < f2) f2 = d;
  }
  W.f1 = f1; W.f2 = f2; W.id = id; W.cx = bx; W.cy = by;
  return W;
}

/** Low-resolution noise field sampled bilinearly (wrap): lets expensive warped FBM run at 1/16 of the pixel cost. */
export class Field {
  data: Float32Array;
  constructor(public w: number, public h: number, fn: (u: number, v: number) => number) {
    this.data = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.data[y * w + x] = fn(x / w, y / h);
  }
  at(u: number, v: number): number {
    const x = (u - Math.floor(u)) * this.w, y = (v - Math.floor(v)) * this.h;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, x1 = (x0 + 1) % this.w, y1 = (y0 + 1) % this.h;
    const d = this.data, w = this.w;
    return lerp(lerp(d[y0 * w + x0], d[y0 * w + x1], fx), lerp(d[y1 * w + x0], d[y1 * w + x1], fx), fy);
  }
}
