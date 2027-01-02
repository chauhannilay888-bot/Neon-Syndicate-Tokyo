import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp } from "./util";
import { makeBlobShadow } from "./pbr";
import { instantiate, pickModel, type ClipName, type Pool } from "./characters";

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
// bones that can touch the ground during a roll, with the flesh around each
const ROLL_CONTACTS: [string, number][] = [["Bip01_Head", 0.13], ["Bip01_Neck", 0.1], ["Bip01_Spine2", 0.15], ["Bip01_Pelvis", 0.15], ["Bip01_L_Calf", 0.07], ["Bip01_R_Calf", 0.07], ["Bip01_L_Foot", 0.08], ["Bip01_R_Foot", 0.08], ["Bip01_L_Hand", 0.04], ["Bip01_R_Hand", 0.04], ["Bip01_L_Forearm", 0.05], ["Bip01_R_Forearm", 0.05]];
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
  /** rotate about the body's middle, then rest whichever part is lowest on the ground */
  private rollOver(t: number, tuck: number) {
    const a = THREE.MathUtils.smoothstep(t, 0.06, 0.94) * Math.PI * 2, h = 0.9 - 0.4 * tuck;
    this.tilt.rotation.x = a;
    this.tilt.position.set(0, h * (1 - Math.cos(a)), -h * Math.sin(a));
    this.tilt.updateWorldMatrix(true, true);
    const base = this.tilt.parent!.getWorldPosition(_x).y;
    let low = Infinity;
    for (const [name, pad] of ROLL_CONTACTS) {
      const bone = this.inst.bones.get(name);
      if (bone) low = Math.min(low, bone.getWorldPosition(_x).y - pad);
    }
    // settle onto the ground at both ends so the roll starts and ends standing
    if (low < Infinity) this.tilt.position.y -= (low - base) * Math.min(1, Math.sin(Math.PI * t) * 2.5);
  }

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
    // front roll: curl into a ball while going over
    const tuck = p.roll > 0 ? THREE.MathUtils.smoothstep(p.roll, 0, 0.22) * (1 - THREE.MathUtils.smoothstep(p.roll, 0.72, 1)) : 0;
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
    if (p.roll > 0) {
      lean = 1.25 * tuck;
      set("thighL", 0.12, 0.15, 1, tuck); set("thighR", -0.12, 0.15, 1, tuck); set("shinL", 0, -1, -0.35, tuck); set("shinR", 0, -1, -0.35, tuck);
      arm("L", [0.25, -0.55, 0.8], [-0.2, -0.7, 0.7], tuck); arm("R", [-0.25, -0.55, 0.8], [0.2, -0.7, 0.7], tuck);
    }
    const bk = p.roll > 0 ? 1 : Math.min(1, dt * 14);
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
    this.tilt.position.z = 0;
    if (p.roll > 0) this.rollOver(p.roll, tuck);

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
export * from "./vehicles";
