// Geometry kit for vehicles: smooth lofted shells, detailed wheels, per-vertex surface finish.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** [roughness, metalness, clearcoat] */
export type Surf = [number, number, number];
export const PAINT: Surf = [0.28, 0.6, 1];
export const PLASTIC: Surf = [0.55, 0.05, 0];
export const RUBBER: Surf = [0.92, 0, 0];
export const CHROME: Surf = [0.16, 1, 0.3];
export const ALLOY: Surf = [0.3, 0.9, 0.5];
export const GLOSS: Surf = [0.12, 0.2, 1];

export const BLACK = "#07070a", TRIM = "#121216", SILVER = "#c8ccd2";

/** Non-indexed geometry with uniform colour and finish, ready to merge. */
export function tint(g: THREE.BufferGeometry, color: string, s: Surf = PAINT) {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute("uv");
  const n = out.attributes.position.count;
  const col = new Float32Array(n * 3), surf = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); surf.set(s, i * 3); }
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  out.setAttribute("surf", new THREE.BufferAttribute(surf, 3));
  return out;
}
export const merge = (l: THREE.BufferGeometry[]) => mergeGeometries(l, false)!;

/** Piecewise curve through [x, y] points, gently smoothed. */
export function curve(pts: [number, number][]) {
  const lin = (x: number) => {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) {
      const [a, ya] = pts[i - 1], [b, yb] = pts[i];
      return ya + ((x - a) / (b - a)) * (yb - ya);
    }
    return pts[pts.length - 1][1];
  };
  return (x: number) => {
    const d = Math.max(0, Math.min(0.022, x - pts[0][0], pts[pts.length - 1][0] - x));
    return (lin(x - d) + 2 * lin(x) + lin(x + d)) / 4;
  };
}

export interface Face { color: string; surf?: Surf; to?: string }
/**
 * Loft a mirrored half cross-section along z. `ring(z)` returns [x>=0, y] from bottom centre to top centre.
 * `face(seg, zMid)` picks colour/finish per band; `to` routes a face into a named bucket (glass, head, tail).
 */
export function loft(zs: number[], ring: (z: number) => [number, number][], face: (seg: number, z: number) => Face, caps: Face | null) {
  const rings = zs.map(ring);
  const n = rings[0].length;
  const pos: number[] = [], idx: number[] = [], faces: Face[] = [];
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let k = 0; k < zs.length; k++) for (const [x, y] of rings[k]) pos.push(x * side, y, zs[k]);
    for (let k = 0; k < zs.length - 1; k++) for (let i = 0; i < n - 1; i++) {
      const a = base + k * n + i, b = a + 1, c = a + n + 1, d = a + n;
      const f = face(i, (zs[k] + zs[k + 1]) / 2);
      if (side > 0) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
      faces.push(f, f);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // weld the centre seam normals so the mirrored halves shade as one surface
  g.computeVertexNormals();
  const nr = g.getAttribute("normal") as THREE.BufferAttribute;
  const half = pos.length / 6;
  for (let k = 0; k < zs.length; k++) for (const i of [0, n - 1]) {
    const a = k * n + i, b = half + a;
    const v = new THREE.Vector3(nr.getX(a) + nr.getX(b), nr.getY(a) + nr.getY(b), nr.getZ(a) + nr.getZ(b)).normalize();
    nr.setXYZ(a, v.x, v.y, v.z); nr.setXYZ(b, v.x, v.y, v.z);
  }
  const flat = g.toNonIndexed();
  const P = flat.getAttribute("position").array as Float32Array, N = flat.getAttribute("normal").array as Float32Array;
  const buckets: Record<string, { p: number[]; n: number[]; c: number[]; s: number[] }> = {};
  const emit = (f: Face, verts: number[][], norms: number[][]) => {
    const b = (buckets[f.to || "body"] ||= { p: [], n: [], c: [], s: [] });
    const c = new THREE.Color(f.color), s = f.surf || PAINT;
    for (let i = 0; i < 3; i++) { b.p.push(...verts[i]); b.n.push(...norms[i]); b.c.push(c.r, c.g, c.b); b.s.push(...s); }
  };
  faces.forEach((f, t) => {
    const o = t * 9;
    const vs = [0, 3, 6].map((q) => [P[o + q], P[o + q + 1], P[o + q + 2]]);
    const ns = [0, 3, 6].map((q) => [N[o + q], N[o + q + 1], N[o + q + 2]]);
    emit(f, vs, ns);
  });
  if (caps) for (const [k, dir] of [[0, -1], [zs.length - 1, 1]] as const) {
    const poly = rings[k].map(([x, y]) => new THREE.Vector2(x, y));
    for (let i = n - 2; i > 0; i--) poly.push(new THREE.Vector2(-rings[k][i][0], rings[k][i][1]));
    for (const tri of THREE.ShapeUtils.triangulateShape(poly, [])) {
      const v = tri.map((i) => [poly[i].x, poly[i].y, zs[k]]);
      const cross = (v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0]);
      if (cross * dir < 0) [v[1], v[2]] = [v[2], v[1]];
      emit(caps, v, [[0, 0, dir], [0, 0, dir], [0, 0, dir]]);
    }
  }
  const out: Record<string, THREE.BufferGeometry> = {};
  for (const [name, b] of Object.entries(buckets)) {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(b.p, 3));
    bg.setAttribute("normal", new THREE.Float32BufferAttribute(b.n, 3));
    bg.setAttribute("color", new THREE.Float32BufferAttribute(b.c, 3));
    bg.setAttribute("surf", new THREE.Float32BufferAttribute(b.s, 3));
    out[name] = bg;
  }
  return out;
}

/** Push a geometry out along its normals (lamp lenses sitting just above the paint). */
export function inflate(g: THREE.BufferGeometry, d: number) {
  const p = g.getAttribute("position"), n = g.getAttribute("normal");
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * d, p.getY(i) + n.getY(i) * d, p.getZ(i) + n.getZ(i) * d);
  return g;
}

/** Evenly spaced stations from a to b, plus any exact edges. */
export function stations(a: number, b: number, step: number, extra: number[] = []) {
  const n = Math.max(2, Math.ceil((b - a) / step));
  const all = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n).concat(extra.filter((z) => z > a && z < b));
  all.sort((x, y) => x - y);
  return all.filter((z, i) => i === 0 || z - all[i - 1] > 0.004);
}

export function rbox(w: number, h: number, d: number, r: number, x: number, y: number, z: number, color: string, s: Surf = PAINT, rx = 0) {
  const sh = new THREE.Shape();
  const rr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001);
  const bw = w / 2 - rr, bh = h / 2 - rr;
  sh.absarc(bw, bh, rr, 0, Math.PI / 2, false); sh.absarc(-bw, bh, rr, Math.PI / 2, Math.PI, false);
  sh.absarc(-bw, -bh, rr, Math.PI, Math.PI * 1.5, false); sh.absarc(bw, -bh, rr, Math.PI * 1.5, Math.PI * 2, false);
  const bev = Math.min(r * 0.5, d / 4);
  const g = new THREE.ExtrudeGeometry(sh, { depth: d - bev * 2, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - bev * 2) / 2);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return tint(g, color, s);
}
export function ball(rx: number, ry: number, rz: number, x: number, y: number, z: number, color: string, s: Surf = PAINT, seg = 16) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg >> 1));
  g.scale(rx, ry, rz); g.translate(x, y, z);
  return tint(g, color, s);
}
/** Smooth tube through points; used for frames, forks, exhausts, skids, rails. */
export function tube(pts: [number, number, number][], r: number, color: string, s: Surf = CHROME, seg = 8) {
  const path = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2);
  const g = tint(new THREE.TubeGeometry(path, Math.max(2, pts.length * 5), r, seg, false), color, s);
  const ends = [pts[0], pts[pts.length - 1]].map((p) => ball(r, r, r, p[0], p[1], p[2], color, s, 8));
  return merge([g, ...ends]);
}
/** Cylinder along x (axles, hubs, lamps). */
export function cylX(r: number, len: number, x: number, y: number, z: number, color: string, s: Surf = CHROME, seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); g.translate(x, y, z); return tint(g, color, s);
}
export function cylZ(r: number, len: number, x: number, y: number, z: number, color: string, s: Surf = CHROME, seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); g.translate(x, y, z); return tint(g, color, s);
}

// ---------- wheels ----------
/** Surface of revolution around the x axle; profile is [radius, x]. */
function lathe(profile: [number, number][], seg: number, color: string, s: Surf) {
  const g = new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), seg);
  g.rotateZ(-Math.PI / 2);
  return tint(g, color, s);
}
const wheelCache = new Map<string, THREE.BufferGeometry>();
/** Unit-radius wheel. Tyre spans x = ±0.6 before the vehicle's width scale. */
export function wheelGeometry(style: "five" | "multi" | "steel" | "moto", lo = false) {
  const key = style + lo;
  let g = wheelCache.get(key);
  if (g) return g;
  const seg = lo ? 16 : 40;
  const rim = style === "moto" ? 0.74 : style === "steel" ? 0.6 : 0.7;
  const parts: THREE.BufferGeometry[] = [];
  // tyre: rounded shoulders, two tread grooves
  parts.push(lathe([[rim, -0.46], [rim + 0.07, -0.56], [0.86, -0.6], [0.95, -0.54], [0.995, -0.42], [1, -0.2], [0.965, -0.17], [1, -0.14], [1, 0.14], [0.965, 0.17], [1, 0.2], [0.995, 0.42], [0.95, 0.54], [0.86, 0.6], [rim + 0.07, 0.56], [rim, 0.46]], seg, "#0c0c0e", RUBBER));
  for (const sx of style === "moto" ? [1, -1] : [1, -1]) {
    // polished rim lip and dark barrel
    parts.push(lathe(sx > 0 ? [[rim - 0.09, 0.4], [rim - 0.04, 0.54], [rim + 0.015, 0.54], [rim + 0.015, 0.45]] : [[rim + 0.015, -0.45], [rim + 0.015, -0.54], [rim - 0.04, -0.54], [rim - 0.09, -0.4]], seg, "#d4d8de", CHROME));
  }
  parts.push(lathe([[rim - 0.09, -0.4], [rim - 0.09, 0.4]].reverse() as [number, number][], seg, "#2a2c30", ALLOY));
  parts.push(cylX(rim * 0.74, 0.12, 0, 0, 0, "#55585e", ALLOY, seg)); // brake disc
  for (const sx of [1, -1]) {
    const x = 0.45 * sx;
    if (style === "steel") {
      parts.push(cylX(rim - 0.1, 0.06, x * 0.8, 0, 0, "#9298a0", ALLOY, seg));
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; parts.push(cylX(0.075, 0.08, x * 0.82, Math.cos(a) * 0.34, Math.sin(a) * 0.34, "#111114", PLASTIC, 8)); }
    } else {
      const count = style === "five" ? 5 : style === "multi" ? 9 : 6;
      for (let i = 0; i < count; i++) {
        const offs = style === "five" ? [-0.055, 0.055] : [0];
        for (const o of offs) {
          const sp = tint(new THREE.BoxGeometry(0.1, rim - 0.1, style === "five" ? 0.065 : 0.07), "#c3c8cf", ALLOY);
          sp.translate(x * 0.9, (rim - 0.08) / 2, 0);
          sp.rotateX((i * Math.PI * 2) / count + o * 2.4);
          parts.push(sp);
        }
      }
    }
    parts.push(cylX(0.17, 0.14, x * 0.95, 0, 0, "#b9bec6", ALLOY, 16));
    parts.push(cylX(0.06, 0.1, x * 1.1, 0, 0, "#1a1a1e", GLOSS, 10));
  }
  g = merge(parts);
  wheelCache.set(key, g);
  return g;
}
