import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VehicleDef } from "./config";
import { clamp } from "./util";
import { makeBlobShadow } from "./pbr";
import { instantiate, pickModel, type ClipName, type Pool } from "./characters";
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
  /** character file; chosen on first use and kept so saves and shop changes keep the same person */
  model?: string;
  tintTop?: string; tintBottom?: string; tintHair?: string;
}
/** material for held weapons */
export const humanMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35, envMapIntensity: 1.0 });

function poolFor(o: Outfit): Pool {
  switch (o.style) {
    case "cop": return "cop";
    case "swat": return "swat";
    case "gang": return "gang";
    case "worker": return "worker";
    case "suit": return o.female ? "biz_f" : "biz_m";
    default: return o.female ? "civ_f" : "civ_m";
  }
}

export interface PoseIn {
  speed: number; aim: boolean; aimPitch: number; seated: boolean; driving: boolean; dead: boolean; swim: boolean; crouch: boolean;
  melee: number; twoHand: boolean; hasGun: boolean; lie: number; roll: number; bike?: boolean; sprint?: boolean; throwT?: number; cower?: boolean; phone?: boolean; sitIdle?: boolean;
  air?: boolean; mood?: Mood;
}
export type Mood = "neutral" | "happy" | "sad" | "angry" | "surprise" | "talk";
const FACE = ["happy", "sad", "angry", "surprise", "talk"] as const;

const V = () => new THREE.Vector3();
const _a = V(), _b = V(), _dir = V(), _x = V(), _y = V(), _z = V();
const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qr = new THREE.Quaternion();
const _m = new THREE.Matrix4();

type Limb = "armL" | "armR" | "foreL" | "foreR" | "thighL" | "thighR" | "shinL" | "shinR";
const LIMB_BONES: Record<Limb, [string, string]> = {
  armL: ["Bip01_L_UpperArm", "Bip01_L_Forearm"], foreL: ["Bip01_L_Forearm", "Bip01_L_Hand"],
  armR: ["Bip01_R_UpperArm", "Bip01_R_Forearm"], foreR: ["Bip01_R_Forearm", "Bip01_R_Hand"],
  thighL: ["Bip01_L_Thigh", "Bip01_L_Calf"], shinL: ["Bip01_L_Calf", "Bip01_L_Foot"],
  thighR: ["Bip01_R_Thigh", "Bip01_R_Calf"], shinR: ["Bip01_R_Calf", "Bip01_R_Foot"],
};
const LIMBS = Object.keys(LIMB_BONES) as Limb[];

// soft contact shadow that grounds people even where the sun's shadow map is off or coarse
let contact: { geo: THREE.PlaneGeometry; mat: THREE.MeshBasicMaterial } | null = null;
function contactShadow() {
  contact ||= { geo: new THREE.PlaneGeometry(0.85, 0.85).rotateX(-Math.PI / 2), mat: new THREE.MeshBasicMaterial({ map: makeBlobShadow(), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }) };
  const m = new THREE.Mesh(contact.geo, contact.mat);
  m.position.y = 0.02; m.renderOrder = 1;
  return m;
}

export class Human {
  private blob = contactShadow();
  /** set by the game each frame for distance-based detail */
  static viewer: THREE.Vector3 | null = null;
  root = new THREE.Group();
  tilt = new THREE.Group();
  hips = new THREE.Group();
  gunHolder = new THREE.Group(); gun: THREE.Object3D | null = null; gunId = "";
  phase = Math.random(); lieSmooth = 0; outfit: Outfit;
  private inst: ReturnType<typeof instantiate>;
  private mixer: THREE.AnimationMixer;
  private actions = {} as Record<ClipName, THREE.AnimationAction>;
  private weights = {} as Record<ClipName, number>;
  private limbDir = {} as Record<Limb, THREE.Vector3>;
  private limbW = {} as Record<Limb, number>;
  private lean = 0; private face = [0, 0, 0, 0, 0]; private blinkT = Math.random() * 4; private t = Math.random() * 10;
  private skipped = 0; private skipN = 0; private shadows = true; private far = false;
  private idleClip: ClipName = Math.random() < 0.25 ? "look" : "idle";

  constructor(o: Outfit) {
    o.model ||= pickModel(poolFor(o));
    this.outfit = o;
    this.inst = instantiate(o.model);
    const b = o.style === "hero" ? (o.build ?? 1) : 1;
    // height and build variety: the same face never stands at quite the same size twice
    const h = o.style === "hero" ? (o.female ? 0.99 : 1) : 0.95 + Math.random() * 0.09;
    this.inst.scene.scale.set(h * (1 + (b - 1) * 0.55), h, h * (1 + (b - 1) * 0.55));
    this.hips.add(this.inst.scene);
    this.tilt.add(this.hips);
    this.root.add(this.tilt, this.gunHolder, this.blob);
    this.mixer = new THREE.AnimationMixer(this.inst.scene);
    for (const k of Object.keys(this.inst.clips) as ClipName[]) {
      const a = this.mixer.clipAction(this.inst.clips[k].clip);
      a.play(); a.setEffectiveWeight(0); a.time = Math.random() * a.getClip().duration;
      this.actions[k] = a; this.weights[k] = 0;
    }
    this.weights.idle = 1;
    for (const l of LIMBS) { this.limbDir[l] = new THREE.Vector3(0, -1, 0); this.limbW[l] = 0; }
    for (const m of this.inst.lod[0].concat(this.inst.lod[1])) {
      m.receiveShadow = false;
    }
    this.applyTint();
    this.setLod(0);
    this.actions.idle.setEffectiveWeight(1);
    this.mixer.update(0);
    // culling bounds need posed bone matrices; widened because poses move outside them
    this.inst.scene.updateMatrixWorld(true);
    for (const m of this.inst.lod[0].concat(this.inst.lod[1])) { m.computeBoundingSphere(); m.boundingSphere!.radius *= 1.6; }
  }

  private applyTint() {
    const o = this.outfit;
    if (!o.tintTop && !o.tintBottom && !o.tintHair) return;
    for (const m of this.inst.lod[0].concat(this.inst.lod[1])) {
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat.name === "body") {
        const own = mat.clone(), src = mat.userData.tint;
        own.onBeforeCompile = (s, r) => { mat.onBeforeCompile(s, r); s.uniforms.uTop = { value: new THREE.Color(o.tintTop || "#000") }; s.uniforms.uBottom = { value: new THREE.Color(o.tintBottom || "#000") }; s.uniforms.uAmt = { value: new THREE.Vector2(o.tintTop ? 0.9 : 0, o.tintBottom ? 0.9 : 0) }; };
        own.customProgramCacheKey = () => "tint" + o.tintTop + o.tintBottom;
        own.userData.tint = src; m.material = own;
      } else if (mat.name === "opacity" && o.tintHair) { const own = mat.clone(); own.color.set(o.tintHair); m.material = own; }
    }
  }

  /** free the per-person GPU bone texture (geometry and textures are shared) */
  dispose() {
    this.mixer.stopAllAction();
    for (const m of this.inst.lod[0].concat(this.inst.lod[1])) m.skeleton.dispose();
  }
  private setLod(level: number) {
    for (const m of this.inst.lod[0]) m.visible = level === 0;
    for (const m of this.inst.lod[1]) m.visible = level === 1;
  }
  setShadows(on: boolean) {
    this.shadows = on;
    for (const m of this.inst.lod[0].concat(this.inst.lod[1])) m.castShadow = on && !this.far;
  }

  setGun(id: string | null) {
    if (this.gunId === (id || "")) return;
    this.gunId = id || "";
    if (this.gun) { this.gunHolder.remove(this.gun); this.gun = null; }
    if (id && id !== "fist") { this.gun = buildGun(id); this.gunHolder.add(this.gun); this.placeGun(); }
  }
  muzzleWorld(out: THREE.Vector3) {
    this.gunHolder.updateWorldMatrix(true, false);
    const len = this.gunId === "sniper" ? 1.0 : this.gunId === "rifle" || this.gunId === "rpg" ? 0.75 : this.gunId === "smg" || this.gunId === "shotgun" ? 0.55 : 0.3;
    return out.set(0, 0, len).applyMatrix4(this.gunHolder.matrixWorld);
  }

  /** put the weapon in the right hand, barrel along the forearm */
  private placeGun() {
    const hand = this.inst.bones.get("Bip01_R_Hand"), fore = this.inst.bones.get("Bip01_R_Forearm"), tip = this.inst.bones.get("Bip01_R_Finger2");
    if (!hand || !fore) return;
    this.root.updateWorldMatrix(true, false); this.tilt.updateWorldMatrix(false, true);
    hand.getWorldPosition(_a); fore.getWorldPosition(_b);
    _z.copy(_a).sub(_b).normalize();
    _y.set(0, 1, 0).addScaledVector(_z, -_z.y);
    if (_y.lengthSq() < 0.01) _y.set(0, 0, 1);
    _y.normalize(); _x.crossVectors(_y, _z);
    _m.makeBasis(_x, _y, _z); _qw.setFromRotationMatrix(_m);
    this.root.getWorldQuaternion(_qr);
    this.gunHolder.quaternion.copy(_qr).invert().multiply(_qw);
    if (tip) { tip.getWorldPosition(_b); _a.lerp(_b, 0.6); }
    this.gunHolder.position.copy(this.root.worldToLocal(_a));
  }

  /** point a limb segment along a direction given in character space (+z forward, +y up, +x the character's left) */
  private drive(limb: Limb, weight: number) {
    const [bn, cn] = LIMB_BONES[limb];
    const bone = this.inst.bones.get(bn), child = this.inst.bones.get(cn);
    if (!bone || !child || weight < 0.01) return;
    bone.updateWorldMatrix(true, true);
    bone.getWorldPosition(_a); child.getWorldPosition(_b);
    _b.sub(_a).normalize();
    this.tilt.getWorldQuaternion(_qr);
    _dir.copy(this.limbDir[limb]).normalize().applyQuaternion(_qr);
    _q.setFromUnitVectors(_b, _dir);
    bone.getWorldQuaternion(_qw); bone.parent!.getWorldQuaternion(_qp);
    _qw.premultiply(_q);
    _qp.invert().multiply(_qw);
    bone.quaternion.slerp(_qp, weight);
  }

  pose(dt: number, p: PoseIn) {
    // ---- level of detail ----
    let d = 0;
    if (Human.viewer) d = Math.hypot(this.root.position.x - Human.viewer.x, this.root.position.z - Human.viewer.z);
    if (p.seated) d = Math.max(0, d); // seated positions are vehicle-local
    const hero = this.outfit.style === "hero";
    const far = !hero && !p.seated && d > 22;
    if (far !== this.far) { this.far = far; this.setShadows(this.shadows); }
    this.setLod(far ? 1 : 0);
    this.blob.visible = !p.seated && !p.swim && !p.air && p.lie < 0.5 && d < 45;
    // distant people animate at a lower rate
    this.skipped += dt;
    const every = hero || p.seated ? 1 : d > 60 ? 4 : d > 35 ? 2 : 1;
    if (++this.skipN % every !== 0) return;
    dt = Math.min(0.15, this.skipped); this.skipped = 0;
    this.t += dt;
    this.lieSmooth += (p.lie - this.lieSmooth) * Math.min(1, dt * 8);

    // ---- base motion-capture clips ----
    const sp = p.speed, moving = !p.seated && !p.swim && p.lie < 0.5;
    const w: Record<ClipName, number> = { idle: 0, look: 0, walk: 0, run: 0, sit: 0, talk: 0, phone: 0, crouch: 0 };
    const walkV = this.inst.clips.walk.speed || 1.4, runV = this.inst.clips.run.speed || 3.6;
    if (p.seated) w.sit = 1;
    else {
      const move = moving ? clamp((sp - 0.08) / 0.7, 0, 1) : 0;
      const run = clamp((sp - walkV * 1.25) / (runV * 0.95 - walkV * 1.25), 0, 1);
      w.walk = move * (1 - run); w.run = move * run;
      const still = 1 - move;
      if (p.crouch && !p.swim) w.crouch = still;
      else if (p.phone) w.phone = still;
      else if (p.mood === "talk") w.talk = still;
      else w[this.idleClip] = still;
      if (p.swim || p.lie > 0.5) { w.walk = w.run = 0; w.idle = 1; }
    }
    const k = Math.min(1, dt * 9);
    let sum = 0;
    for (const n of Object.keys(this.actions) as ClipName[]) { this.weights[n] += (w[n] - this.weights[n]) * k; sum += this.weights[n]; }
    // walk and run share one stride phase so blending between them never scissors the legs
    const stride = this.weights.walk + this.weights.run;
    const runMix = stride > 0.001 ? this.weights.run / stride : 0;
    const cycle = THREE.MathUtils.lerp(this.actions.walk.getClip().duration, this.actions.run.getClip().duration, runMix);
    const clipV = THREE.MathUtils.lerp(walkV, runV, runMix);
    this.phase = (this.phase + (dt / cycle) * clamp(sp / clipV, 0.55, 1.7)) % 1;
    for (const n of Object.keys(this.actions) as ClipName[]) {
      const a = this.actions[n];
      a.setEffectiveWeight(this.weights[n] / (sum || 1));
      if (n === "walk" || n === "run") { a.time = this.phase * a.getClip().duration; a.timeScale = 0; }
    }
    this.mixer.update(dt);

    // ---- procedural layers (actions the capture library has no clips for) ----
    const want = {} as Record<Limb, number>;
    for (const l of LIMBS) want[l] = 0;
    const set = (l: Limb, x: number, y: number, z: number, wt = 1) => { this.limbDir[l].set(x, y, z); want[l] = wt; };
    const arm = (s: "L" | "R", upper: [number, number, number], fore: [number, number, number], wt = 1) => { set(`arm${s}`, ...upper, wt); set(`fore${s}`, ...fore, wt); };
    let lean = 0, hipDrop = 0;
    const cp = Math.cos(p.aimPitch), spit = Math.sin(p.aimPitch);
    if (p.crouch && !p.seated && sp > 0.2) { hipDrop = 0.22; lean = 0.35; set("thighL", 0.05, -0.75, 0.65, 0.45); set("thighR", -0.05, -0.75, 0.65, 0.45); }
    if (p.seated) {
      if (p.driving) {
        const y = p.bike ? -0.35 : -0.45;
        arm("L", [0.2, y, 0.8], [-0.15, p.bike ? -0.2 : 0.15, 0.95]); arm("R", [-0.2, y, 0.8], [0.15, p.bike ? -0.2 : 0.15, 0.95]);
        if (p.bike) { lean = 0.5; set("thighL", 0.3, -0.35, 0.85); set("thighR", -0.3, -0.35, 0.85); set("shinL", 0.05, -0.95, -0.3); set("shinR", -0.05, -0.95, -0.3); }
        if (p.sitIdle) want.armL = want.armR = want.foreL = want.foreR = 0;
      }
    }
    if (p.air && !p.swim && !p.seated) {
      set("thighL", 0.05, -0.6, 0.75); set("shinL", 0, -0.75, -0.65); set("thighR", -0.05, -0.95, 0.2); set("shinR", 0, -0.7, -0.7);
      arm("L", [0.6, -0.6, 0.2], [0.3, -0.1, 0.9], 0.7); arm("R", [-0.6, -0.6, 0.2], [-0.3, -0.1, 0.9], 0.7);
    }
    if (p.swim) {
      const s = this.t * 4.5; lean = 1.15;
      arm("L", [0.35, Math.sin(s) * 0.6, Math.cos(s)], [0.2, Math.sin(s + 0.5) * 0.6, Math.cos(s + 0.5)]);
      arm("R", [-0.35, -Math.sin(s) * 0.6, -Math.cos(s)], [-0.2, -Math.sin(s + 0.5) * 0.6, -Math.cos(s + 0.5)]);
      set("thighL", 0.05, -0.55, -0.8 + Math.sin(s * 1.4) * 0.35); set("thighR", -0.05, -0.55, -0.8 - Math.sin(s * 1.4) * 0.35);
      set("shinL", 0, -0.4, -0.9); set("shinR", 0, -0.4, -0.9);
    }
    if (p.cower) {
      hipDrop = 0.4; lean = 0.6;
      arm("L", [0.35, 0.35, 0.8], [-0.6, 0.75, -0.1]); arm("R", [-0.35, 0.35, 0.8], [0.6, 0.75, -0.1]);
      set("thighL", 0.1, -0.35, 0.9); set("thighR", -0.1, -0.35, 0.9); set("shinL", 0, -0.75, -0.65); set("shinR", 0, -0.75, -0.65);
    }
    if (p.aim && p.hasGun) {
      arm("R", [-0.12, spit - 0.08, cp], [0.06, spit, cp]);
      if (p.twoHand) arm("L", [0.05, spit - 0.45, cp * 0.85], [-0.55, spit + 0.12, cp * 0.8]);
    } else if (p.hasGun && !p.seated && !p.swim) {
      if (p.twoHand) { arm("R", [-0.18, -0.92, 0.1], [0.45, -0.15, 0.85]); arm("L", [0.2, -0.75, 0.55], [-0.6, -0.05, 0.75]); }
      else set("foreR", -0.05, -0.9, 0.4, 0.5);
    }
    if (p.melee >= 0 && p.melee <= 1) {
      const m = p.melee;
      if (this.gunId === "katana" || this.gunId === "bat") {
        const a = 2.4 - m * 3.0; // overhead to low follow-through
        arm("R", [-0.25, Math.sin(a), Math.cos(a)], [0.1, Math.sin(a - 0.4), Math.cos(a - 0.4)]);
        arm("L", [0.1, Math.sin(a) * 0.8, Math.cos(a) * 0.8 + 0.2], [-0.5, Math.sin(a - 0.4), Math.cos(a - 0.4)], 0.8);
        lean = Math.sin(m * Math.PI) * 0.35;
      } else {
        const x = Math.sin(Math.min(1, m * 1.7) * Math.PI);
        arm("R", [-0.3 + x * 0.25, -0.7 + x * 0.65, -0.15 + x], [0.3 - x * 0.2, 0.55 - x * 0.45, 0.7 + x * 0.3]);
        arm("L", [0.35, -0.75, 0.35], [-0.35, 0.65, 0.6], 0.8);
        lean = x * 0.22;
      }
    }
    if (p.throwT !== undefined && p.throwT >= 0 && p.throwT <= 1) {
      const a = 2.6 - p.throwT * 2.6;
      arm("R", [-0.35, Math.sin(a), Math.cos(a)], [0, Math.sin(a - 0.3), Math.cos(a - 0.3)]);
    }
    const bk = Math.min(1, dt * 14);
    this.lean += (lean - this.lean) * bk;
    const spine = this.inst.bones.get("Bip01_Spine");
    if (spine && Math.abs(this.lean) > 0.01) {
      spine.updateWorldMatrix(true, false);
      this.tilt.getWorldQuaternion(_qr);
      _q.setFromAxisAngle(_x.set(1, 0, 0).applyQuaternion(_qr), this.lean);
      spine.getWorldQuaternion(_qw); spine.parent!.getWorldQuaternion(_qp);
      spine.quaternion.copy(_qp.invert().multiply(_qw.premultiply(_q)));
    }
    for (const l of LIMBS) { this.limbW[l] += (want[l] - this.limbW[l]) * bk; this.drive(l, this.limbW[l]); }

    // ---- hip height: seats, water and crouches ----
    const root01 = this.inst.bones.get("Bip01");
    const clipHip = (root01 ? root01.position.y : 0.92) * this.inst.scene.scale.y;
    let hy = -hipDrop;
    if (p.seated) hy = (p.bike ? 0.82 : 0.5) - clipHip;
    else if (p.swim) hy = -0.4;
    this.hips.position.y += (hy - this.hips.position.y) * Math.min(1, dt * 10);
    // whole-body tilt for dead / roll
    this.tilt.rotation.x = -this.lieSmooth * Math.PI / 2;
    this.tilt.position.y = this.lieSmooth * 0.14;
    if (p.roll > 0) { this.tilt.rotation.x = p.roll * Math.PI * 2; this.tilt.position.y = 0.3 * (1 - Math.cos(p.roll * Math.PI * 2)); }

    if (!far) this.updateFace(dt, p);
    if (this.gun) this.placeGun();
  }

  private updateFace(dt: number, p: PoseIn) {
    const mood: Mood = p.cower ? "surprise" : p.mood || (p.aim || p.melee >= 0 ? "angry" : "neutral");
    const k = Math.min(1, dt * 7);
    FACE.forEach((n, i) => {
      let target = mood === n ? 1 : 0;
      if (n === "talk" && (mood === "talk" || p.phone)) target = Math.max(0, Math.sin(this.t * 11) * 0.6 + Math.sin(this.t * 7.3) * 0.5);
      this.face[i] += (target - this.face[i]) * (n === "talk" ? Math.min(1, dt * 20) : k);
    });
    this.blinkT -= dt;
    if (this.blinkT < -0.14) this.blinkT = 1.8 + Math.random() * 3.5;
    const blink = p.dead || this.blinkT < 0 ? 1 : 0;
    for (const m of this.inst.lod[0]) {
      const inf = m.morphTargetInfluences, dict = m.morphTargetDictionary;
      if (!inf || !dict) continue;
      FACE.forEach((n, i) => { inf[dict[n]] = this.face[i]; });
      inf[dict.blink] = blink;
    }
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
