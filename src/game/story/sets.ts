// Cinematic sets and props built in code: Ren's apartment, warehouse dressing, clue props, portraits.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { instantiate, isLoaded, ensureModel } from "../characters";
import type { World } from "../world";

export interface Set3D { group: THREE.Group; update(t: number): void; dispose(): void }

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d")!; draw(ctx);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return { tex: t, ctx, redraw: (d: (c: CanvasRenderingContext2D) => void) => { d(ctx); t.needsUpdate = true; } };
}
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, maxW: number, lh: number) {
  let line = "";
  for (const word of s.split(" ")) {
    if (c.measureText(line + word).width > maxW && line) { c.fillText(line, x, y); y += lh; line = ""; }
    line += word + " ";
  }
  c.fillText(line, x, y);
  return y + lh;
}
const colliderOff = (c: any) => { c.top = c.base = -999; c.minX = c.maxX = 1e9; };

function disposeGroup(g: THREE.Group) {
  g.removeFromParent();
  g.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of [m.material].flat() as THREE.MeshStandardMaterial[]) { mat.map?.dispose(); mat.dispose(); }
  });
}
function box(g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, color: string | THREE.Material) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof color === "string" ? new THREE.MeshStandardMaterial({ color, roughness: 0.85 }) : color);
  m.position.set(x, y, z); g.add(m); return m;
}
function soft(g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, r = 0.08) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2.05, h / 2.05, d / 2.05)), mat);
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); return m;
}
function tube(g: THREE.Group, r1: number, r2: number, h: number, x: number, y: number, z: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 24, 1, false), mat);
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); return m;
}

/** Procedural surface: a painted colour map, reused as its own bump so grain and weave catch the light. */
function surface(size: number, rx: number, ry: number, roughness: number, bump: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const t = canvasTex(size, size, (c) => draw(c, size)).tex;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: bump, roughness });
}
const grain = (c: CanvasRenderingContext2D, s: number, n: number, a: number) => {
  for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * a})`; c.fillRect(Math.random() * s, Math.random() * s, 1.5, 1.5); }
};
const wood = (base: string, planks: number) => (c: CanvasRenderingContext2D, s: number) => {
  const h = s / planks;
  for (let p = 0; p < planks; p++) {
    c.fillStyle = base; c.fillRect(0, p * h, s, h);
    c.fillStyle = `rgba(${p % 2 ? "0,0,0" : "255,210,160"},${0.04 + Math.random() * 0.08})`; c.fillRect(0, p * h, s, h);
    for (let l = 0; l < 26; l++) {
      c.strokeStyle = `rgba(30,14,4,${0.05 + Math.random() * 0.18})`; c.lineWidth = 0.6 + Math.random();
      const y = p * h + Math.random() * h; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(s * 0.3, y + Math.random() * 6 - 3, s * 0.6, y + Math.random() * 6 - 3, s, y); c.stroke();
    }
    if (planks > 1) { c.fillStyle = "rgba(0,0,0,0.5)"; c.fillRect(0, p * h, s, 2); c.fillRect((p * 197 + 60) % s, p * h, 2, h); }
  }
};
const weave = (base: string) => (c: CanvasRenderingContext2D, s: number) => {
  c.fillStyle = base; c.fillRect(0, 0, s, s);
  for (let i = 0; i < s; i += 3) { c.fillStyle = "rgba(255,255,255,0.05)"; c.fillRect(i, 0, 1, s); c.fillStyle = "rgba(0,0,0,0.09)"; c.fillRect(0, i, s, 1); }
  grain(c, s, 2500, 0.14);
};
const plaster = (base: string) => (c: CanvasRenderingContext2D, s: number) => { c.fillStyle = base; c.fillRect(0, 0, s, s); grain(c, s, 7000, 0.06); };

/** Floor, ceiling and walls with skirting, a framed window and curtains. */
function roomShell(g: THREE.Group) {
  const M = {
    floor: surface(512, 2, 2, 0.42, 0.6, wood("#6b4730", 8)), wall: surface(256, 3, 1.4, 0.93, 0.35, plaster("#6d6a66")),
    accent: surface(256, 3, 1.4, 0.93, 0.35, plaster("#3d4a52")), ceil: surface(256, 3, 3, 0.95, 0.2, plaster("#b9b3a8")),
    trim: new THREE.MeshStandardMaterial({ color: "#d8d2c6", roughness: 0.55 }),
    wood: surface(256, 1, 1, 0.4, 0.4, wood("#7a4d30", 1)), woodDark: surface(256, 1, 1, 0.45, 0.4, wood("#432a1c", 1)),
    sofa: surface(256, 3, 2, 0.96, 1.2, weave("#3f5266")), cushion: surface(256, 2, 2, 0.96, 1.2, weave("#b5673c")),
    linen: surface(256, 2, 2, 0.97, 0.9, weave("#d9d4c8")), throwR: surface(256, 2, 2, 0.98, 1.4, weave("#7c2f35")),
    curtain: surface(256, 2, 1, 0.97, 0.8, weave("#554b45")),
    black: new THREE.MeshStandardMaterial({ color: "#0c0c10", roughness: 0.35, metalness: 0.3 }),
    brass: new THREE.MeshStandardMaterial({ color: "#b8975a", roughness: 0.32, metalness: 0.85 }),
    ceramic: new THREE.MeshStandardMaterial({ color: "#e6e1d6", roughness: 0.18 }),
    leaf: new THREE.MeshStandardMaterial({ color: "#3f6b34", roughness: 0.65, side: THREE.DoubleSide }),
    shade: new THREE.MeshStandardMaterial({ color: "#f1d9ae", emissive: "#ffb863", emissiveIntensity: 0.55, roughness: 0.9, side: THREE.DoubleSide }),
  };
  const wall = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { box(g, w, h, d, x, y, z, m).receiveShadow = true; };
  wall(7, 0.2, 6, 0, -0.1, 0, M.floor); wall(7, 0.2, 6, 0, 2.9, 0, M.ceil);
  wall(0.2, 2.8, 6, -3.5, 1.4, 0, M.accent); wall(0.2, 2.8, 6, 3.5, 1.4, 0, M.wall); wall(7, 2.8, 0.2, 0, 1.4, 3, M.wall);
  wall(2.2, 2.8, 0.2, -2.4, 1.4, -3, M.wall); wall(2.2, 2.8, 0.2, 2.4, 1.4, -3, M.wall);
  wall(2.6, 0.8, 0.2, 0, 0.4, -3, M.wall); wall(2.6, 0.5, 0.2, 0, 2.65, -3, M.wall);
  for (const [w, d, x, z] of [[6.8, 0.03, 0, -2.885], [6.8, 0.03, 0, 2.885], [0.03, 5.8, -3.385, 0], [0.03, 5.8, 3.385, 0]] as const) {
    soft(g, w, 0.11, d, x, 0.055, z, M.trim, 0.01); soft(g, w, 0.07, d, x, 2.765, z, M.trim, 0.01);
  }
  // window frame, sill, rail and gathered curtains
  for (const [w, h, x, y] of [[2.72, 0.07, 0, 2.43], [2.72, 0.07, 0, 0.78], [0.07, 1.72, -1.33, 1.6], [0.07, 1.72, 1.33, 1.6]] as const) soft(g, w, h, 0.09, x, y, -2.9, M.trim, 0.012);
  soft(g, 2.8, 0.05, 0.18, 0, 0.76, -2.84, M.trim, 0.015);
  tube(g, 0.018, 0.018, 3.3, 0, 2.56, -2.74, M.brass).rotation.z = Math.PI / 2;
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const f = tube(g, 0.055, 0.085, 2.4, s * (1.17 + i * 0.055), 1.33, -2.76 + (i % 2) * 0.035, M.curtain); f.scale.z = 0.6; }
  return M;
}

/** Sofa, tables, media unit, sideboard, shelves, bed, plants, art and lamps. */
function furnish(g: THREE.Group, M: ReturnType<typeof roomShell>) {
  // rug with a border
  const rug = surface(256, 1, 1, 1, 1.5, (c, s) => { weave("#8a7d6a")(c, s); c.strokeStyle = "#3a2c30"; c.lineWidth = 14; c.strokeRect(12, 12, s - 24, s - 24); c.strokeStyle = "#c9b99a"; c.lineWidth = 3; c.strokeRect(30, 30, s - 60, s - 60); });
  soft(g, 2.8, 0.014, 2.1, 0, 0.007, -0.05, rug, 0.006);
  // sofa: plinth, legs, two seat cushions, reclined back cushions, rolled arms
  for (const x of [-1.0, 1.0]) for (const z of [0.55, 1.2]) tube(g, 0.035, 0.022, 0.1, x, 0.05, z, M.woodDark);
  soft(g, 2.2, 0.17, 0.84, 0, 0.19, 0.88, M.sofa, 0.05);
  for (const x of [-0.48, 0.48]) {
    soft(g, 0.94, 0.17, 0.66, x, 0.34, 0.8, M.sofa, 0.075);
    soft(g, 0.94, 0.5, 0.22, x, 0.66, 1.14, M.sofa, 0.1).rotation.x = 0.13;
  }
  soft(g, 2.2, 0.55, 0.12, 0, 0.5, 1.3, M.sofa, 0.05);
  for (const x of [-1.06, 1.06]) soft(g, 0.22, 0.38, 0.86, x, 0.42, 0.87, M.sofa, 0.1);
  for (const [x, r] of [[-0.78, 0.3], [0.8, -0.26]]) { const c = soft(g, 0.4, 0.38, 0.15, x, 0.62, 0.97, M.cushion, 0.07); c.rotation.set(0.2, r, r * 0.35); }
  soft(g, 0.24, 0.035, 0.92, 1.06, 0.628, 0.85, M.throwR, 0.015); soft(g, 0.035, 0.36, 0.6, 1.185, 0.45, 0.8, M.throwR, 0.015);
  // coffee table: top at phone height, lower shelf, tapered legs
  soft(g, 1.15, 0.045, 0.6, 0, 0.434, -0.45, M.wood, 0.018); soft(g, 0.95, 0.025, 0.45, 0, 0.17, -0.45, M.woodDark, 0.01);
  for (const x of [-0.5, 0.5]) for (const z of [-0.69, -0.21]) tube(g, 0.026, 0.017, 0.42, x, 0.21, z, M.woodDark);
  tube(g, 0.043, 0.037, 0.1, -0.33, 0.507, -0.5, M.ceramic);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.008, 8, 16), M.ceramic); handle.position.set(-0.38, 0.51, -0.5); g.add(handle);
  soft(g, 0.22, 0.016, 0.29, -0.06, 0.465, -0.58, M.linen, 0.005).rotation.y = 0.3; soft(g, 0.2, 0.014, 0.27, -0.05, 0.48, -0.57, M.throwR, 0.005).rotation.y = 0.12;
  soft(g, 0.055, 0.022, 0.18, 0.43, 0.467, -0.36, M.black, 0.008).rotation.y = -0.5;
  // media unit under the TV
  soft(g, 0.46, 0.4, 1.8, -3.15, 0.25, -1.6, M.woodDark, 0.015);
  for (const z of [-2.2, -1.6, -1.0]) { soft(g, 0.02, 0.32, 0.56, -2.915, 0.25, z, M.wood, 0.008); soft(g, 0.02, 0.018, 0.14, -2.895, 0.34, z, M.brass, 0.006); }
  // sideboard under the photo, with a vase and books
  soft(g, 1.0, 0.62, 0.4, 2.15, 0.39, -2.68, M.wood, 0.015);
  for (const x of [1.9, 2.4]) { soft(g, 0.47, 0.5, 0.02, x, 0.39, -2.475, M.woodDark, 0.008); tube(g, 0.014, 0.014, 0.03, x + (x < 2 ? 0.17 : -0.17), 0.42, -2.45, M.brass).rotation.x = Math.PI / 2; }
  tube(g, 0.05, 0.08, 0.24, 2.48, 0.82, -2.7, M.ceramic);
  ["#7c2f35", "#d9d4c8", "#2f4a5a"].forEach((col, i) => soft(g, 0.3 - i * 0.02, 0.035, 0.22, 2.05, 0.718 + i * 0.037, -2.68, new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 }), 0.006));
  // bookshelf on the front wall
  for (const x of [-2.05, -0.65]) soft(g, 0.05, 1.9, 0.32, x, 0.95, 2.73, M.woodDark, 0.01);
  const spines = ["#7c2f35", "#2f4a5a", "#c9a25a", "#4a5c3a", "#d9d4c8", "#2b2b34"].map((col) => new THREE.MeshStandardMaterial({ color: col, roughness: 0.75 }));
  for (let r = 0; r < 5; r++) {
    const y = 0.08 + r * 0.45; soft(g, 1.4, 0.035, 0.32, -1.35, y, 2.73, M.woodDark, 0.008);
    if (r < 4) for (let x = -1.98, i = r * 2; x < -0.85; i++) { const w = 0.04 + ((i * 7) % 5) * 0.008, h = 0.25 + ((i * 3) % 4) * 0.03; soft(g, w, h, 0.2, x + w / 2, y + 0.018 + h / 2, 2.72, spines[i % spines.length], 0.006); x += w + 0.006 + (i % 9 === 8 ? 0.18 : 0); }
  }
  // bed: frame, mattress, duvet, pillows, headboard
  soft(g, 2.15, 0.22, 1.3, 2.28, 0.14, -1.55, M.woodDark, 0.02); soft(g, 2.05, 0.18, 1.22, 2.28, 0.33, -1.55, M.linen, 0.07);
  soft(g, 1.45, 0.1, 1.27, 1.98, 0.44, -1.55, M.sofa, 0.045);
  for (const z of [-1.85, -1.25]) soft(g, 0.36, 0.12, 0.5, 3.0, 0.48, z, M.linen, 0.06);
  soft(g, 0.08, 0.8, 1.36, 3.35, 0.4, -1.55, M.wood, 0.03);
  // potted plant in the corner
  tube(g, 0.2, 0.15, 0.36, -3.05, 0.18, 0.15, M.ceramic);
  const leafGeo = new THREE.SphereGeometry(0.16, 12, 8);
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4, h = 0.5 + (i / 26) * 0.75, out = 0.07 + 0.17 * Math.sin((i / 26) * Math.PI);
    const leaf = new THREE.Mesh(leafGeo.clone(), M.leaf); leaf.scale.set(1, 0.09, 0.48); leaf.position.set(-3.05 + Math.cos(a) * out, h, 0.15 + Math.sin(a) * out); leaf.rotation.set(0, -a, 0.35 + (i % 3) * 0.15); leaf.castShadow = true; g.add(leaf);
  }
  leafGeo.dispose();
  // floor lamp beside the sofa
  tube(g, 0.16, 0.17, 0.03, 0.15, 0.015, 2.5, M.black); tube(g, 0.013, 0.013, 1.75, 0.15, 0.9, 2.5, M.brass);
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.26, 0.3, 24, 1, true), M.shade); shade.position.set(0.15, 1.84, 2.5); g.add(shade);
  // framed art on the front and side walls
  const art = (x: number, y: number, z: number, ry: number, w: number, h: number, hue: number) => {
    const t = canvasTex(128, 128, (c) => { const gr = c.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, `hsl(${hue},45%,70%)`); gr.addColorStop(1, `hsl(${hue + 40},40%,30%)`); c.fillStyle = gr; c.fillRect(0, 0, 128, 128); c.fillStyle = "#e8603c"; c.beginPath(); c.arc(82, 46, 20, 0, 7); c.fill(); c.fillStyle = "#1e2430"; c.beginPath(); c.moveTo(0, 128); c.lineTo(45, 60); c.lineTo(80, 100); c.lineTo(100, 78); c.lineTo(128, 110); c.lineTo(128, 128); c.fill(); });
    const f = new THREE.Group(); f.position.set(x, y, z); f.rotation.y = ry; g.add(f);
    soft(f, w + 0.08, h + 0.08, 0.035, 0, 0, 0, M.black, 0.008); screen(f, w, h, t.tex, 0, 0, 0.022);
  };
  art(0.7, 1.65, 2.875, Math.PI, 0.8, 0.6, 200); art(-3.38, 1.75, 0.9, Math.PI / 2, 0.55, 0.75, 20);
}

function screen(g: THREE.Group, w: number, h: number, tex: THREE.Texture, x: number, y: number, z: number, ry = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m;
}

export interface Apartment extends Set3D { o: THREE.Vector3; tv(on: boolean): void; message(parts: string[]): void; setPhoto(url: string): void; buzz(on: boolean): void; door: THREE.Object3D }

/** A one-room apartment high above the city, so nothing of the open world can clip into the shots. */
export function buildApartment(scene: THREE.Scene, world: World, x: number, z: number): Apartment {
  const o = new THREE.Vector3(x, 300, z), g = new THREE.Group(); g.position.copy(o); scene.add(g);
  const R = roomShell(g);
  const drops = Array.from({ length: 170 }, () => [Math.random() * 256, Math.random() * 160, 3 + Math.random() * 12, 40 + Math.random() * 90]);
  const lights = Array.from({ length: 90 }, () => [Math.random() * 256, 40 + Math.random() * 110, ["#ff4d9d", "#37d5ff", "#ffd36b", "#8a6bff"][Math.floor(Math.random() * 4)]] as const);
  const drawWin = (c: CanvasRenderingContext2D, t: number) => {
    const gr = c.createLinearGradient(0, 0, 0, 160); gr.addColorStop(0, "#0a1024"); gr.addColorStop(1, "#1a1838"); c.fillStyle = gr; c.fillRect(0, 0, 256, 160);
    for (const [lx, ly, col] of lights) { c.globalAlpha = 0.75; c.fillStyle = col; c.fillRect(lx, ly, 3, 4); }
    c.globalAlpha = 0.35; c.strokeStyle = "#bcd6ff"; c.lineWidth = 1; c.beginPath();
    for (const [dx, dy, len, sp] of drops) { const y = (dy + t * sp) % 170; c.moveTo(dx, y); c.lineTo(dx - 1, y + len); }
    c.stroke(); c.globalAlpha = 1; c.fillStyle = "#15161c"; c.fillRect(126, 0, 4, 160);
  };
  const win = canvasTex(256, 160, (c) => drawWin(c, 0));
  screen(g, 2.6, 1.6, win.tex, 0, 1.6, -2.95);
  furnish(g, R);
  const tv = canvasTex(256, 144, (c) => { c.fillStyle = "#000"; c.fillRect(0, 0, 256, 144); });
  soft(g, 0.08, 0.75, 1.25, -3.05, 0.95, -1.6, R.black, 0.02); soft(g, 0.05, 0.14, 0.1, -3.05, 0.53, -1.6, R.black, 0.01); screen(g, 1.15, 0.65, tv.tex, -2.99, 0.95, -1.6, Math.PI / 2);
  const phone = canvasTex(192, 384, (c) => { c.fillStyle = "#05070c"; c.fillRect(0, 0, 192, 384); });
  const ph = new THREE.Group(); ph.position.set(0.22, 0.47, -0.42); g.add(ph);
  soft(ph, 0.16, 0.018, 0.32, 0, 0, 0, R.black, 0.008);
  const face = screen(ph, 0.145, 0.29, phone.tex, 0, 0.011, 0); face.rotation.x = -Math.PI / 2;
  // Kenji's photo, framed, above the sideboard
  const photo = canvasTex(128, 160, (c) => { c.fillStyle = "#6a6258"; c.fillRect(0, 0, 128, 160); });
  soft(g, 0.38, 0.46, 0.04, 1.75, 1.2, -2.865, R.brass, 0.012); screen(g, 0.3, 0.38, photo.tex, 1.75, 1.2, -2.835);
  const door = new THREE.Group(); door.position.set(3.38, 0, 1.4); g.add(door);
  soft(door, 0.07, 2.15, 1.0, 0, 1.08, 0, R.wood, 0.015);
  for (const [h, y] of [[0.75, 1.55], [0.85, 0.55]]) soft(door, 0.03, h, 0.72, -0.035, y, 0, R.woodDark, 0.012);
  soft(door, 0.06, 0.035, 0.16, -0.08, 1.05, -0.33, R.brass, 0.012);
  const lamp = new THREE.PointLight("#ffb46a", 7, 9, 1.8); lamp.position.set(0.15, 1.8, 2.45); g.add(lamp);
  lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.004; lamp.shadow.radius = 4;
  const ambient = new THREE.PointLight("#ffdfc0", 2.2, 9, 1.4); ambient.position.set(-0.4, 2.55, 0.4); g.add(ambient);
  const faceFill = new THREE.PointLight("#ffd9b0", 3.5, 4, 1.8); faceFill.position.set(-0.9, 1.75, -0.8); g.add(faceFill);
  const cool = new THREE.PointLight("#5a86ff", 6, 8, 1.8); cool.position.set(0, 2.0, -2.3); g.add(cool);
  const glow = new THREE.PointLight("#9fd0ff", 0, 5, 2); glow.position.set(-2.4, 1.1, -1.4); g.add(glow);
  const pglow = new THREE.PointLight("#8fffb0", 0, 2, 2); pglow.position.set(0.22, 0.75, -0.42); g.add(pglow);
  const floor = world.addCollider(o.x - 3.5, o.x + 3.5, o.z - 3, o.z + 3, o.y - 1, o.y, true, "set");
  let buzzing = false, tvOn = false, last = 0;
  return {
    group: g, o, door,
    tv(on) {
      tvOn = on;
      tv.redraw((c) => {
        c.fillStyle = on ? "#0b2447" : "#000"; c.fillRect(0, 0, 256, 144); if (!on) return;
        c.fillStyle = "#b3121d"; c.fillRect(0, 96, 256, 48); c.fillStyle = "#fff"; c.font = "bold 20px sans-serif"; c.fillText("BREAKING", 12, 30);
        c.font = "14px sans-serif"; c.fillStyle = "#9fd8ff"; c.fillText("NHT NEWS 23:41", 140, 30);
        c.fillStyle = "#fff"; c.font = "bold 17px sans-serif"; text(c, "BODY FOUND NEAR TOKYO BAY", 12, 118, 232, 20);
      });
    },
    message(parts) {
      phone.redraw((c) => {
        c.fillStyle = "#05070c"; c.fillRect(0, 0, 192, 384);
        c.fillStyle = "#8fffb0"; c.font = "bold 16px sans-serif"; c.fillText("UNKNOWN NUMBER", 12, 30);
        c.font = "14px sans-serif"; let y = 60;
        for (const p of parts) { c.fillStyle = "#e8f0ff"; y = text(c, p, 12, y, 168, 17) + 8; }
      });
    },
    setPhoto(url) { const img = new Image(); img.onload = () => photo.redraw((c) => { c.drawImage(img, 0, 0, 128, 160); c.globalCompositeOperation = "saturation"; c.fillStyle = "#777"; c.fillRect(0, 0, 128, 160); c.globalCompositeOperation = "source-over"; }); img.src = url; },
    buzz(on) { buzzing = on; if (!on) ph.position.x = 0.22; },
    update(t) {
      if (t - last > 0.07) { last = t; win.redraw((c) => drawWin(c, t)); }
      glow.intensity = tvOn ? 2.5 + Math.sin(t * 13) * 0.5 + Math.sin(t * 5.3) * 0.6 : 0;
      pglow.intensity = buzzing ? 0.8 + Math.abs(Math.sin(t * 6)) : 0.25;
      if (buzzing) ph.position.x = 0.22 + (Math.sin(t * 9) > 0 ? Math.sin(t * 90) * 0.004 : 0);
    },
    dispose() { disposeGroup(g); colliderOff(floor); },
  };
}

/** Warehouse front: corrugated wall with an open doorway, containers and a hanging lamp. */
export function buildWarehouse(scene: THREE.Scene, world: World, x: number, y: number, z: number, label = "7"): Set3D {
  const g = new THREE.Group(); g.position.set(x, y, z); scene.add(g);
  box(g, 4, 4, 0.4, -4, 2, -4, "#4a5058"); box(g, 4, 4, 0.4, 4, 2, -4, "#4a5058"); box(g, 4, 1.2, 0.4, 0, 3.4, -4, "#4a5058");
  const sign = canvasTex(256, 64, (c) => { c.fillStyle = "#15171c"; c.fillRect(0, 0, 256, 64); c.fillStyle = "#e8c64a"; c.font = "bold 34px sans-serif"; c.textAlign = "center"; c.fillText("WAREHOUSE " + label, 128, 44); });
  screen(g, 2.4, 0.6, sign.tex, 0, 3.4, -3.78);
  const cols: any[] = [];
  for (const [cx, cz, col] of [[-7, -1.5, "#8a3a2a"], [7, -1.5, "#2a5a7a"], [7, 1.6, "#6a6a3a"]] as const) {
    box(g, 2.2, 2.4, 2.8, cx, 1.2, cz, col);
    cols.push(world.addCollider(x + cx - 1.1, x + cx + 1.1, z + cz - 1.4, z + cz + 1.4, y, y + 2.4, true, "set"));
  }
  cols.push(world.addCollider(x - 6, x - 2, z - 4.2, z - 3.8, y, y + 4, false, "set"), world.addCollider(x + 2, x + 6, z - 4.2, z - 3.8, y, y + 4, false, "set"));
  const lamp = new THREE.PointLight("#ffc27a", 25, 16, 1.7); lamp.position.set(0, 3.2, -2.2); g.add(lamp);
  return { group: g, update() { }, dispose() { disposeGroup(g); cols.forEach(colliderOff); } };
}

export type PropKind = "case" | "laptop" | "phone" | "file" | "recorder";
export function buildProp(scene: THREE.Scene, kind: PropKind, x: number, y: number, z: number): Set3D {
  const g = new THREE.Group(); g.position.set(x, y, z); scene.add(g);
  if (kind === "laptop") { box(g, 0.9, 0.7, 0.6, 0, 0.35, 0, "#3a3e46"); box(g, 0.45, 0.03, 0.32, 0, 0.72, 0, "#222"); box(g, 0.45, 0.3, 0.03, 0, 0.88, -0.17, new THREE.MeshBasicMaterial({ color: "#6fe8ff" })); }
  else if (kind === "phone") { box(g, 0.18, 0.03, 0.34, 0, 0.04, 0, "#15161c"); box(g, 0.15, 0.005, 0.28, 0, 0.058, 0, new THREE.MeshBasicMaterial({ color: "#8fffb0" })); }
  else if (kind === "file") { box(g, 0.8, 0.7, 0.6, 0, 0.35, 0, "#6a5030"); box(g, 0.42, 0.06, 0.3, 0, 0.74, 0, "#d8c890"); }
  else if (kind === "recorder") { box(g, 0.6, 0.5, 0.6, 0, 0.25, 0, "#4a3a2a"); box(g, 0.28, 0.1, 0.18, 0, 0.56, 0, "#222"); box(g, 0.04, 0.02, 0.04, 0.08, 0.62, 0, new THREE.MeshBasicMaterial({ color: "#ff3030" })); }
  else { box(g, 0.9, 0.45, 0.55, 0, 0.23, 0, "#2a3a2a"); box(g, 0.92, 0.08, 0.57, 0, 0.5, 0, "#c8a040"); }
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.025, 6, 32), new THREE.MeshBasicMaterial({ color: "#ffee55" }));
  halo.rotation.x = Math.PI / 2; halo.position.y = 0.05; g.add(halo);
  return { group: g, update(t) { halo.scale.setScalar(1 + Math.sin(t * 4) * 0.08); }, dispose() { disposeGroup(g); } };
}

// ---------- portraits: head shots rendered from the same character models used in the world ----------
const portraits = new Map<string, string>();
export function portrait(renderer: THREE.WebGLRenderer | undefined, model: string | null): string {
  if (!model || !renderer) return "";
  const have = portraits.get(model); if (have) return have;
  if (!isLoaded(model)) { void ensureModel(model); return ""; }
  const W = 128, H = 160;
  const inst = instantiate(model), sc = new THREE.Scene();
  for (const l of inst.lod[1]) l.visible = false;
  const mixer = new THREE.AnimationMixer(inst.scene);
  mixer.clipAction(inst.clips.idle.clip).play(); mixer.update(0.1);
  sc.add(inst.scene); sc.background = new THREE.Color("#1a1c2a");
  sc.add(new THREE.HemisphereLight("#ffffff", "#334", 2.2));
  const d = new THREE.DirectionalLight("#ffe2c0", 2); d.position.set(1, 2, 3); sc.add(d);
  inst.scene.updateMatrixWorld(true);
  const head = inst.bones.get("Bip01_Head"), p = new THREE.Vector3(0, 1.62, 0);
  head?.getWorldPosition(p);
  const cam = new THREE.PerspectiveCamera(24, W / H, 0.1, 10);
  cam.position.set(p.x, p.y + 0.05, p.z + 1.15); cam.lookAt(p.x, p.y + 0.02, p.z);
  const rt = new THREE.WebGLRenderTarget(W, H, { colorSpace: THREE.SRGBColorSpace });
  const old = renderer.getRenderTarget();
  renderer.setRenderTarget(rt); renderer.clear(); renderer.render(sc, cam);
  const px = new Uint8Array(W * H * 4); renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
  renderer.setRenderTarget(old); rt.dispose();
  mixer.stopAllAction(); for (const m of inst.lod[0].concat(inst.lod[1])) m.skeleton.dispose();
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d")!, img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  ctx.putImageData(img, 0, 0);
  const url = c.toDataURL("image/jpeg", 0.85); portraits.set(model, url);
  return url;
}
