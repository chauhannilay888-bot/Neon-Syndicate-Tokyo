// Vehicle assembly: materials, shared geometry cache, lights, wheels and distance detail.
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VehicleDef } from "./config";
import { makeBlobShadow } from "./pbr";
import { merge, rbox, wheelGeometry, GLOSS } from "./vehicleKit";
import { buildCarShell, buildTruck, type Parts } from "./vehicleCars";
import { buildBike, buildBoat, buildHeli } from "./vehicleOther";

/** Standard physical material whose roughness, metalness and clearcoat come from a per-vertex "surf" attribute. */
function surfaced(m: THREE.MeshPhysicalMaterial) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSurf = surf;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSurf;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vSurf.x;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vSurf.y;")
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= vSurf.z;\n#endif");
  };
  m.customProgramCacheKey = () => "vehicle-surf";
  return m;
}
export const bodyMat = surfaced(new THREE.MeshPhysicalMaterial({ vertexColors: true, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.35 }));
export const glassMatCar = new THREE.MeshPhysicalMaterial({ color: 0x0a141c, roughness: 0.03, metalness: 0.92, envMapIntensity: 2.0, clearcoat: 1, clearcoatRoughness: 0.02 });
export const wreckMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.1, color: 0x2a2a2c });
export const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.2) });
export const tailDim = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.02, 0.03) });
export const tailBright = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.15, 0.1) });
export const redLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.1, 0.1) });
export const blueLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.4, 3) });
export const glowTexCache: { tex?: THREE.Texture } = {};

export interface VehicleModel {
  group: THREE.Group; body: THREE.Mesh; wheels: THREE.Mesh[]; steer: THREE.Group[]; head: THREE.Mesh | null; tail: THREE.Mesh | null;
  siren: { red: THREE.Mesh; blue: THREE.Mesh } | null; rotor: THREE.Object3D | null; tailRotor: THREE.Object3D | null;
  seat: THREE.Vector3; seatsExtra: THREE.Vector3[]; beams: THREE.Mesh[]; bike: boolean; lean: THREE.Group; glass: THREE.Mesh | null; blob: THREE.Mesh | null;
  setFar: (far: boolean) => void;
}

interface Built {
  body: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; head: THREE.BufferGeometry | null; tail: THREE.BufferGeometry | null;
  wheelZ: number[]; wr: number; roofY: number; roofZ: number; blades?: THREE.BufferGeometry; tailBlades?: THREE.BufferGeometry;
}
// Shapes are built once per model with a marker colour; each paint colour shares them and only owns a colour buffer.
const PAINT_MARK = "#ff00ff";
const shapes = new Map<string, Built>();
const painted = new Map<string, Built>();
function shape(def: VehicleDef, lo: boolean): Built {
  const key = `${def.id}|${lo}`;
  let b = shapes.get(key);
  if (b) return b;
  const join = (l: THREE.BufferGeometry[]) => mergeVertices(merge(l), 1e-4);
  const pack = (p: Parts) => ({ body: join(p.body), glass: p.glass.length ? join(p.glass) : null, head: p.head.length ? join(p.head) : null, tail: p.tail.length ? join(p.tail) : null });
  const none = { wheelZ: [] as number[], wr: 0.33, roofY: 0, roofZ: 0 };
  if (def.kind === "car") {
    const r = def.model === "truck" ? buildTruck(def, PAINT_MARK, lo) : buildCarShell(def, PAINT_MARK, lo);
    b = { ...pack(r.parts), wheelZ: r.wheelZ, wr: r.wr, roofY: r.roofY, roofZ: r.roofZ };
  } else if (def.kind === "bike") {
    const r = buildBike(def, PAINT_MARK, lo);
    b = { ...none, ...pack(r.parts), wheelZ: r.wheelZ, wr: r.wr };
  } else if (def.kind === "heli") {
    const r = buildHeli(def, PAINT_MARK, lo);
    b = { ...none, ...pack(r.parts), blades: join(r.blades), tailBlades: join(r.tailBlades) };
  } else b = { ...none, ...pack(buildBoat(def, PAINT_MARK, lo).parts) };
  shapes.set(key, b);
  return b;
}
function repaint(g: THREE.BufferGeometry, color: THREE.Color) {
  const src = g.getAttribute("color") as THREE.BufferAttribute;
  const col = (src.array as Float32Array).slice();
  let used = false;
  for (let i = 0; i < col.length; i += 3) if (col[i] > 0.99 && col[i + 1] < 0.01 && col[i + 2] > 0.99) { col[i] = color.r; col[i + 1] = color.g; col[i + 2] = color.b; used = true; }
  if (!used) return g;
  const out = new THREE.BufferGeometry();
  out.setIndex(g.index);
  for (const name of ["position", "normal", "surf"]) out.setAttribute(name, g.getAttribute(name));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return out;
}
function geometry(def: VehicleDef, color: string, lo: boolean): Built {
  const key = `${def.id}|${color}|${lo}`;
  let b = painted.get(key);
  if (b) return b;
  const s = shape(def, lo), c = new THREE.Color(color);
  b = { ...s, body: repaint(s.body, c) };
  painted.set(key, b);
  return b;
}

let blobTex: THREE.Texture | null = null;
const sirenGeo = new Map<string, THREE.BufferGeometry>();
function lamp(w: number, h: number, d: number) {
  const key = `${w}|${h}|${d}`;
  let g = sirenGeo.get(key);
  if (!g) { g = rbox(w, h, d, h * 0.45, 0, 0, 0, "#ffffff", GLOSS); sirenGeo.set(key, g); }
  return g;
}

export function buildVehicle(def: VehicleDef, colorHex: string): VehicleModel {
  const { w, l, h } = def, m = def.model;
  const group = new THREE.Group(), lean = new THREE.Group();
  group.add(lean);
  const hi = geometry(def, colorHex, false);
  const bike = def.kind === "bike";
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, shadow = false, parent: THREE.Object3D = lean) => {
    const o = new THREE.Mesh(g, mat); o.castShadow = shadow; parent.add(o); return o;
  };
  const body = mesh(hi.body, bodyMat, true);
  const glass = hi.glass ? mesh(hi.glass, glassMatCar, true) : null;
  const head = hi.head ? mesh(hi.head, headMat) : null;
  const tail = hi.tail ? mesh(hi.tail, tailDim) : null;

  const wheels: THREE.Mesh[] = [], steer: THREE.Group[] = [];
  const style = bike ? "moto" : m === "truck" || m === "bus" || m === "van" || m === "kei" || m === "taxi" ? "steel" : m === "sport" || m === "police" ? "multi" : "five";
  const track = w * 0.88;
  const place = (x: number, z: number, front: boolean) => {
    const piv = new THREE.Group(); piv.position.set(x, hi.wr, z);
    const wm = mesh(wheelGeometry(style), bodyMat, true, piv);
    wm.scale.set(bike ? 0.12 : hi.wr * 0.62, hi.wr, hi.wr);
    lean.add(piv); wheels.push(wm);
    if (front) steer.push(piv);
  };
  hi.wheelZ.forEach((z, i) => { if (bike) place(0, z, i === 0); else for (const s of [1, -1]) place((s * track) / 2, z, i === 0); });

  let siren: VehicleModel["siren"] = null;
  const addSiren = (x: number, y: number, z: number, bw: number) => {
    const r = mesh(lamp(bw, 0.12, 0.22), redLightMat), b = mesh(lamp(bw, 0.12, 0.22), blueLightMat);
    r.position.set(x, y, z); b.position.set(-x, y, z); siren = { red: r, blue: b };
  };
  if (m === "police") addSiren(0.29, hi.roofY + 0.1, hi.roofZ, 0.5);
  if (m === "swat") addSiren(0.32, hi.roofY + 0.14, 0.45, 0.5);
  if (m === "pheli") addSiren(0.5, 0.5, 0.9, 0.3);

  let rotor: THREE.Object3D | null = null, tailRotor: THREE.Object3D | null = null;
  if (hi.blades && hi.tailBlades) {
    const rg = new THREE.Group(); rg.position.set(0, 2.9, 0.4); mesh(hi.blades, bodyMat, true, rg); lean.add(rg); rotor = rg;
    const tg = new THREE.Group(); tg.position.set(0.17, 2.1, -5.1); mesh(hi.tailBlades, bodyMat, false, tg); lean.add(tg); tailRotor = tg;
  }

  const seat = new THREE.Vector3();
  if (def.kind === "car") {
    const y = m === "bus" ? 0.75 : m === "truck" ? 0.5 : m === "van" || m === "swat" || m === "suv" ? 0.12 : Math.min(0.05, h - 1.4);
    const z = m === "bus" ? l / 2 - 1.5 : m === "truck" ? l / 2 - 1.2 : m === "van" || m === "swat" ? l * 0.25 : -0.1;
    seat.set(-w * (m === "bus" ? 0.28 : 0.22), y, z);
  } else if (bike) seat.set(0, 0, -l * 0.1);
  else if (def.kind === "heli") seat.set(-0.45, 0.5, 1.0);
  else seat.set(-0.4, 0.45, 0.2);

  let blob: THREE.Mesh | null = null;
  if (def.kind === "car" || bike) {
    if (!blobTex) blobTex = makeBlobShadow();
    blob = new THREE.Mesh(new THREE.PlaneGeometry(w * (bike ? 1.9 : 1.55), l * 1.22), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.62, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.06; blob.renderOrder = 1; group.add(blob);
  }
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

  let isFar = false;
  const setFar = (far: boolean) => {
    if (far === isFar) return;
    isFar = far;
    const g = far ? geometry(def, colorHex, true) : hi;
    body.geometry = g.body;
    if (glass && g.glass) glass.geometry = g.glass;
    if (head && g.head) head.geometry = g.head;
    if (tail && g.tail) tail.geometry = g.tail;
    for (const wm of wheels) wm.geometry = wheelGeometry(style, far);
  };
  return { group, body, wheels, steer, head, tail, siren, rotor, tailRotor, seat, seatsExtra: [], beams, bike, lean, glass, blob, setFar };
}
export const WHEEL_R: Record<string, number> = { bus: 0.5, truck: 0.5, suv: 0.39, van: 0.38, swat: 0.4, scooter: 0.26, bike: 0.32 };
