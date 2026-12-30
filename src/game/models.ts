import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VehicleDef } from "./config";
import { clamp } from "./util";
import { makeBlobShadow } from "./pbr";
let blobTex: THREE.Texture | null = null;

// ---------- geometry helpers ----------
function paint(g: THREE.BufferGeometry, color: string | number | THREE.Color) {
  const c = new THREE.Color(color as any);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}
function boxG(w: number, h: number, d: number, x: number, y: number, z: number, color: string | number) {
  const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return paint(g.toNonIndexed(), color);
}
function capG(r: number, len: number, x: number, y: number, z: number, color: string | number) {
  const g = new THREE.CapsuleGeometry(r, len, 4, 12); g.translate(x, y, z); return paint(g.toNonIndexed(), color);
}
function sphG(r: number, x: number, y: number, z: number, color: string | number, sy = 1) {
  const g = new THREE.SphereGeometry(r, 16, 12); g.scale(1, sy, 1); g.translate(x, y, z); return paint(g.toNonIndexed(), color);
}
function cylG(rt: number, rb: number, h: number, x: number, y: number, z: number, color: string | number, seg = 24) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg); g.translate(x, y, z); return paint(g.toNonIndexed(), color);
}
/** Hexahedron with rectangular bottom (y0) and top (y1); z ranges differ to slope windshield/rear */
function taper(w0: number, w1: number, y0: number, y1: number, zb0: number, zf0: number, zb1: number, zf1: number, color: string | number) {
  const p: number[][] = [
    [-w0 / 2, y0, zb0], [w0 / 2, y0, zb0], [w0 / 2, y0, zf0], [-w0 / 2, y0, zf0],
    [-w1 / 2, y1, zb1], [w1 / 2, y1, zb1], [w1 / 2, y1, zf1], [-w1 / 2, y1, zf1],
  ];
  const faces = [[3, 2, 6, 7], [1, 0, 4, 5], [2, 1, 5, 6], [0, 3, 7, 4], [7, 6, 5, 4]]; // front, back, +x?, -x?, top
  const pos: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => { for (const i of [a, b, c, a, c, d]) pos.push(...p[i]); };
  // order chosen so normals point outward (checked with computeVertexNormals orientation below)
  quad(3, 2, 6, 7); quad(1, 0, 4, 5); quad(2, 1, 5, 6); quad(0, 3, 7, 4); quad(4, 7, 6, 5);
  void faces;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, color);
}
const merge = (list: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(list.map((x) => { const y = x.index ? x.toNonIndexed() : x; if (y.getAttribute("uv")) y.deleteAttribute("uv"); return y; }), false)!;
  g.computeBoundingSphere();
  return g;
};

// ---------- HUMANS ----------
export interface Outfit {
  style: "casual" | "suit" | "school" | "cop" | "swat" | "kimono" | "worker" | "gang" | "tourist" | "hero";
  skin: string; hair: string; top: string; bottom: string; jacket?: string | null;
  female?: boolean; build?: number; hairStyle?: number; hat?: string | null; accent?: string;
}
export const humanMat = new THREE.MeshPhysicalMaterial({
  vertexColors: true,
  roughness: 0.55,
  metalness: 0.0,
  clearcoat: 0.15,
  clearcoatRoughness: 0.4,
  envMapIntensity: 1.1,
  sheen: 0.3,
  sheenRoughness: 0.5,
  sheenColor: new THREE.Color(0xffe0d0)
});
const partCache = new Map<string, { torso: THREE.BufferGeometry; arm: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry }>();

function buildParts(o: Outfit) {
  const key = JSON.stringify(o);
  const hit = partCache.get(key);
  if (hit) return hit;
  const b = o.build ?? 1, f = o.female;
  const sw = 0.2 * b, tw = 0.44 * b * (f ? 0.9 : 1);
  const top = o.jacket || o.top;
  const t: THREE.BufferGeometry[] = [];
  const style = o.style;
  const torsoColor = style === "cop" ? "#1d2c4d" : style === "swat" ? "#14161c" : style === "worker" ? "#e8e8e8" : style === "school" ? (f ? "#f2f2f4" : "#14151b") : top;
  // tapered torso (broad shoulders → narrower waist) with rounded shoulder caps instead of a plain box
  t.push(taper(tw * 0.86, tw * 1.05, 0.01, 0.61, -0.1 * b, 0.1 * b, -0.125 * b, 0.125 * b, torsoColor));
  for (const sx of [-1, 1]) t.push(sphG(0.078 * b, sx * tw * 0.52, 0.55, 0, style === "cop" ? "#1d2c4d" : style === "swat" ? "#14161c" : style === "worker" ? "#e8e8e8" : o.top === top ? top : top));
  t.push(taper(tw * 0.9, tw * 0.84, -0.1, 0.12, -0.1 * b, 0.1 * b, -0.1 * b, 0.1 * b, style === "kimono" ? o.top : o.bottom)); // pelvis
  // shirt/ tie / details
  if (style === "suit") { t.push(boxG(0.1, 0.35, 0.02, 0, 0.42, 0.125 * b, "#f2f2f4")); t.push(boxG(0.04, 0.26, 0.02, 0, 0.4, 0.14 * b, "#a8121e")); }
  if (style === "cop") { t.push(boxG(tw * 0.97, 0.06, 0.26 * b, 0, 0.0, 0, "#111")); t.push(boxG(0.12, 0.08, 0.02, 0.1, 0.5, 0.125 * b, "#d8b030")); t.push(boxG(tw, 0.2, 0.245 * b, 0, 0.5, 0, "#bcd0ec")); }
  if (style === "swat") { t.push(boxG(tw * 1.12, 0.5, 0.3 * b, 0, 0.33, 0.02, "#22262e")); t.push(boxG(0.34, 0.14, 0.06, 0, 0.3, 0.17 * b, "#33383f")); }
  if (style === "worker") { t.push(boxG(tw * 1.02, 0.4, 0.25 * b, 0, 0.28, 0, "#ff8a1a")); }
  if (style === "school") { if (f) { t.push(boxG(tw * 1.2, 0.22, 0.3 * b, 0, -0.1, 0, "#1c2a5a")); t.push(boxG(0.2, 0.12, 0.03, 0, 0.5, 0.13 * b, "#a82030")); } }
  if (style === "kimono") { t.push(boxG(tw * 1.15, 0.9, 0.3 * b, 0, -0.3, 0, o.top)); t.push(boxG(tw * 1.08, 0.16, 0.32 * b, 0, 0.08, 0, o.accent || "#d8b040")); }
  if (style === "tourist") { t.push(boxG(0.3, 0.34, 0.12, 0, 0.32, -0.18 * b, o.accent || "#c04a2a")); }
  if (style === "gang") { t.push(boxG(tw * 1.03, 0.1, 0.25 * b, 0, 0.58, 0, "#111")); }
  // head
  t.push(cylG(0.055, 0.06, 0.1, 0, 0.64, 0, o.skin));
  t.push(sphG(0.125, 0, 0.78, 0, o.skin, 1.12));
  // facial features for realism
  const eyeY = 0.82, eyeZ = 0.11;
  t.push(sphG(0.028, -0.045, eyeY, eyeZ, "#f8f4f0")); // left eye white
  t.push(sphG(0.028, 0.045, eyeY, eyeZ, "#f8f4f0")); // right eye white
  t.push(sphG(0.012, -0.045, eyeY, eyeZ + 0.01, "#2a1a0a")); // left pupil
  t.push(sphG(0.012, 0.045, eyeY, eyeZ + 0.01, "#2a1a0a")); // right pupil
  t.push(boxG(0.08, 0.008, 0.01, 0, eyeY + 0.035, eyeZ + 0.01, "#3a2a1a")); // eyebrows
  t.push(sphG(0.018, 0, eyeY - 0.025, eyeZ + 0.02, o.skin, 0.7)); // nose
  t.push(boxG(0.04, 0.012, 0.01, 0, eyeY - 0.06, eyeZ + 0.015, "#c07060")); // mouth
  // ears
  t.push(sphG(0.035, -0.12, 0.78, 0, o.skin, 0.6));
  t.push(sphG(0.035, 0.12, 0.78, 0, o.skin, 0.6));
  const hs = o.hairStyle ?? 0, hc = o.hair;
  if (style === "swat") t.push(sphG(0.15, 0, 0.8, 0, "#1a1c22", 1.0), boxG(0.22, 0.07, 0.05, 0, 0.78, 0.12, "#05080c"));
  else if (style === "cop") { t.push(sphG(0.136, 0, 0.8, -0.01, hc, 0.9)); t.push(boxG(0.27, 0.05, 0.2, 0, 0.88, 0.04, "#1d2c4d")); t.push(boxG(0.28, 0.02, 0.1, 0, 0.865, 0.15, "#101018")); }
  else if (style === "worker") { t.push(sphG(0.145, 0, 0.82, 0, "#f0d020", 0.8), boxG(0.3, 0.02, 0.1, 0, 0.82, 0.14, "#f0d020")); }
  else if (o.hat) { t.push(sphG(0.14, 0, 0.83, 0, o.hat, 0.75), boxG(0.26, 0.02, 0.1, 0, 0.81, 0.14, o.hat)); }
  else {
    t.push(sphG(0.136, 0, 0.8, -0.015, hc, 0.95));
    if (hs === 1 || f) { t.push(boxG(0.26, f ? 0.38 : 0.16, 0.09, 0, f ? 0.65 : 0.72, -0.1, hc)); }
    if (hs === 2) t.push(cylG(0.05, 0.08, 0.2, 0, 0.95, -0.02, hc, 6)); // spiky/bun
    if (hs === 3) t.push(boxG(0.28, 0.06, 0.28, 0, 0.9, 0, hc));
  }
  if (style === "hero" || style === "gang") t.push(boxG(0.24, 0.045, 0.04, 0, 0.78, 0.12, "#0a0a0c")); // shades
  const torso = merge(t);
  const sleeve = style === "cop" ? "#1d2c4d" : style === "swat" ? "#14161c" : style === "worker" ? "#e8e8e8" : style === "school" ? (f ? "#f2f2f4" : "#14151b") : style === "kimono" ? o.top : top;
  const skinSleeve = style === "tourist" || (style === "casual" && !o.jacket && Math.random() < 0.3);
  const arm = merge([capG(0.055 * b, 0.32, 0, -0.2, 0, sleeve), capG(0.05 * b, 0.22, 0, -0.45, 0.05, skinSleeve ? o.skin : (style === "swat" ? "#14161c" : o.skin)), sphG(0.052 * b, 0, -0.6, 0.07, style === "swat" ? "#101216" : o.skin)].map((g, i) => { if (i === 1) { g.translate(0, 0, 0.02); } return g; }));
  const legColor = style === "cop" ? "#1d2c4d" : style === "swat" ? "#14161c" : style === "worker" ? "#2a3550" : o.bottom;
  const thigh = merge([capG(0.075 * b, 0.28, 0, -0.2, 0, legColor)]);
  const shoe = style === "school" ? "#2a1a14" : style === "kimono" ? "#d0c8b0" : style === "swat" || style === "cop" ? "#0c0c0e" : "#e8e8ec";
  const shinCol = style === "school" && f ? "#f2f2f4" : legColor;
  const shin = merge([capG(0.065 * b, 0.28, 0, -0.18, 0, shinCol), boxG(0.1 * b, 0.07, 0.22, 0, -0.42, 0.05, shoe)]);
  const res = { torso, arm, thigh, shin };
  partCache.set(key, res);
  return res;
}

export interface PoseIn {
  speed: number; aim: boolean; aimPitch: number; seated: boolean; driving: boolean; dead: boolean; swim: boolean; crouch: boolean;
  melee: number; twoHand: boolean; hasGun: boolean; lie: number; roll: number; bike?: boolean; sprint?: boolean; throwT?: number; cower?: boolean; phone?: boolean; sitIdle?: boolean;
}
export class Human {
  root = new THREE.Group();
  hips = new THREE.Group();
  torso: THREE.Mesh; armL = new THREE.Group(); armR = new THREE.Group();
  thighL = new THREE.Group(); thighR = new THREE.Group(); shinL = new THREE.Group(); shinR = new THREE.Group();
  gunHolder = new THREE.Group(); gun: THREE.Object3D | null = null; gunId = "";
  phase = Math.random() * 6; lieSmooth = 0; outfit: Outfit;
  tilt = new THREE.Group();
  constructor(o: Outfit) {
    this.outfit = o;
    const p = buildParts(o);
    const b = o.build ?? 1;
    this.torso = new THREE.Mesh(p.torso, humanMat);
    this.torso.position.y = 0;
    this.hips.position.y = 0.92;
    this.hips.add(this.torso);
    const mk = (geo: THREE.BufferGeometry) => { const m = new THREE.Mesh(geo, humanMat); m.castShadow = true; return m; };
    this.torso.castShadow = true;
    this.armL.position.set(0.27 * b, 0.56, 0); this.armR.position.set(-0.27 * b, 0.56, 0);
    this.armL.add(mk(p.arm)); const ar = mk(p.arm); this.armR.add(ar);
    this.hips.add(this.armL, this.armR);
    this.thighL.position.set(0.1 * b, 0, 0); this.thighR.position.set(-0.1 * b, 0, 0);
    this.thighL.add(mk(p.thigh)); this.thighR.add(mk(p.thigh));
    this.shinL.position.y = -0.46; this.shinR.position.y = -0.46;
    this.shinL.add(mk(p.shin)); this.shinR.add(mk(p.shin));
    this.thighL.add(this.shinL); this.thighR.add(this.shinR);
    this.hips.add(this.thighL, this.thighR);
    this.gunHolder.position.set(0, -0.52, 0.03); this.gunHolder.rotation.x = Math.PI / 2;
    this.armR.add(this.gunHolder);
    this.tilt.add(this.hips);
    this.root.add(this.tilt);
  }
  setGun(id: string | null) {
    if (this.gunId === (id || "")) return;
    this.gunId = id || "";
    if (this.gun) { this.gunHolder.remove(this.gun); this.gun = null; }
    if (id && id !== "fist") { this.gun = buildGun(id); this.gunHolder.add(this.gun); }
  }
  muzzleWorld(out: THREE.Vector3) {
    this.gunHolder.updateWorldMatrix(true, false);
    const len = this.gunId === "sniper" ? 1.0 : this.gunId === "rifle" || this.gunId === "rpg" ? 0.75 : this.gunId === "smg" || this.gunId === "shotgun" ? 0.55 : 0.3;
    return out.set(0, len, 0.0).applyMatrix4(this.gunHolder.matrixWorld);
  }
  pose(dt: number, p: PoseIn) {
    const b = this.outfit.build ?? 1;
    this.phase += p.speed * dt * (p.speed > 4.5 ? 1.4 : 2.1);
    const amp = clamp(p.speed / 3.5, 0, 1.4) * (p.crouch ? 0.55 : 1);
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const s2 = Math.sin(this.phase * 2);
    this.lieSmooth += (p.lie - this.lieSmooth) * Math.min(1, dt * 8);
    let hipY = 0.95, tx = 0.08 * amp, armLx = s * 0.65 * amp, armRx = -s * 0.65 * amp, armLz = s2 * 0.15 * amp, armRz = -s2 * 0.15 * amp;
    let thL = -s * 0.85 * amp, thR = s * 0.85 * amp, shL = Math.max(0, s) * 1.1 * amp + (p.speed > 0.15 ? 0.12 : 0.05), shR = Math.max(0, -s) * 1.1 * amp + (p.speed > 0.15 ? 0.12 : 0.05);
    // natural hip sway and torso counter-rotation
    const sway = s * 0.12 * amp;
    this.hips.rotation.z = sway * 0.6;
    this.torso.rotation.z = -sway * 0.4;
    hipY += Math.abs(c) * 0.06 * amp + Math.sin(this.phase * 0.5) * 0.015; // breathing + bounce
    tx += Math.abs(s) * 0.05 * amp;
    if (p.crouch) { hipY -= 0.32; thL = thR = -1.1; shL = shR = 1.6; tx += 0.3; }
    if (p.seated) {
      hipY = p.bike ? 0.82 : 0.45; thL = thR = p.bike ? -1.25 : -1.55; shL = shR = p.bike ? 1.65 : 1.55; tx = p.bike ? 0.55 : 0.1;
      if (p.driving) { armLx = armRx = p.bike ? -1.15 : -1.2; armLz = 0.15; armRz = -0.15; } else { armLx = armRx = -0.45; }
      if (p.sitIdle) { armLx = armRx = -0.15; }
    }
    if (p.swim) {
      hipY = 0.52;
      const sw = this.phase * 1.7;
      thL = Math.sin(sw) * 0.75; thR = Math.sin(sw + Math.PI) * 0.75;
      shL = 0.35 + Math.abs(Math.sin(sw)) * 0.45; shR = 0.35 + Math.abs(Math.sin(sw + Math.PI)) * 0.45;
      armLx = -2.1 + Math.sin(sw) * 0.85; armRx = -2.1 + Math.sin(sw + Math.PI) * 0.85;
      armLz = Math.sin(sw) * 0.35; armRz = -Math.sin(sw + Math.PI) * 0.35;
      tx = 0.7 + Math.sin(sw * 0.5) * 0.12;
    }
    if (p.cower) { hipY -= 0.38; thL = thR = -1.25; shL = shR = 1.65; armLx = armRx = -2.5; armLz = 0.55; armRz = -0.55; tx = 0.55; }
    if (p.phone) { armRx = -2.15; armRz = 0.35; }
    // aiming / weapons
    if (p.aim && p.hasGun && !p.seated) {
      armRx = -Math.PI / 2 - p.aimPitch; armRz = 0.05;
      if (p.twoHand) { armLx = -Math.PI / 2 - p.aimPitch + 0.12; armLz = -0.5; } else armLx = s * 0.15 * amp;
      tx = Math.max(tx * 0.4, 0.05);
    } else if (p.hasGun && !p.seated && !p.aim) {
      armRx = -0.45 + (p.twoHand ? -0.45 : 0); if (p.twoHand) { armLx = -0.85; armLz = -0.25; }
    }
    if (p.aim && p.seated && p.hasGun) { armRx = -Math.PI / 2 - p.aimPitch; armRz = 0.4; }
    if (p.melee >= 0 && p.melee <= 1) {
      const m = p.melee;
      if (this.gunId === "katana" || this.gunId === "bat") {
        armRx = -3.1 + m * 3.0; armRz = -0.35 + m * 0.55;
        armLx = -0.75 + Math.sin(m * Math.PI) * 0.45;
        tx += Math.sin(m * Math.PI) * 0.5;
      } else {
        const punch = Math.sin(Math.min(1, m * 1.7) * Math.PI);
        armRx = -Math.PI / 2 * punch; armRz = punch * 0.25;
        armLx = 0.35 - punch * 0.85; armLz = -punch * 0.15;
        tx += punch * 0.3;
      }
    }
    if (p.throwT !== undefined && p.throwT >= 0 && p.throwT <= 1) { armRx = -2.9 + p.throwT * 2.7; }
    const k = Math.min(1, dt * 12);
    const lerpR = (o: THREE.Object3D, ax: number, az = 0) => { o.rotation.x += (ax - o.rotation.x) * k; o.rotation.z += (az - o.rotation.z) * k; };
    lerpR(this.armL, armLx, armLz); lerpR(this.armR, armRx, armRz);
    lerpR(this.thighL, thL); lerpR(this.thighR, thR); lerpR(this.shinL, shL); lerpR(this.shinR, shR);
    this.torso.rotation.x += (tx - this.torso.rotation.x) * k;
    this.hips.position.y += (hipY - this.hips.position.y) * Math.min(1, dt * 10);
    // whole-body tilt for dead / roll
    this.tilt.rotation.x = -this.lieSmooth * Math.PI / 2 + (p.roll > 0 ? p.roll * Math.PI * 2 : 0);
    this.tilt.position.y = this.lieSmooth * 0.2 + (p.roll > 0 ? 0.5 * Math.sin(p.roll * Math.PI) * 0 : 0);
    this.tilt.position.z = 0;
    if (p.roll > 0) { this.tilt.position.y = 0.75 * (1 - Math.cos(p.roll * Math.PI * 2)) * 0.4; this.tilt.rotation.x = p.roll * Math.PI * 2; }
    // subtle head look / idle
    if (!p.seated && !p.aim && p.speed < 0.5) {
      this.torso.rotation.y = Math.sin(this.phase * 0.3) * 0.08;
    } else {
      this.torso.rotation.y *= 0.9;
    }
    void b;
  }
}

export function buildGun(id: string): THREE.Object3D {
  const g = new THREE.Group();
  const dark = "#202226", metal = "#4a4e55", wood = "#6a4a2a", steel = "#cfd8e0";
  const mk = (list: THREE.BufferGeometry[]) => { const m = new THREE.Mesh(merge(list), humanMat); m.castShadow = false; g.add(m); };
  switch (id) {
    case "pistol": mk([boxG(0.04, 0.05, 0.2, 0, 0, 0.1, dark), boxG(0.035, 0.1, 0.05, 0, -0.07, 0.03, "#333")]); break;
    case "smg": mk([boxG(0.05, 0.08, 0.3, 0, 0, 0.14, dark), boxG(0.035, 0.16, 0.05, 0, -0.11, 0.1, metal), boxG(0.04, 0.09, 0.05, 0, -0.06, 0.0, dark)]); break;
    case "shotgun": mk([boxG(0.05, 0.06, 0.55, 0, 0, 0.26, wood), boxG(0.04, 0.04, 0.3, 0, 0.02, 0.5, metal)]); break;
    case "rifle": mk([boxG(0.05, 0.08, 0.5, 0, 0, 0.22, dark), boxG(0.04, 0.04, 0.25, 0, 0.01, 0.6, metal), boxG(0.035, 0.14, 0.06, 0, -0.1, 0.18, dark), boxG(0.05, 0.1, 0.18, 0, -0.01, -0.12, "#2f3a2f")]); break;
    case "sniper": mk([boxG(0.05, 0.08, 0.7, 0, 0, 0.3, dark), boxG(0.03, 0.03, 0.45, 0, 0.0, 0.88, metal), cylG(0.03, 0.03, 0.3, 0, 0.09, 0.28, "#111").rotateX(Math.PI / 2), boxG(0.06, 0.1, 0.2, 0, -0.01, -0.15, dark)]); break;
    case "rpg": mk([cylG(0.06, 0.06, 1.0, 0, 0.02, 0.3, "#4a4a3a", 8).rotateX(Math.PI / 2), cylG(0.1, 0.05, 0.25, 0, 0.02, 0.9, "#6a6a50", 8).rotateX(Math.PI / 2)]); break;
    case "katana": mk([boxG(0.02, 0.04, 0.8, 0, 0, 0.5, steel), boxG(0.04, 0.05, 0.2, 0, 0, 0.0, "#1a1a22"), boxG(0.1, 0.02, 0.06, 0, 0, 0.12, "#d8b040")]); break;
    case "bat": mk([boxG(0.04, 0.04, 0.7, 0, 0, 0.4, "#666"), boxG(0.05, 0.05, 0.25, 0, 0, 0.05, "#333")]); break;
    case "revolver": mk([boxG(0.045, 0.06, 0.18, 0, 0, 0.09, "#444"), boxG(0.04, 0.12, 0.05, 0, -0.08, 0.04, "#222"), cylG(0.035, 0.035, 0.06, 0, 0.01, 0.12, "#555", 6).rotateX(Math.PI / 2)]); break;
    case "uzi": mk([boxG(0.04, 0.07, 0.22, 0, 0, 0.1, "#1a1a1a"), boxG(0.03, 0.14, 0.04, 0, -0.1, 0.08, metal)]); break;
    case "lmg": mk([boxG(0.06, 0.1, 0.65, 0, 0, 0.28, "#2a2a22"), boxG(0.045, 0.05, 0.3, 0, 0.02, 0.7, metal), boxG(0.05, 0.18, 0.08, 0, -0.12, 0.2, dark)]); break;
    case "crossbow": mk([boxG(0.03, 0.03, 0.55, 0, 0, 0.25, "#5a3a2a"), boxG(0.25, 0.02, 0.04, 0, 0.02, 0.45, wood), boxG(0.04, 0.08, 0.06, 0, -0.06, 0.1, dark)]); break;
    case "grenade": mk([sphG(0.05, 0, 0, 0.0, "#3a5a2a")]); break;
    default: break;
  }
  return g;
}

// ---------- VEHICLES ----------
export const bodyMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.7, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.35 });
export const glassMatCar = new THREE.MeshPhysicalMaterial({ color: 0x0a141c, roughness: 0.03, metalness: 0.92, envMapIntensity: 2.0, clearcoat: 1, clearcoatRoughness: 0.02 });
export const wreckMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.1, color: 0x2a2a2c });
const wheelMatS = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.25, envMapIntensity: 0.8 });
export const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.2) });
export const tailDim = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 0.04, 0.04) });
export const tailBright = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.15, 0.1) });
export const redLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.1, 0.1) });
export const blueLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.4, 3) });
export const glowTexCache: { tex?: THREE.Texture } = {};

export interface VehicleModel {
  group: THREE.Group; body: THREE.Mesh; wheels: THREE.Mesh[]; steer: THREE.Group[]; head: THREE.Mesh | null; tail: THREE.Mesh | null;
  siren: { red: THREE.Mesh; blue: THREE.Mesh } | null; rotor: THREE.Object3D | null; tailRotor: THREE.Object3D | null;
  seat: THREE.Vector3; seatsExtra: THREE.Vector3[]; beams: THREE.Mesh[]; bike: boolean; lean: THREE.Group; glass: THREE.Mesh | null; blob: THREE.Mesh | null;
}
const geoCache = new Map<string, THREE.BufferGeometry>();
let wheelGeo: THREE.BufferGeometry | null = null;
function getWheelGeo() {
  if (wheelGeo) return wheelGeo;
  // High-detail wheel: 48 segments for smooth curves, always round regardless of quality
  const t = cylG(1, 1, 0.9, 0, 0, 0, "#141417", 48).rotateZ(Math.PI / 2);             // tread
  const wall = cylG(0.93, 0.93, 1.0, 0, 0, 0, "#1d1d21", 48).rotateZ(Math.PI / 2);   // sidewall
  const lip = cylG(0.66, 0.66, 1.03, 0, 0, 0, "#9aa1aa", 32).rotateZ(Math.PI / 2);   // rim lip
  const dish = cylG(0.5, 0.5, 1.045, 0, 0, 0, "#6c727a", 32).rotateZ(Math.PI / 2);    // dished face
  const disc = cylG(0.56, 0.56, 0.5, 0, 0, 0, "#3a3d42", 32).rotateZ(Math.PI / 2);    // brake disc
  const cap = cylG(0.14, 0.14, 1.07, 0, 0, 0, "#c8ccd2", 20).rotateZ(Math.PI / 2);
  const spokes = [0, 1, 2, 3, 4].map((i) => boxG(1.06, 1.08, 0.1, 0, 0, 0, "#aeb4bc").rotateX((i * Math.PI) / 5));
  wheelGeo = merge([t, wall, disc, lip, dish, cap, ...spokes]);
  return wheelGeo;
}

export function buildVehicle(def: VehicleDef, colorHex: string): VehicleModel {
  const { w, l, h } = def;
  const group = new THREE.Group();
  const lean = new THREE.Group();
  group.add(lean);
  const parts: THREE.BufferGeometry[] = [];
  const glass = "#10202e", trim = "#18181c", chrome = "#c8ccd2", col = colorHex;
  const wheels: THREE.Mesh[] = [], steer: THREE.Group[] = [];
  let head: THREE.Mesh | null = null, tail: THREE.Mesh | null = null;
  let siren: VehicleModel["siren"] = null, rotor: THREE.Object3D | null = null, tailRotor: THREE.Object3D | null = null;
  let seat = new THREE.Vector3(-0.38 * w / 1.8, 0.55, -0.1 * l / 4.5);
  let wr = 0.33, wheelBase = l * 0.62, track = w * 0.88;
  const lights: THREE.BufferGeometry[] = [], tails: THREE.BufferGeometry[] = [];
  const m = def.model;
  const ground = 0.28;
  const addLights = (zf: number, zb: number, yh: number, spread = 0.36) => {
    lights.push(boxG(0.24, 0.1, 0.05, w * spread, yh, zf, "#fff"), boxG(0.24, 0.1, 0.05, -w * spread, yh, zf, "#fff"));
    tails.push(boxG(0.26, 0.1, 0.05, w * spread, yh, zb, "#f00"), boxG(0.26, 0.1, 0.05, -w * spread, yh, zb, "#f00"));
  };
  const bike = def.kind === "bike";
  if (def.kind === "car") {
    switch (m) {
      case "kei": case "sedan": case "taxi": case "police": case "sport": case "super": case "suv": {
        const low = m === "sport" || m === "super";
        const bh = h * (low ? 0.5 : m === "suv" ? 0.5 : 0.46);
        parts.push(taper(w, w, ground, ground + bh, -l / 2, l / 2, -l / 2 + 0.05, l / 2 - 0.05, m === "police" ? "#101216" : col));
        // hood / trunk plates for rounder silhouette
        const cb = m === "kei" ? -0.42 : m === "suv" ? -0.45 : low ? -0.22 : -0.3, cf = m === "kei" ? 0.18 : m === "suv" ? 0.22 : low ? 0.08 : 0.16;
        const ct = ground + bh, ch = h - ct;
        parts.push(taper(w * 0.94, w * 0.84, ct, ct + ch, l * cb, l * (cf + (low ? 0.1 : 0.04)), l * (cb + (low ? 0.1 : 0.07)), l * (cf - (low ? 0.06 : 0.05)), glass));
        parts.push(taper(w * 0.86, w * 0.84, ct + ch - 0.02, ct + ch + 0.05, l * (cb + 0.08), l * (cf - 0.06), l * (cb + 0.07), l * (cf - 0.05), m === "police" ? "#f4f4f4" : col));
        if (m === "police") { parts.push(taper(w + 0.01, w + 0.01, ground + 0.12, ground + bh - 0.05, -l / 2 + 0.7, l / 2 - 0.9, -l / 2 + 0.7, l / 2 - 0.9, "#f4f4f4")); parts.push(boxG(w * 0.9, 0.04, 0.6, 0, ground + bh + 0.01, l * 0.33, "#101216")); }
        parts.push(boxG(w * 0.98, 0.14, 0.12, 0, ground + 0.1, l / 2 - 0.04, trim), boxG(w * 0.98, 0.14, 0.12, 0, ground + 0.1, -l / 2 + 0.04, trim));
        parts.push(boxG(w * 0.5, 0.09, 0.03, 0, ground + 0.24, l / 2 - 0.01, "#222")); // grille
        parts.push(boxG(0.12, 0.08, 0.12, w / 2 + 0.03, ct + 0.05, l * (cf - 0.02), col), boxG(0.12, 0.08, 0.12, -w / 2 - 0.03, ct + 0.05, l * (cf - 0.02), col)); // mirrors
        if (m === "taxi") { parts.push(boxG(0.7, 0.2, 0.28, 0, h + 0.1, 0, "#f2f2f2")); }
        if (m === "super") { parts.push(boxG(w * 0.9, 0.05, 0.3, 0, h * 0.95, -l / 2 + 0.1, trim), boxG(0.06, 0.2, 0.06, w * 0.38, h * 0.85, -l / 2 + 0.12, trim), boxG(0.06, 0.2, 0.06, -w * 0.38, h * 0.85, -l / 2 + 0.12, trim)); }
        if (m === "suv") parts.push(boxG(w * 0.7, 0.05, l * 0.3, 0, h + 0.03, -l * 0.05, trim));
        addLights(l / 2 + 0.005, -l / 2 - 0.005, ground + bh * 0.62, 0.34);
        // headlight bezels, number plates, door seams + handles, A/B/C pillars, exhaust tips
        for (const sx of [-1, 1]) {
          parts.push(boxG(0.3, 0.14, 0.03, sx * w * 0.34, ground + bh * 0.62, l / 2 - 0.005, "#0e0e11"));
          for (const dz of [0.1, -0.22]) parts.push(boxG(0.012, bh * 0.78, 0.014, sx * (w / 2 + 0.003), ground + bh * 0.52, l * dz, "#07070a"));
          parts.push(boxG(0.02, 0.025, 0.14, sx * (w / 2 + 0.01), ground + bh * 0.72, l * 0.06, "#a8adb4"), boxG(0.02, 0.025, 0.14, sx * (w / 2 + 0.01), ground + bh * 0.72, -l * 0.17, "#a8adb4"));
          parts.push(boxG(0.045, ch * 0.96, 0.07, sx * w * 0.44, ct + ch * 0.48, l * (cf - 0.02), col), boxG(0.045, ch * 0.96, 0.07, sx * w * 0.44, ct + ch * 0.48, l * (cb + 0.03), col), boxG(0.04, ch * 0.96, 0.05, sx * w * 0.45, ct + ch * 0.48, l * (cb + cf) / 2, col));
          parts.push(cylG(0.035, 0.035, 0.14, sx * w * 0.3, ground + 0.12, -l / 2 - 0.05, "#7c8088", 8).rotateX(Math.PI / 2));
        }
        parts.push(boxG(0.5, 0.11, 0.02, 0, ground + 0.3, l / 2 + 0.002, "#ecebe4"), boxG(0.5, 0.11, 0.02, 0, ground + 0.34, -l / 2 - 0.002, "#ecebe4"));
        if (m === "police") {
          const sm = new THREE.Group();
          const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), redLightMat), b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), blueLightMat);
          r.position.set(0.28, h + 0.08, 0); b.position.set(-0.28, h + 0.08, 0);
          sm.add(r, b); lean.add(sm); siren = { red: r, blue: b };
        }
        seat.set(-w * 0.22, ground + bh * 0.9, l * (cb + cf) / 2 * 0.9 + 0.05);
        break;
      }
      case "van": case "swat": {
        parts.push(taper(w, w, ground, h * 0.55, -l / 2, l / 2, -l / 2, l / 2 - 0.15, m === "swat" ? "#1c2230" : col));
        parts.push(taper(w * 0.96, w * 0.94, h * 0.55, h, -l / 2, l / 2 - 0.35, -l / 2 + 0.1, l / 2 - 1.3, m === "swat" ? "#1c2230" : col));
        parts.push(taper(w * 0.9, w * 0.88, h * 0.56, h * 0.9, l / 2 - 1.0, l / 2 - 0.3, l / 2 - 1.3, l / 2 - 0.95, glass));
        parts.push(boxG(w * 0.97, h * 0.18, l * 0.5, 0, h * 0.7, -l * 0.15, glass));
        if (m === "swat") { parts.push(boxG(w, 0.2, 0.2, 0, ground + 0.15, l / 2, "#333"), boxG(w * 0.8, 0.12, 0.4, 0, h + 0.05, 0.5, "#cdd2d8")); const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), redLightMat), b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.2), blueLightMat); r.position.set(0.3, h + 0.15, 0.5); b.position.set(-0.3, h + 0.15, 0.5); lean.add(r, b); siren = { red: r, blue: b }; }
        parts.push(boxG(w * 0.98, 0.14, 0.12, 0, ground + 0.1, l / 2 - 0.04, trim), boxG(w * 0.98, 0.14, 0.12, 0, ground + 0.1, -l / 2 + 0.04, trim));
        addLights(l / 2 - 0.1, -l / 2 - 0.005, ground + 0.5, 0.36);
        seat.set(-w * 0.22, ground + 0.7, l * 0.25);
        break;
      }
      case "truck": {
        parts.push(taper(w, w, ground, 1.0, -l / 2, l / 2, -l / 2, l / 2, "#e8e8e8"));
        parts.push(taper(w * 0.96, w * 0.9, 1.0, 2.35, l / 2 - 2.3, l / 2, l / 2 - 2.3, l / 2 - 0.4, col));
        parts.push(taper(w * 0.9, w * 0.88, 1.5, 2.25, l / 2 - 0.9, l / 2 - 0.25, l / 2 - 0.95, l / 2 - 0.5, glass));
        parts.push(boxG(w * 0.98, h - 1.05, l - 2.8, 0, 1.05 + (h - 1.05) / 2, -l / 2 + (l - 2.8) / 2, "#f4f4f6"));
        parts.push(boxG(w * 0.99, 0.12, l - 2.8, 0, 1.2, -l / 2 + (l - 2.8) / 2, col));
        addLights(l / 2 - 0.02, -l / 2 - 0.005, 0.7, 0.38);
        seat.set(-w * 0.25, 1.35, l / 2 - 1.2);
        wheelBase = l * 0.6;
        break;
      }
      case "bus": {
        parts.push(taper(w, w, ground, h, -l / 2, l / 2, -l / 2, l / 2 - 0.3, col));
        parts.push(boxG(w * 1.01, h * 0.3, l * 0.92, 0, h * 0.62, 0, glass));
        parts.push(boxG(w * 0.92, h * 0.34, 0.05, 0, h * 0.58, l / 2 - 0.12, glass));
        parts.push(boxG(w * 0.98, h * 0.12, l * 0.98, 0, h * 0.97, 0, "#ddd"));
        parts.push(boxG(w * 0.6, 0.18, 0.04, 0, h * 0.85, l / 2 - 0.2, "#ffd24a"));
        addLights(l / 2 - 0.15, -l / 2 - 0.005, ground + 0.7, 0.38);
        seat.set(-w * 0.28, 1.6, l / 2 - 1.5);
        wheelBase = l * 0.58;
        break;
      }
    }
    // wheels
    const wg = getWheelGeo();
    const wpos: [number, number][] = m === "bus" || m === "truck" ? [[1, wheelBase / 2], [-1, wheelBase / 2], [1, -wheelBase / 2 + 0.2], [-1, -wheelBase / 2 + 0.2]] : [[1, wheelBase / 2], [-1, wheelBase / 2], [1, -wheelBase / 2], [-1, -wheelBase / 2]];
    if (m === "bus" || m === "truck") { wr = 0.5; } else if (m === "suv" || m === "van" || m === "swat") wr = 0.38; else if (low(m)) wr = 0.34;
    wpos.forEach(([sx, z], k) => {
      const piv = new THREE.Group();
      piv.position.set(sx * track / 2 * (1.0), wr, z);
      // round tires only — no square covers so the rotating wheels stay visible
      const mesh = new THREE.Mesh(wg, wheelMatS); mesh.scale.set(wr * 0.55, wr, wr); mesh.castShadow = true;
      if (sx < 0) mesh.rotation.y = 0;
      piv.add(mesh); lean.add(piv); wheels.push(mesh);
      if (k < 2) steer.push(piv);
    });
    // wheel arches (dark discs behind wheels) — skipped; shadow underneath
  } else if (bike) {
    const sc = m === "scooter";
    const bl = l;
    parts.push(boxG(0.22, 0.28, bl * 0.5, 0, 0.62, 0, col));
    if (sc) { parts.push(boxG(0.3, 0.55, 0.34, 0, 0.55, bl * 0.32, col), boxG(0.32, 0.1, bl * 0.5, 0, 0.32, 0, col), boxG(0.28, 0.12, 0.6, 0, 0.78, -bl * 0.18, "#222")); }
    else { parts.push(boxG(0.3, 0.38, 0.8, 0, 0.7, bl * 0.18, col), boxG(0.26, 0.2, 0.8, 0, 0.9, -bl * 0.05, "#222"), boxG(0.18, 0.1, 0.5, 0, 0.95, -bl * 0.28, col)); parts.push(boxG(0.22, 0.2, 0.5, 0, 0.38, 0.0, "#2a2a2e")); }
    parts.push(boxG(0.7, 0.05, 0.05, 0, 1.05, bl * (sc ? 0.28 : 0.3), "#111"));
    parts.push(boxG(0.05, 0.5, 0.05, 0, 0.8, bl * 0.3, "#999"));
    lights.push(boxG(0.18, 0.12, 0.05, 0, sc ? 0.98 : 0.95, bl * 0.4, "#fff"));
    tails.push(boxG(0.16, 0.08, 0.05, 0, 0.78, -bl * 0.46, "#f00"));
    wr = sc ? 0.26 : 0.32;
    const wg = getWheelGeo();
    for (const z of [bl * 0.36, -bl * 0.36]) {
      const piv = new THREE.Group(); piv.position.set(0, wr, z);
      const mesh = new THREE.Mesh(wg, wheelMatS); mesh.scale.set(0.12, wr, wr); mesh.castShadow = true; piv.add(mesh); lean.add(piv); wheels.push(mesh);
      if (z > 0) steer.push(piv);
    }
    seat.set(0, sc ? 0.62 : 0.74, -bl * 0.1);
  } else if (def.kind === "heli") {
    const police = m === "pheli";
    const body = police ? "#f4f4f4" : col;
    parts.push(sphG(1.3, 0, 1.5, 0.6, body, 0.95).scale(0.9, 1, 1.35));
    parts.push(boxG(0.35, 0.4, 4.2, 0, 1.8, -3.0, body));
    parts.push(boxG(0.05, 1.1, 0.7, 0, 2.2, -5.0, body));
    parts.push(taper(1.7, 1.2, 1.1, 2.2, 0.8, 1.8, 0.9, 1.6, "#0e1e2c"));
    parts.push(boxG(0.1, 0.1, 3.0, 0.9, 0.3, 0.4, "#222"), boxG(0.1, 0.1, 3.0, -0.9, 0.3, 0.4, "#222"), boxG(0.08, 0.8, 0.08, 0.85, 0.7, 1.2, "#222"), boxG(0.08, 0.8, 0.08, -0.85, 0.7, 1.2, "#222"), boxG(0.08, 0.8, 0.08, 0.85, 0.7, -0.4, "#222"), boxG(0.08, 0.8, 0.08, -0.85, 0.7, -0.4, "#222"));
    if (police) { parts.push(boxG(2.6, 0.12, 0.4, 0, 1.55, 0.6, "#18202c")); }
    const rg = new THREE.Group(); rg.position.set(0, 2.85, 0.4);
    const bl = merge([boxG(9.5, 0.04, 0.3, 0, 0, 0, "#18181a"), boxG(0.3, 0.04, 9.5, 0, 0, 0, "#18181a"), cylG(0.15, 0.15, 0.3, 0, -0.05, 0, "#666", 6)]);
    const rm = new THREE.Mesh(bl, wheelMatS); rg.add(rm); lean.add(rg); rotor = rg;
    const tg = new THREE.Group(); tg.position.set(0.12, 2.2, -5.0);
    const tm = new THREE.Mesh(merge([boxG(0.03, 1.4, 0.12, 0, 0, 0, "#18181a"), boxG(0.03, 0.12, 1.4, 0, 0, 0, "#18181a")]), wheelMatS); tg.add(tm); lean.add(tg); tailRotor = tg;
    lights.push(boxG(0.2, 0.2, 0.05, 0, 1.0, 2.2, "#fff"));
    tails.push(boxG(0.14, 0.14, 0.05, 0, 2.2, -5.4, "#f00"));
    seat.set(-0.45, 1.05, 1.0);
    if (police) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), redLightMat), b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), blueLightMat); r.position.set(0.5, 0.45, 0.9); b.position.set(-0.5, 0.45, 0.9); lean.add(r, b); siren = { red: r, blue: b }; }
  } else if (def.kind === "boat") {
    parts.push(taper(w, w * 0.9, 0.0, 0.8, -l / 2, l / 2 - 1.8, -l / 2, l / 2 - 1.6, col));
    parts.push(taper(w * 0.9, 0.2, 0.0, 0.8, l / 2 - 1.8, l / 2, l / 2 - 1.6, l / 2 + 0.6, col));
    parts.push(boxG(w * 0.86, 0.12, l * 0.85, 0, 0.82, -0.2, "#e8e8ec"));
    parts.push(taper(w * 0.8, w * 0.7, 0.88, 1.5, -0.2, 1.1, -0.1, 0.5, "#0e2030"));
    parts.push(boxG(0.5, 0.6, 0.5, 0, 0.7, -l / 2 - 0.1, "#222"));
    seat.set(-0.4, 0.95, 0.2);
    lights.push(boxG(0.2, 0.12, 0.05, 0, 0.95, 1.2, "#fff"));
    tails.push(boxG(0.14, 0.08, 0.05, 0.6, 0.95, -l / 2 + 0.2, "#f00"));
  }
  function low(mm: string) { return mm === "sport" || mm === "super"; }
  if (def.kind === "car") seat.y = m === "bus" ? 0.75 : m === "truck" ? 0.5 : m === "van" || m === "swat" || m === "suv" ? 0.12 : Math.min(0.05, h - 1.4);
  else if (bike) seat.y = 0;
  else if (def.kind === "heli") seat.y = 0.5;
  else if (def.kind === "boat") seat.y = 0.45;
  // split dark-bluish window panes from the paint so they get a mirror-like glass material
  const isGlass = (g: THREE.BufferGeometry) => { const c = g.getAttribute("color"); if (!c) return false; const r = c.getX(0), gg = c.getY(0), b = c.getZ(0); return r < 0.012 && b > r * 2 && b < 0.06 && gg < 0.03; };
  const paintParts = parts.filter((g) => !isGlass(g)), glassParts = parts.filter((g) => isGlass(g));
  const body = new THREE.Mesh(merge(paintParts.length ? paintParts : parts), bodyMat);
  body.castShadow = true; body.receiveShadow = false;
  lean.add(body);
  let glassMesh: THREE.Mesh | null = null;
  if (glassParts.length && paintParts.length) { glassMesh = new THREE.Mesh(merge(glassParts), glassMatCar); glassMesh.castShadow = false; lean.add(glassMesh); }
  // soft contact shadow blob
  let blob: THREE.Mesh | null = null;
  if (def.kind === "car" || def.kind === "bike") {
    if (!blobTex) blobTex = makeBlobShadow();
    blob = new THREE.Mesh(new THREE.PlaneGeometry(w * (bike ? 2.6 : 1.55), l * 1.22), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.62, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.06; blob.renderOrder = 1; group.add(blob);
  }
  if (lights.length) { head = new THREE.Mesh(merge(lights), headMat); lean.add(head); }
  if (tails.length) { tail = new THREE.Mesh(merge(tails), tailDim); lean.add(tail); }
  // headlight ground beams
  const beams: THREE.Mesh[] = [];
  if (def.kind !== "heli") {
    if (!glowTexCache.tex) {
      const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d")!;
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,0.9)"); gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64); glowTexCache.tex = new THREE.CanvasTexture(c);
    }
    const bm = new THREE.MeshBasicMaterial({ map: glowTexCache.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(1.0, 0.92, 0.7), opacity: 0 });
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(w * (bike ? 3 : 2.6), l * 2.2), bm);
    beam.rotation.x = -Math.PI / 2; beam.position.set(0, 0.06, l / 2 + l * 0.9); beam.renderOrder = 3;
    group.add(beam); beams.push(beam);
  }
  void wr;
  return { group, body, wheels, steer, head, tail, siren, rotor, tailRotor, seat, seatsExtra: [], beams, bike, lean, glass: glassMesh, blob };
}
export const WHEEL_R: Record<string, number> = { bus: 0.5, truck: 0.5, suv: 0.38, van: 0.38, swat: 0.38, scooter: 0.26, bike: 0.32 };
void geoCache;
