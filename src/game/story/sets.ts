// Cinematic sets and props built in code: Ren's apartment, warehouse dressing, clue props, portraits.
import * as THREE from "three";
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
function screen(g: THREE.Group, w: number, h: number, tex: THREE.Texture, x: number, y: number, z: number, ry = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m;
}

export interface Apartment extends Set3D { o: THREE.Vector3; tv(on: boolean): void; message(parts: string[]): void; setPhoto(url: string): void; buzz(on: boolean): void; door: THREE.Object3D }

/** A one-room apartment high above the city, so nothing of the open world can clip into the shots. */
export function buildApartment(scene: THREE.Scene, world: World, x: number, z: number): Apartment {
  const o = new THREE.Vector3(x, 300, z), g = new THREE.Group(); g.position.copy(o); scene.add(g);
  box(g, 7, 0.2, 6, 0, -0.1, 0, "#3a2a20"); box(g, 7, 0.2, 6, 0, 2.9, 0, "#1b1c22");
  box(g, 0.2, 2.8, 6, -3.5, 1.4, 0, "#34363f"); box(g, 0.2, 2.8, 6, 3.5, 1.4, 0, "#34363f");
  box(g, 7, 2.8, 0.2, 0, 1.4, 3, "#2c2e36");
  // window wall (back)
  box(g, 2.2, 2.8, 0.2, -2.4, 1.4, -3, "#3b3d47"); box(g, 2.2, 2.8, 0.2, 2.4, 1.4, -3, "#3b3d47");
  box(g, 2.6, 0.8, 0.2, 0, 0.4, -3, "#3b3d47"); box(g, 2.6, 0.5, 0.2, 0, 2.65, -3, "#3b3d47");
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
  // furniture
  box(g, 1.7, 0.4, 0.8, 0, 0.22, 0.55, "#262b3a"); box(g, 1.7, 0.6, 0.2, 0, 0.6, 0.98, "#262b3a");
  box(g, 1.1, 0.06, 0.6, 0, 0.42, -0.45, "#5a4030"); box(g, 0.06, 0.4, 0.5, -0.5, 0.2, -0.45, "#222"); box(g, 0.06, 0.4, 0.5, 0.5, 0.2, -0.45, "#222");
  box(g, 1.8, 0.45, 0.5, -2.7, 0.23, -1.6, "#222228"); box(g, 2.2, 0.35, 1.2, 2.3, 0.18, -2.1, "#30364a"); box(g, 0.6, 0.15, 0.9, 3.0, 0.42, -2.1, "#c8c8d0");
  const tv = canvasTex(256, 144, (c) => { c.fillStyle = "#000"; c.fillRect(0, 0, 256, 144); });
  box(g, 0.1, 0.75, 1.25, -3.05, 0.95, -1.6, "#08080a"); screen(g, 1.15, 0.65, tv.tex, -2.99, 0.95, -1.6, Math.PI / 2);
  const phone = canvasTex(192, 384, (c) => { c.fillStyle = "#05070c"; c.fillRect(0, 0, 192, 384); });
  const ph = new THREE.Group(); ph.position.set(0.22, 0.47, -0.42); g.add(ph);
  box(ph, 0.16, 0.018, 0.32, 0, 0, 0, "#101014");
  const face = screen(ph, 0.145, 0.29, phone.tex, 0, 0.011, 0); face.rotation.x = -Math.PI / 2;
  // photo of Kenji on a low shelf
  box(g, 0.7, 0.06, 0.25, -0.35, 0.95, -2.8, "#5a4030");
  const photo = canvasTex(128, 160, (c) => { c.fillStyle = "#6a6258"; c.fillRect(0, 0, 128, 160); });
  box(g, 0.36, 0.44, 0.04, 1.75, 1.2, -2.86, "#c9b27a"); screen(g, 0.3, 0.38, photo.tex, 1.75, 1.2, -2.835);
  const door = new THREE.Group(); door.position.set(3.38, 0, 1.4); g.add(door);
  box(door, 0.08, 2.15, 1.0, 0, 1.08, 0, "#6a4632"); box(door, 0.12, 0.05, 0.16, -0.02, 1.05, -0.3, "#d8c070");
  const lamp = new THREE.PointLight("#ffb46a", 7, 9, 1.8); lamp.position.set(2.2, 2.1, 1.4); g.add(lamp);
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
