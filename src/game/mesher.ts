import * as THREE from "three";
import { FACADE_H, FACADE_W } from "./textures";

type V3 = [number, number, number];
export type RGB = [number, number, number];

export function hexRGB(hex: string | number): RGB {
  const c = new THREE.Color(hex as any);
  return [c.r, c.g, c.b];
}
export const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

export interface BoxOpts { mode?: "facade" | "tile"; scale?: number; top?: boolean; bottom?: boolean; sides?: boolean; sideColor?: RGB; ao?: boolean; uvOff?: [number, number]; c?: number }
const SQ = Math.SQRT1_2;

/** Accumulates quads into one big BufferGeometry (positions, normals, uvs, vertex colours). */
export class Mesher {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  n = 0;

  get empty() { return this.n === 0; }

  quad(a: V3, b: V3, c: V3, d: V3, nrm: V3, uvs: number[], color: RGB, cols?: RGB[]) {
    this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) { this.nor.push(...nrm); this.col.push(...(cols ? cols[i] : color)); }
    this.uv.push(...uvs);
    this.idx.push(this.n, this.n + 1, this.n + 2, this.n, this.n + 2, this.n + 3);
    this.n += 4;
  }
  tri(a: V3, b: V3, c: V3, nrm: V3, uvs: number[], color: RGB) {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.nor.push(...nrm); this.col.push(...color); }
    this.uv.push(...uvs);
    this.idx.push(this.n, this.n + 1, this.n + 2);
    this.n += 3;
  }

  /** vertical wall quad (A,B bottom; C,D top). With `ao`, the lowest metres darken toward the ground (baked contact occlusion). */
  wall(A: V3, B: V3, C: V3, D: V3, n: V3, uvs: number[], c: RGB, ao: boolean) {
    const y0 = A[1], y1 = D[1];
    if (!ao || y1 - y0 < 3) { this.quad(A, B, C, D, n, uvs, c); return; }
    const band = Math.min(11, (y1 - y0) * 0.5), t = band / (y1 - y0);
    const l3 = (p: V3, q: V3): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    const D2 = l3(A, D), C2 = l3(B, C), vm = uvs[1] + (uvs[5] - uvs[1]) * t, dark = mul(c, 0.46), mid = mul(c, 0.84);
    this.quad(A, B, C2, D2, n, [uvs[0], uvs[1], uvs[2], uvs[3], uvs[4], vm, uvs[6], vm], c, [dark, dark, mid, mid]);
    this.quad(D2, C2, C, D, n, [uvs[6], vm, uvs[4], vm, uvs[4], uvs[5], uvs[6], uvs[7]], c, [mid, mid, c, c]);
  }

  /** quad whose winding is auto-corrected so it faces along `n` (vertex order a,b,c,d; uvs follow the vertices) */
  facing(a: V3, b: V3, c: V3, d: V3, n: V3, uvs: number[], color: RGB) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const dot = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (dot >= 0) this.quad(a, b, c, d, n, uvs, color);
    else this.quad(a, d, c, b, n, [uvs[0], uvs[1], uvs[6], uvs[7], uvs[4], uvs[5], uvs[2], uvs[3]], color);
  }
  triFacing(a: V3, b: V3, c: V3, n: V3, color: RGB) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const dot = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (dot >= 0) this.tri(a, b, c, n, [0, 0, 1, 0, 0.5, 1], color); else this.tri(a, c, b, n, [0, 0, 0.5, 1, 1, 0], color);
  }

  /** horizontal polygon helper: guarantees an upward normal regardless of vertex order */
  up(p0: V3, p1: V3, p2: V3, p3: V3 | null, uvScale: number, color: RGB) {
    const ux = p1[0] - p0[0], uz = p1[2] - p0[2], q = p3 || p2, vx = q[0] - p0[0], vz = q[2] - p0[2];
    const flip = ux * vz - uz * vx < 0;
    const uvOf = (p: V3) => [p[0] / uvScale, p[2] / uvScale];
    if (p3) {
      const pts = flip ? [p0, p3, p2, p1] : [p0, p1, p2, p3];
      this.quad(pts[0], pts[1], pts[2], pts[3], [0, 1, 0], pts.flatMap(uvOf), color);
    } else {
      const pts = flip ? [p0, p2, p1] : [p0, p1, p2];
      this.tri(pts[0], pts[1], pts[2], [0, 1, 0], pts.flatMap(uvOf), color);
    }
  }

  /** Axis aligned box. mode 'facade' → window-tile UVs (world scale, with per-building offset), 'tile' → repeat every `scale` metres */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, opts: BoxOpts = {}) {
    const mode = opts.mode ?? "tile", s = opts.scale ?? 4, off = opts.uvOff ?? [0, 0];
    const sc = opts.sideColor ?? color;
    const U = (v: number, w: number) => (mode === "facade" ? [v / FACADE_W + off[0], w / FACADE_H + off[1]] : [v / s, w / s]);
    if (opts.sides !== false) {
      const ao = !!opts.ao;
      let u0 = U(x0, y0), u1 = U(x1, y1);
      this.wall([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [u0[0], u0[1], u1[0], u0[1], u1[0], u1[1], u0[0], u1[1]], sc, ao);
      this.wall([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [u0[0], u0[1], u1[0], u0[1], u1[0], u1[1], u0[0], u1[1]], mul(sc, 0.92), ao);
      u0 = U(z0, y0); u1 = U(z1, y1);
      this.wall([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [u1[0], u0[1], u0[0], u0[1], u0[0], u1[1], u1[0], u1[1]], mul(sc, 0.96), ao);
      this.wall([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [u0[0], u0[1], u1[0], u0[1], u1[0], u1[1], u0[0], u1[1]], mul(sc, 0.88), ao);
    }
    if (opts.top !== false) {
      const a = [x0 / s, z1 / s], b = [x1 / s, z0 / s];
      this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1]], color);
    }
    if (opts.bottom) {
      this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1], mul(color, 0.5));
    }
  }

  /**
   * Box with CHAMFERED vertical corners (45° bevel of width `c`) — catches light along the edge instead of a razor-sharp 90° seam.
   * Octagonal footprint: 4 walls + 4 bevel faces; the top is a 3-quad + 4-triangle octagon.
   */
  bevelBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, opts: BoxOpts = {}) {
    const c = Math.max(0.05, Math.min(opts.c ?? 0.6, (x1 - x0) / 3, (z1 - z0) / 3));
    const mode = opts.mode ?? "tile", s = opts.scale ?? 4, off = opts.uvOff ?? [0, 0], sc = opts.sideColor ?? color, ao = !!opts.ao;
    const U = (v: number, w: number) => (mode === "facade" ? [v / FACADE_W + off[0], w / FACADE_H + off[1]] : [v / s, w / s]);
    const rect = (ua: number[], ub: number[]) => [ua[0], ua[1], ub[0], ua[1], ub[0], ub[1], ua[0], ub[1]];
    if (opts.sides !== false) {
      // flat walls
      let u0 = U(x0 + c, y0), u1 = U(x1 - c, y1);
      this.wall([x0 + c, y0, z1], [x1 - c, y0, z1], [x1 - c, y1, z1], [x0 + c, y1, z1], [0, 0, 1], rect(u0, u1), sc, ao);
      this.wall([x1 - c, y0, z0], [x0 + c, y0, z0], [x0 + c, y1, z0], [x1 - c, y1, z0], [0, 0, -1], rect(u0, u1), mul(sc, 0.92), ao);
      u0 = U(z0 + c, y0); u1 = U(z1 - c, y1);
      this.wall([x1, y0, z1 - c], [x1, y0, z0 + c], [x1, y1, z0 + c], [x1, y1, z1 - c], [1, 0, 0], [u1[0], u0[1], u0[0], u0[1], u0[0], u1[1], u1[0], u1[1]], mul(sc, 0.96), ao);
      this.wall([x0, y0, z0 + c], [x0, y0, z1 - c], [x0, y1, z1 - c], [x0, y1, z0 + c], [-1, 0, 0], rect(u0, u1), mul(sc, 0.88), ao);
      // bevels (slightly brighter/darker so the edge reads as a highlight line)
      const bv = (A: V3, B: V3, n: V3, ua: number, ub: number, k: number) => {
        const a = U(ua, y0), b = U(ub, y1);
        this.wall(A, B, [B[0], y1, B[2]], [A[0], y1, A[2]], n, rect(a, b), mul(sc, k), ao);
      };
      bv([x1 - c, y0, z1], [x1, y0, z1 - c], [SQ, 0, SQ], x1 - c, x1, 1.03);
      bv([x1, y0, z0 + c], [x1 - c, y0, z0], [SQ, 0, -SQ], x1, x1 - c, 0.94);
      bv([x0 + c, y0, z0], [x0, y0, z0 + c], [-SQ, 0, -SQ], x0 + c, x0, 0.9);
      bv([x0, y0, z1 - c], [x0 + c, y0, z1], [-SQ, 0, SQ], x0, x0 + c, 0.97);
    }
    if (opts.top !== false) {
      const T = y1;
      this.up([x0, T, z0 + c], [x0, T, z1 - c], [x1, T, z1 - c], [x1, T, z0 + c], s, color);
      this.up([x0 + c, T, z0], [x1 - c, T, z0], [x1 - c, T, z0 + c], [x0 + c, T, z0 + c], s, color);
      this.up([x0 + c, T, z1 - c], [x1 - c, T, z1 - c], [x1 - c, T, z1], [x0 + c, T, z1], s, color);
      this.up([x1 - c, T, z1 - c], [x1, T, z1 - c], [x1 - c, T, z1], null, s, color);
      this.up([x1 - c, T, z0 + c], [x1 - c, T, z0], [x1, T, z0 + c], null, s, color);
      this.up([x0 + c, T, z0 + c], [x0, T, z0 + c], [x0 + c, T, z0], null, s, color);
      this.up([x0 + c, T, z1 - c], [x0 + c, T, z1], [x0, T, z1 - c], null, s, color);
    }
  }

  /** soft ambient-occlusion skirt on the ground around a footprint (use with the alpha-gradient AO material: v=1 at the wall → 0 at the rim) */
  skirt(x0: number, x1: number, z0: number, z1: number, y: number, w: number, strength = 1) {
    const col: RGB = [strength, strength, strength];
    const side = (a: V3, b: V3, c: V3, d: V3) => { // a,b inner edge, c,d outer edge
      const ux = b[0] - a[0], uz = b[2] - a[2], vx = d[0] - a[0], vz = d[2] - a[2];
      const flip = ux * vz - uz * vx < 0;
      if (!flip) this.quad(a, b, c, d, [0, 1, 0], [0, 1, 1, 1, 1, 0, 0, 0], col);
      else this.quad(a, d, c, b, [0, 1, 0], [0, 1, 0, 0, 1, 0, 1, 1], col);
    };
    side([x0, y, z1], [x1, y, z1], [x1 + w, y, z1 + w], [x0 - w, y, z1 + w]);
    side([x1, y, z0], [x0, y, z0], [x0 - w, y, z0 - w], [x1 + w, y, z0 - w]);
    side([x1, y, z1], [x1, y, z0], [x1 + w, y, z0 - w], [x1 + w, y, z1 + w]);
    side([x0, y, z0], [x0, y, z1], [x0 - w, y, z1 + w], [x0 - w, y, z0 - w]);
  }

  /** Vertical cylinder / frustum */
  cyl(x: number, z: number, r0: number, r1: number, y0: number, y1: number, color: RGB, seg = 10, caps = true, uvScale = 4, capColor?: RGB) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const am = (a0 + a1) / 2, nm: V3 = [Math.cos(am), 0, Math.sin(am)];
      const u0 = (i / seg) * Math.PI * 2 * Math.max(r0, r1) / uvScale, u1 = ((i + 1) / seg) * Math.PI * 2 * Math.max(r0, r1) / uvScale;
      this.quad([x + c1 * r0, y0, z + s1 * r0], [x + c0 * r0, y0, z + s0 * r0], [x + c0 * r1, y1, z + s0 * r1], [x + c1 * r1, y1, z + s1 * r1], nm,
        [u1, y0 / uvScale, u0, y0 / uvScale, u0, y1 / uvScale, u1, y1 / uvScale], color);
      if (caps && r1 > 0.01) this.tri([x, y1, z], [x + c1 * r1, y1, z + s1 * r1], [x + c0 * r1, y1, z + s0 * r1], [0, 1, 0], [0.5, 0.5, 1, 1, 0, 1], capColor ?? color);
    }
  }

  /** Square-section beam between two points (for lattices, cables, rails) */
  beam(a: V3, b: V3, t: number, color: RGB) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    if (len < 1e-4) return;
    d.divideScalar(len);
    const up = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(d, up).normalize().multiplyScalar(t / 2);
    const u = new THREE.Vector3().crossVectors(s, d).normalize().multiplyScalar(t / 2);
    const corners = [
      [-1, -1], [1, -1], [1, 1], [-1, 1],
    ].map(([i, j]) => new THREE.Vector3().addScaledVector(s, i).addScaledVector(u, j));
    for (let k = 0; k < 4; k++) {
      const c0 = corners[k], c1 = corners[(k + 1) % 4];
      const p0: V3 = [a[0] + c0.x, a[1] + c0.y, a[2] + c0.z], p1: V3 = [a[0] + c1.x, a[1] + c1.y, a[2] + c1.z];
      const q0: V3 = [b[0] + c0.x, b[1] + c0.y, b[2] + c0.z], q1: V3 = [b[0] + c1.x, b[1] + c1.y, b[2] + c1.z];
      const nm = new THREE.Vector3().addVectors(c0, c1).normalize();
      this.quad(p0, p1, q1, q0, [nm.x, nm.y, nm.z], [0, 0, 1, 0, 1, len / 4, 0, len / 4], color);
    }
  }

  /** Gable roof prism along axis ('x' ridge runs along x) */
  gable(x0: number, x1: number, z0: number, z1: number, y: number, rh: number, ridgeAlongX: boolean, color: RGB, over = 0.4) {
    x0 -= over; x1 += over; z0 -= over; z1 += over;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (ridgeAlongX) {
      const nz = Math.hypot(rh, (z1 - z0) / 2);
      this.quad([x0, y, z1], [x1, y, z1], [x1, y + rh, cz], [x0, y + rh, cz], [0, ((z1 - z0) / 2) / nz, rh / nz], [0, 0, 4, 0, 4, 2, 0, 2], color);
      this.quad([x1, y, z0], [x0, y, z0], [x0, y + rh, cz], [x1, y + rh, cz], [0, ((z1 - z0) / 2) / nz, -rh / nz], [0, 0, 4, 0, 4, 2, 0, 2], mul(color, 0.85));
      this.tri([x0, y, z0], [x0, y, z1], [x0, y + rh, cz], [-1, 0, 0], [0, 0, 1, 0, 0.5, 1], mul(color, 0.8));
      this.tri([x1, y, z1], [x1, y, z0], [x1, y + rh, cz], [1, 0, 0], [0, 0, 1, 0, 0.5, 1], mul(color, 0.8));
    } else {
      const nx = Math.hypot(rh, (x1 - x0) / 2);
      this.quad([x1, y, z1], [x1, y, z0], [cx, y + rh, z0], [cx, y + rh, z1], [rh / nx, ((x1 - x0) / 2) / nx, 0], [0, 0, 4, 0, 4, 2, 0, 2], color);
      this.quad([x0, y, z0], [x0, y, z1], [cx, y + rh, z1], [cx, y + rh, z0], [-rh / nx, ((x1 - x0) / 2) / nx, 0], [0, 0, 4, 0, 4, 2, 0, 2], mul(color, 0.85));
      this.tri([x0, y, z1], [x1, y, z1], [cx, y + rh, z1], [0, 0, 1], [0, 0, 1, 0, 0.5, 1], mul(color, 0.8));
      this.tri([x1, y, z0], [x0, y, z0], [cx, y + rh, z0], [0, 0, -1], [0, 0, 1, 0, 0.5, 1], mul(color, 0.8));
    }
  }

  /** drop the CPU-side number arrays once the GPU geometry exists (they are large: ~1M+ vertices across the city) */
  release() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
