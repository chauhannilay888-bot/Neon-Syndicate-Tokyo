// The stunt park west of the city: every jump, the corkscrew and the loop live here, away from traffic.
import * as THREE from "three";
import type { World } from "./world";

const H = Math.PI / 2;
export const PARK = { x0: -1340, x1: -1112, z0: -230, z1: 130 };

function canvas(size: number, draw: (c: CanvasRenderingContext2D) => void, rx = 1, ry = 1) {
  const el = document.createElement("canvas"); el.width = el.height = size; draw(el.getContext("2d")!);
  const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8;
  return t;
}
const speckle = (base: string, n: number) => (c: CanvasRenderingContext2D) => {
  c.fillStyle = base; c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? "0,0,0" : "255,255,255"},${Math.random() * 0.12})`; c.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 3, 1 + Math.random() * 3); }
};

export function buildStuntPark(w: World) {
  w.stuntRamps = []; w.loops = [];
  const group = new THREE.Group(); w.root.add(group);
  const mat = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...o });
  const asphalt = mat({ map: canvas(256, speckle("#3a3d44", 5000), 20, 30), roughness: 0.9 });
  const deck = mat({ map: canvas(256, (c) => {
    speckle("#d9761a", 2500)(c); c.strokeStyle = "rgba(0,0,0,0.35)"; c.lineWidth = 3; for (let y = 0; y <= 256; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(256, y); c.stroke(); }
    c.fillStyle = "#f4f1e8"; c.beginPath(); c.moveTo(128, 60); c.lineTo(178, 120); c.lineTo(148, 120); c.lineTo(148, 190); c.lineTo(108, 190); c.lineTo(108, 120); c.lineTo(78, 120); c.fill();
  }), roughness: 0.65 });
  const steel = mat({ color: "#4a505a", metalness: 0.7, roughness: 0.45 });
  const red = mat({ color: "#c22b2b", metalness: 0.3, roughness: 0.5 }), white = mat({ color: "#e8e8e8", roughness: 0.6 });

  const mesh = (pos: number[], uv: number[], m: THREE.Material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; group.add(o); return o;
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], m: THREE.Material, u = [0, 0, 1, 0, 1, 1, 0, 1]) =>
    mesh([...a, ...b, ...c, ...a, ...c, ...d], [u[0], u[1], u[2], u[3], u[4], u[5], u[0], u[1], u[4], u[5], u[6], u[7]], m);
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, m: THREE.Material) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; group.add(o); return o;
  };

  // ground: flush with the road so you drive straight in
  const { x0, x1, z0, z1 } = PARK;
  const floor = quad([x0, 0.02, z1], [x1 + 2, 0.02, z1], [x1 + 2, 0.02, z0], [x0, 0.02, z0], asphalt);
  floor.castShadow = false;
  // perimeter fence on three sides
  const fence = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    for (let s = 0; s * 3 < len; s++) box(ax === bx ? 0.5 : 2.9, 1, az === bz ? 0.5 : 2.9, ax + ((bx - ax) * (s * 3 + 1.5)) / len, 0.5, az + ((bz - az) * (s * 3 + 1.5)) / len, s % 2 ? red : white);
    w.addCollider(Math.min(ax, bx) - 0.4, Math.max(ax, bx) + 0.4, Math.min(az, bz) - 0.4, Math.max(az, bz) + 0.4, 0, 2, false, "rail");
  };
  fence(x0, z0, x0, z1); fence(x0, z0, x1, z0); fence(x0, z1, x1, z1);

  /** a slope running along x from (xa, ha) to (xb, hb), built from one or more straight pieces */
  const slope = (xa: number, xb: number, z: number, half: number, ha: number, hb: number, curve = 1) => {
    const n = curve === 1 ? 1 : 6, len = xb - xa;
    const at = (t: number) => (hb >= ha ? ha + (hb - ha) * t ** curve : hb + (ha - hb) * (1 - t) ** curve);
    for (let i = 0; i < n; i++) {
      const a = xa + (len * i) / n, b = xa + (len * (i + 1)) / n, h0 = at(i / n), h1 = at((i + 1) / n);
      w.surfaces.push({ x0: a, x1: b, z0: z - half, z1: z + half, axis: "x", h0, h1, hw: false });
      quad([a, h0 + 0.04, z + half], [b, h1 + 0.04, z + half], [b, h1 + 0.04, z - half], [a, h0 + 0.04, z - half], deck, [0, i / n * len / 6, 0, (i + 1) / n * len / 6, 2, (i + 1) / n * len / 6, 2, i / n * len / 6]);
      for (const s of [-1, 1]) {
        const e = z + s * half;
        quad([a, 0, e], [b, 0, e], [b, h1, e], [a, h0, e], steel);
        quad([a, h0 + 0.05, e], [b, h1 + 0.05, e], [b, h1 + 0.25, e], [a, h0 + 0.25, e], white);
        // solid sides: nobody drives through them, cars on the deck pass over
        const low = Math.min(h0, h1);
        if (low > 0.15) w.addCollider(a, b, e - 0.15, e + 0.15, 0, low + 0.4, false, "set");
      }
    }
    for (const [x, h] of [[xa, ha], [xb, hb]] as const) if (h > 0.2) {
      quad([x, 0, z - half], [x, 0, z + half], [x, h, z + half], [x, h, z - half], steel);
      // the lip you launch from is lower-walled, or the bumper snags on it before the car is at the top
      w.addCollider(x - 0.15, x + 0.15, z - half, z + half, 0, x === xa ? h - 0.2 : Math.max(0, h - 1), false, "set");
    }
  };
  let id = 0;
  const jump = (cx: number, cz: number, spin = false) => w.stuntRamps.push({ id: id++, cx, cz, axis: "x", dir: 1, spin });
  // all jumps face west (+x points back to the city), so enter from the west end and drive east
  const west = -1300;
  // 0-2: small, medium and large kickers
  slope(west + 40, west + 49, 100, 4, 0, 1.3, 1.5); jump(west + 45, 100);
  slope(west + 40, west + 55, 78, 4.5, 0, 2.8, 1.6); jump(west + 48, 78);
  slope(west + 50, west + 76, 52, 5.5, 0, 6, 1.7); jump(west + 63, 52);
  // 3: gap jump onto a landing ramp
  slope(west + 40, west + 54, 24, 4.5, 0, 3, 1.5); jump(west + 47, 24); slope(west + 68, west + 90, 24, 5.5, 2.6, 0);
  // 4: tabletop
  slope(west + 40, west + 54, -2, 5, 0, 2.6); slope(west + 54, west + 70, -2, 5, 2.6, 2.6); slope(west + 70, west + 84, -2, 5, 2.6, 0); jump(west + 47, -2);
  // 5-6: a pair of small kickers for rhythm jumping
  slope(west + 30, west + 39, -28, 4, 0, 1.6, 1.4); jump(west + 35, -28);
  slope(west + 80, west + 89, -28, 4, 0, 1.6, 1.4); jump(west + 85, -28);
  // 7: high launcher
  slope(west + 45, west + 63, -56, 4.5, 0, 5, 1.9); jump(west + 54, -56); slope(west + 90, west + 118, -56, 6, 3, 0);
  // 8: 360 corkscrew jump: the car does a full barrel roll between the two ramps
  slope(west + 45, west + 61, -90, 4, 0, 3.8, 1.5); jump(west + 53, -90, true); slope(west + 82, west + 112, -90, 6.5, 2.8, 0);

  // 9: the 360 loop. Entry and exit sit side by side so the track never crosses itself.
  const r = 6.5, lx = -1225, lz = -160, shift = 5, half = 2.2, N = 64;
  const pt = (i: number, side: number, lift = 0): number[] => {
    const th = (i / N) * Math.PI * 2, rr = r + lift; // negative lift moves inwards, positive outwards
    return [lx + rr * Math.sin(th), r - rr * Math.cos(th), lz + (shift * i) / N + side];
  };
  for (let i = 0; i < N; i++) {
    quad(pt(i, -half, 0.06), pt(i + 1, -half, 0.06), pt(i + 1, half, 0.06), pt(i, half, 0.06), deck, [0, i / 5, 0, (i + 1) / 5, 1, (i + 1) / 5, 1, i / 5]);
    for (const s of [-half, half]) quad(pt(i, s, 0.06), pt(i + 1, s, 0.06), pt(i + 1, s, -0.35), pt(i, s, -0.35), i % 4 < 2 ? red : white);
  }
  // supports outside the track, and guards so the track cannot be driven into from the wrong side
  for (const s of [-1, 1]) {
    const px = lx + s * (r + 0.6), pz = lz + shift / 2 + s * (half + shift / 2 + 0.5);
    box(0.5, r + 0.5, 0.5, px, (r + 0.5) / 2, pz, steel);
    w.addCollider(px - 0.3, px + 0.3, pz - 0.3, pz + 0.3, 0, r, false, "set");
  }
  w.addCollider(lx + r * 0.75, lx + r, lz - half, lz + half, 0.4, r, false, "set");
  w.addCollider(lx - r, lx - r * 0.75, lz + shift - half, lz + shift + half, 0.4, r, false, "set");
  for (let k = 0; k < 6; k++) box(1.6, 0.03, 0.5, lx - 10 - k * 6, 0.05, lz, white);
  w.loops.push({ id: id++, x: lx, z: lz, r, shift });

  // gate and sign facing the city
  for (const s of [-1, 1]) box(0.8, 8, 0.8, x1 - 2, 4, -45 + s * 9, steel);
  const sign = canvas(512, (c) => { c.fillStyle = "#111520"; c.fillRect(0, 0, 512, 512); c.fillStyle = "#ffb020"; c.textAlign = "center"; c.font = "bold 74px sans-serif"; c.fillText("STUNT PARK", 256, 280); });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(18, 5), new THREE.MeshBasicMaterial({ map: sign, side: THREE.DoubleSide }));
  sign.repeat.set(1, 0.28); sign.offset.set(0, 0.31); panel.position.set(x1 - 2, 8.5, -45); panel.rotation.y = H; group.add(panel);
  // floodlights
  for (const [fx, fz] of [[x0 + 3, z0 + 3], [x0 + 3, z1 - 3], [x1 - 30, z0 + 3], [x1 - 30, z1 - 3]]) { box(0.4, 14, 0.4, fx, 7, fz, steel); box(2.4, 0.9, 0.6, fx, 14, fz, new THREE.MeshBasicMaterial({ color: "#fff6d8" })); }
  w.places.push({ id: "stuntpark", type: "stunt", name: "Stunt Park", x: x1 - 8, z: -45, r: 5 } as any);
}
