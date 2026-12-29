import * as THREE from "three";
import { DISTRICTS, HALF, P, R, lineX, lineZ, type DKind, HIGHWAY_H } from "./config";
import { Mesher, hexRGB, mul, type RGB } from "./mesher";
import type { World } from "./world";
import { mulberry32, lerp } from "./util";

const C = hexRGB;
type Ctx = { x0: number; x1: number; z0: number; z1: number; ck: string };

// ---------- helpers ----------
function lattice(m: Mesher, cx: number, cz: number, bh0: number, bh1: number, y0: number, y1: number, levels: number, colA: RGB, colB: RGB, t: number) {
  for (let l = 0; l < levels; l++) {
    const fa = l / levels, fb = (l + 1) / levels;
    const ya = lerp(y0, y1, fa), yb = lerp(y0, y1, fb), ha = lerp(bh0, bh1, fa), hb = lerp(bh0, bh1, fb);
    const col = l % 2 ? colA : colB;
    const ca: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [sx, sz] = ca[k], [nx, nz] = ca[(k + 1) % 4];
      m.beam([cx + sx * ha, ya, cz + sz * ha], [cx + sx * hb, yb, cz + sz * hb], t, col);
      m.beam([cx + sx * hb, yb, cz + sz * hb], [cx + nx * hb, yb, cz + nz * hb], t * 0.6, col);
      m.beam([cx + sx * ha, ya, cz + sz * ha], [cx + nx * hb, yb, cz + nz * hb], t * 0.45, col);
      m.beam([cx + nx * ha, ya, cz + nz * ha], [cx + sx * hb, yb, cz + sz * hb], t * 0.45, col);
    }
  }
}
function pyramid(m: Mesher, x: number, z: number, hw: number, hd: number, y0: number, h: number, c: RGB) {
  const a: [number, number, number] = [x - hw, y0, z + hd], b: [number, number, number] = [x + hw, y0, z + hd], cc: [number, number, number] = [x + hw, y0, z - hd], d: [number, number, number] = [x - hw, y0, z - hd], t: [number, number, number] = [x, y0 + h, z];
  m.tri(a, b, t, [0, 0.5, 1], [0, 0, 4, 0, 2, 2], c);
  m.tri(b, cc, t, [1, 0.5, 0], [0, 0, 4, 0, 2, 2], mul(c, 0.9));
  m.tri(cc, d, t, [0, 0.5, -1], [0, 0, 4, 0, 2, 2], mul(c, 0.8));
  m.tri(d, a, t, [-1, 0.5, 0], [0, 0, 4, 0, 2, 2], mul(c, 0.85));
}
function torii(w: World, m: Mesher, x: number, z: number, alongX: boolean, s: number, col: RGB = C("#c8281e")) {
  const bx = (a: number, b: number, y0: number, y1: number, c0: number, c1: number, cc: RGB) => {
    if (alongX) m.box(x + a, x + b, y0, y1, z + c0, z + c1, cc, { scale: 2 });
    else m.box(x + c0, x + c1, y0, y1, z + a, z + b, cc, { scale: 2 });
  };
  const k = s;
  bx(-2.6 * k, -2.0 * k, 0, 6.2 * k, -0.35 * k, 0.35 * k, col);
  bx(2.0 * k, 2.6 * k, 0, 6.2 * k, -0.35 * k, 0.35 * k, col);
  bx(-4.0 * k, 4.0 * k, 6.2 * k, 6.9 * k, -0.45 * k, 0.45 * k, C("#1a1a1a"));
  bx(-3.2 * k, 3.2 * k, 5.1 * k, 5.6 * k, -0.25 * k, 0.25 * k, col);
  bx(-0.3 * k, 0.3 * k, 5.6 * k, 6.2 * k, -0.2 * k, 0.2 * k, C("#1a1a1a"));
  if (alongX) { w.addCollider(x - 2.7 * k, x - 1.9 * k, z - 0.4 * k, z + 0.4 * k, 0, 7, false, "torii"); w.addCollider(x + 1.9 * k, x + 2.7 * k, z - 0.4 * k, z + 0.4 * k, 0, 7, false, "torii"); }
  else { w.addCollider(x - 0.4 * k, x + 0.4 * k, z - 2.7 * k, z - 1.9 * k, 0, 7, false, "torii"); w.addCollider(x - 0.4 * k, x + 0.4 * k, z + 1.9 * k, z + 2.7 * k, 0, 7, false, "torii"); }
}
function building(w: World, ck: string, x0: number, x1: number, z0: number, z1: number, h: number, style: number, tint: RGB = [1, 1, 1], roofCol = "#6e7278") {
  const off: [number, number] = [Math.floor(w.rnd() * 8) / 8, Math.floor(w.rnd() * 8) / 8];
  w.M(`${ck}:f${style}`).bevelBox(x0, x1, 0, h, z0, z1, tint, { mode: "facade", top: false, ao: true, uvOff: off, c: 0.7 });
  const roof = w.M(`${ck}:roof`), rc = C(roofCol), pc = mul(rc, 1.2);
  roof.box(x0, x1, h, h + 0.6, z0, z1, rc, { scale: 6 });
  roof.box(x0, x1, h + 0.6, h + 1.4, z0, z0 + 0.3, pc, { scale: 3 }); roof.box(x0, x1, h + 0.6, h + 1.4, z1 - 0.3, z1, pc, { scale: 3 });
  roof.box(x0, x0 + 0.3, h + 0.6, h + 1.4, z0 + 0.3, z1 - 0.3, pc, { scale: 3 }); roof.box(x1 - 0.3, x1, h + 0.6, h + 1.4, z0 + 0.3, z1 - 0.3, pc, { scale: 3 });
  w.M(`${ck}:skirt`).skirt(x0, x1, z0, z1, 0.165, 2.0, 1);
  w.addCollider(x0, x1, z0, z1, 0, h + 0.6, true, "bld");
}
function park(w: World, i: number, j: number, kind: DKind, ctx: Ctx, keep: number[][] = []) {
  const rnd = w.rnd;
  const { x0, x1, z0, z1 } = ctx;
  const sidewalk = w.M("slab_sidewalk");
  // cross paths
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  sidewalk.box(cx - 2, cx + 2, 0.15, 0.2, z0, z1, [1.05, 1.05, 1.05], { scale: 8, sides: false });
  sidewalk.box(x0, x1, 0.15, 0.2, cz - 2, cz + 2, [1.05, 1.05, 1.05], { scale: 8, sides: false });
  const n = 55;
  const sakura = kind === "ueno" || kind === "yoyogi";
  for (let k = 0; k < n; k++) {
    const x = x0 + 4 + rnd() * (x1 - x0 - 8), z = z0 + 4 + rnd() * (z1 - z0 - 8);
    if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
    if (keep.some((r) => x > r[0] && x < r[1] && z > r[2] && z < r[3])) continue;
    w.addTree(x, z, 0.9 + rnd() * 0.9, sakura && rnd() < 0.45 ? 1 : 0);
  }
  // benches
  const pm = w.M("props");
  for (let k = 0; k < 6; k++) {
    const px = cx + (rnd() < 0.5 ? -3.5 : 3.5), pz = z0 + 8 + k * ((z1 - z0 - 16) / 5);
    pm.box(px - 0.4, px + 0.4, 0.15, 0.55, pz - 0.9, pz + 0.9, C("#6a4a2a"), { scale: 2 });
    w.addCollider(px - 0.4, px + 0.4, pz - 0.9, pz + 0.9, 0, 0.6, false, "bench");
  }
  void i; void j;
}

// ---------- special cells ----------
export function buildSpecialCell(w: World, i: number, j: number, kind: DKind, ctx: Ctx): "full" | false {
  const { x0, x1, z0, z1, ck } = ctx;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const rnd = w.rnd;
  const pm = w.M("props");
  const def = DISTRICTS[kind];
  if (def.park) {
    if (kind === "palace") {
      if (i === 9 && j === 6) {
        // Palace compound: moat, walls, keep
        const moat = w.M("moat");
        const ring = (a: number, b: number) => { // ring between half-widths a..b around centre
          moat.box(cx - b, cx + b, 0.12, 0.2, cz - b, cz - a, [1, 1, 1], { scale: 8, sides: false });
          moat.box(cx - b, cx + b, 0.12, 0.2, cz + a, cz + b, [1, 1, 1], { scale: 8, sides: false });
          moat.box(cx - b, cx - a, 0.12, 0.2, cz - a, cz + a, [1, 1, 1], { scale: 8, sides: false });
          moat.box(cx + a, cx + b, 0.12, 0.2, cz - a, cz + a, [1, 1, 1], { scale: 8, sides: false });
        };
        ring(30, 40);
        const stone = C("#9a9a90");
        // inner wall with a south gate gap
        pm.box(cx - 30, cx + 30, 0.15, 5, cz - 30, cz - 27, stone, { scale: 3 });
        pm.box(cx - 30, cx - 27, 0.15, 5, cz - 27, cz + 30, stone, { scale: 3 });
        pm.box(cx + 27, cx + 30, 0.15, 5, cz - 27, cz + 30, stone, { scale: 3 });
        pm.box(cx - 30, cx - 5, 0.15, 5, cz + 27, cz + 30, stone, { scale: 3 });
        pm.box(cx + 5, cx + 30, 0.15, 5, cz + 27, cz + 30, stone, { scale: 3 });
        w.addCollider(cx - 30, cx + 30, cz - 30, cz - 27, 0, 5, false, "wall");
        w.addCollider(cx - 30, cx - 27, cz - 27, cz + 30, 0, 5, false, "wall");
        w.addCollider(cx + 27, cx + 30, cz - 27, cz + 30, 0, 5, false, "wall");
        w.addCollider(cx - 30, cx - 5, cz + 27, cz + 30, 0, 5, false, "wall");
        w.addCollider(cx + 5, cx + 30, cz + 27, cz + 30, 0, 5, false, "wall");
        // moat edge rails
        const rail = (a: number, b: number, c: number, d: number) => w.addCollider(a, b, c, d, 0, 0.9, false, "rail");
        rail(cx - 40, cx + 40, cz - 40.5, cz - 40); rail(cx - 40, cx - 5 - 0, cz + 40, cz + 40.5); rail(cx + 5, cx + 40, cz + 40, cz + 40.5);
        rail(cx - 40.5, cx - 40, cz - 40, cz + 40); rail(cx + 40, cx + 40.5, cz - 40, cz + 40);
        rail(cx - 30, cx + 30, cz + 29.9, cz + 30.0); // filler no-op
        // moat protection inner side
        rail(cx - 40, cx - 5, cz + 30, cz + 30.3); rail(cx + 5, cx + 40, cz + 30, cz + 30.3);
        // stone bridge across the moat (south) – just a paved strip
        w.M("slab_sidewalk").box(cx - 5, cx + 5, 0.15, 0.3, cz + 27, cz + 40.5, [0.9, 0.9, 0.95], { scale: 6, sides: true });
        // keep
        const y = 0.15;
        for (let t = 0; t < 5; t++) {
          const hw = 14 - t * 2.1, y0 = y + (t === 0 ? 0 : 5 + (t - 1) * 5.2) + (t > 0 ? 3 : 0);
          const hh = t === 0 ? 8 : 4.6;
          const base = t === 0 ? 0 : y0;
          if (t === 0) pm.box(cx - hw - 3, cx + hw + 3, y, y + 5, cz - hw - 3, cz + hw + 3, stone, { scale: 3 });
          pm.box(cx - hw + 1, cx + hw - 1, (t === 0 ? y + 5 : base), (t === 0 ? y + 5 + hh : base + hh), cz - hw + 1, cz + hw - 1, C("#ece8dc"), { scale: 3 });
          const ry = (t === 0 ? y + 5 + hh : base + hh);
          pyramid(pm, cx, cz, hw + 2.2, hw + 2.2, ry, 3.2, C("#2f3a3a"));
        }
        w.addCollider(cx - 17, cx + 17, cz - 17, cz + 17, 0, 40, true, "keep");
        const dcx = cx;
        void dcx;
      }
      park(w, i, j, kind, ctx, [[cx - 45, cx + 45, cz - 45, cz + 45]].filter(() => i === 9 && j === 6));
      return "full";
    }
    if (kind === "yoyogi" && i === 0 && j === 8) {
      torii(w, pm, x1 - 14, cz, false, 1.5);
      pm.box(x0 + 8, x0 + 28, 0.15, 6, cz - 9, cz + 9, C("#e8e0d0"), { scale: 3 });
      pm.gable(x0 + 6, x0 + 30, cz - 11, cz + 11, 6, 5, false, C("#3a4a40"), 1);
      w.addCollider(x0 + 6, x0 + 30, cz - 11, cz + 11, 0, 11, true, "shrine");
    }
    if (kind === "ueno") {
      const wm = w.M("moat");
      wm.box(cx - 25, cx + 25, 0.12, 0.2, cz - 15, cz + 15, [1, 1, 1], { scale: 8, sides: false });
      w.addCollider(cx - 25, cx + 25, cz - 15, cz + 15, 0, 0.8, false, "pond");
    }
    if (kind === "shiba" && j === 12) {
      // Tokyo Tower
      const m = w.M("metal");
      const red = C("#e8502a"), white = C("#f2f2ee");
      lattice(m, cx, cz, 17, 5, 0, 120, 14, red, white, 1.1);
      m.box(cx - 8, cx + 8, 112, 118, cz - 8, cz + 8, C("#e8502a"));
      lattice(m, cx, cz, 5, 1.4, 120, 220, 14, white, red, 0.7);
      m.box(cx - 5, cx + 5, 220, 224, cz - 5, cz + 5, red);
      m.cyl(cx, cz, 0.9, 0.12, 224, 333, C("#e8502a"), 6);
      for (let q = 0; q < 6; q++) m.cyl(cx, cz, 1.0 - q * 0.1, 1.0 - q * 0.1 - 0.05, 230 + q * 18, 238 + q * 18, white, 6);
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) w.addCollider(cx + sx * 17 - 1.5, cx + sx * 17 + 1.5, cz + sz * 17 - 1.5, cz + sz * 17 + 1.5, 0, 40, false, "legs");
      w.M("emi").box(cx - 3, cx + 3, 118, 119, cz - 3, cz + 3, [3, 2.4, 1.2]);
      for (let q = 0; q < 14; q++) { const yy = 6 + q * 8.5, hw = lerp(17, 5, yy / 120); w.M("emi").box(cx - hw, cx + hw, yy, yy + 0.35, cz - hw, cz + hw, [2.4, 1.1, 0.4], { sides: true, top: false }); }
      w.towerPositions.tokyoTower = [cx, cz];
      building(w, ck, cx - 12, cx + 12, cz - 12, cz + 12, 14, 4, [1, 1, 1], "#8a8f96");
    }
    park(w, i, j, kind, ctx, kind === "shiba" && j === 12 ? [[cx - 20, cx + 20, cz - 20, cz + 20]] : kind === "yoyogi" && i === 0 && j === 8 ? [[x0 + 4, x1 - 8, cz - 14, cz + 14]] : []);
    return "full";
  }

  // Shinjuku: Metropolitan twin towers
  if (kind === "shinjuku" && i === 3 && j === 4) {
    const col: RGB = [0.85, 0.88, 0.95];
    for (const tx of [x0 + 8, x0 + 52]) {
      const a0 = tx, a1 = tx + 30, b0 = z0 + 12, b1 = z0 + 42;
      w.M(`${ck}:f5`).bevelBox(a0, a1, 0, 170, b0, b1, col, { mode: "facade", top: false, ao: true, c: 0.8 });
      w.M(`${ck}:f5`).bevelBox(a0, a0 + 13, 170, 235, b0, b1, mul(col, 0.9), { mode: "facade", top: false, ao: true, c: 0.8 });
      w.M(`${ck}:f5`).bevelBox(a1 - 13, a1, 170, 235, b0, b1, mul(col, 0.9), { mode: "facade", top: false, ao: true, c: 0.8 });
      w.M(`${ck}:roof`).box(a0, a0 + 13, 235, 236, b0, b1, C("#5a5f66"), { scale: 6 });
      w.M(`${ck}:roof`).box(a1 - 13, a1, 235, 236, b0, b1, C("#5a5f66"), { scale: 6 });
      w.M(`${ck}:roof`).box(a0, a1, 170, 170.8, b0, b1, C("#5a5f66"), { scale: 6, sides: false });
      w.addCollider(a0, a1, b0, b1, 0, 236, true, "bld");
      w.M(`${ck}:skirt`).skirt(a0, a1, b0, b1, 0.165, 2.4, 1);
      w.beacons.push([a0 + 6, 240, (b0 + b1) / 2], [a1 - 6, 240, (b0 + b1) / 2]);
      pm.cyl(a0 + 6, (b0 + b1) / 2, 0.3, 0.1, 236, 246, C("#ccc"), 5);
      pm.cyl(a1 - 6, (b0 + b1) / 2, 0.3, 0.1, 236, 246, C("#ccc"), 5);
    }
    building(w, ck, x0 + 8, x1 - 8, z0 + 52, z0 + 84, 22, 4, [1, 1, 1], "#8a8f96");
    return "full";
  }

  // Shibuya station plaza + scramble landmarks
  if (kind === "shibuya" && i === 4 && j === 10) {
    const A = { a0: x0 + 8, a1: x0 + 32, b0: z0 + 8, b1: z0 + 32 };
    building(w, ck, A.a0, A.a1, A.b0, A.b1, 48, 0, [1, 1, 1]);
    w.addLed(A.a0 - 0.4, (A.b0 + A.b1) / 2, -1, 0, 12, 22, 12.4);
    w.addLed((A.a0 + A.a1) / 2, A.b0 - 0.4, 0, -1, 14, 22, 12.4);
    w.addLed((A.a0 + A.a1) / 2, A.b0 - 0.4, 0, -1, 30, 22, 12.4);
    w.addLed(A.a0 - 0.4, (A.b0 + A.b1) / 2, -1, 0, 30, 22, 12.4);
    // cylindrical fashion tower
    const rx = x1 - 24, rz = z0 + 26;
    w.M(`${ck}:f4`).cyl(rx, rz, 15, 15, 0, 40, [1, 1, 1], 20, false, 28);
    w.M(`${ck}:roof`).cyl(rx, rz, 15.4, 15.4, 40, 41, C("#888"), 20, true, 6);
    w.addCollider(rx - 15, rx + 15, rz - 15, rz + 15, 0, 41, true, "bld");
    const sg = w.M(`${ck}:sign`);
    w.addVertSign(sg, rx - 15.2, rz, -1, 0, 6, 8); w.addHorizSign(sg, rx, rz - 15.2, 0, -1, 7, 8);
    // station building with clock
    building(w, ck, x0 + 6, x1 - 6, z1 - 28, z1 - 6, 26, 4, [1, 1, 1], "#7a8088");
    w.M("emi").box(cx - 3, cx + 3, 21, 25, z1 - 28.4, z1 - 28, [2.2, 2.2, 1.8], { sides: false });
    // Hachiko-style dog statue on the plaza corner
    const hx = x0 + 3.6, hz = z0 + 3.6, br = C("#8a6a3a");
    pm.box(hx - 1, hx + 1, 0.15, 1.2, hz - 0.8, hz + 0.8, C("#7a7a7a"), { scale: 2 });
    pm.box(hx - 0.35, hx + 0.35, 1.2, 1.75, hz - 0.5, hz + 0.5, br, { scale: 2 });
    pm.box(hx - 0.25, hx + 0.25, 1.75, 2.15, hz + 0.25, hz + 0.75, br, { scale: 2 });
    pm.box(hx - 0.25, hx + 0.25, 2.1, 2.3, hz + 0.3, hz + 0.45, br, { scale: 2 });
    w.addCollider(hx - 1, hx + 1, hz - 0.8, hz + 0.8, 0, 2.3, false, "statue");
    w.places.push({ id: "hachiko", type: "landmark", name: "Faithful Hound Statue", x: hx, z: hz, r: 3 });
    return "full";
  }

  // Tokyo-station style red brick terminal
  if (kind === "marunouchi" && i === 11 && j === 5) {
    const brick: RGB = [1.15, 0.7, 0.6];
    building(w, ck, x0 + 4, x1 - 4, cz - 11, cz + 11, 20, 2, brick, "#4a5a50");
    for (const dx of [x0 + 4, x1 - 4]) {
      w.M(`${ck}:f2`).cyl(dx, cz, 9, 9, 0, 22, brick, 14, false, 28);
      w.M(`${ck}:roof`).cyl(dx, cz, 9.4, 0, 22, 30, C("#3a5a4a"), 14, true, 6);
      w.addCollider(dx - 9, dx + 9, cz - 9, cz + 9, 0, 30, true, "bld");
    }
    building(w, ck, x0 + 4, x1 - 4, z0 + 4, z0 + 18, 10, 4, [1, 1, 1], "#777");
    return "full";
  }

  // Asakusa temple compound
  if (kind === "asakusa" && i === 13 && j === 2) {
    const red = C("#c8281e"), dark = C("#2a2e30"), wood = C("#7a4a2a");
    // Kaminarimon gate with big lantern
    const gz = z0 + 7;
    for (const gx of [cx - 8, cx + 8, cx - 4.6, cx + 4.6]) pm.box(gx - 0.6, gx + 0.6, 0.15, 7, gz - 0.6, gz + 0.6, red, { scale: 2 });
    pm.box(cx - 10, cx + 10, 6.5, 8, gz - 2.5, gz + 2.5, red, { scale: 2 });
    pm.gable(cx - 11, cx + 11, gz - 4, gz + 4, 8, 4, true, dark, 0.5);
    pm.cyl(cx, gz, 1.5, 1.5, 2.2, 6, C("#e03a2a"), 12);
    pm.cyl(cx, gz, 1.6, 1.6, 2.0, 2.2, C("#111"), 12); pm.cyl(cx, gz, 1.6, 1.6, 6, 6.2, C("#111"), 12);
    for (const gx of [cx - 8, cx + 8]) w.addCollider(gx - 0.7, gx + 0.7, gz - 0.7, gz + 0.7, 0, 8, false, "gate");
    // Nakamise stalls
    for (let sz = z0 + 16; sz < z0 + 52; sz += 5) {
      for (const side of [-1, 1]) {
        const sx = cx + side * 8;
        pm.box(sx - 1.6, sx + 1.6, 0.15, 2.6, sz - 2, sz + 2, C(side > 0 ? "#d8c8a8" : "#cdb98a"), { scale: 2 });
        const stripe = (Math.floor(sz) % 2) ? C("#c8281e") : C("#f2f2f2");
        pm.box(sx - 2.2 + (side > 0 ? -0.6 : 0.6), sx + 2.2 + (side > 0 ? -0.6 : 0.6), 2.6, 2.95, sz - 2.2, sz + 2.2, stripe, { scale: 2 });
        w.addCollider(sx - 1.8, sx + 1.8, sz - 2, sz + 2, 0, 3, false, "stall");
        w.M("emi").box(sx - 0.5, sx + 0.5, 2.2, 2.5, sz - 0.5, sz + 0.5, [2.5, 1.9, 1.0], { sides: false });
      }
    }
    // Hozomon gate + main hall + pagoda
    const hz = z0 + 58;
    for (const gx of [cx - 9, cx + 9]) pm.box(gx - 1, gx + 1, 0.15, 6, hz - 1, hz + 1, red, { scale: 2 });
    pm.box(cx - 11, cx + 11, 5.5, 8, hz - 3, hz + 3, red, { scale: 2 });
    pm.gable(cx - 12, cx + 12, hz - 4.5, hz + 4.5, 8, 4.5, true, dark, 0.5);
    for (const gx of [cx - 9, cx + 9]) w.addCollider(gx - 1.2, gx + 1.2, hz - 1.2, hz + 1.2, 0, 8, false, "gate");
    pm.box(cx - 13, cx + 13, 0.15, 8, z1 - 24, z1 - 6, red, { scale: 3 });
    pm.gable(cx - 15, cx + 15, z1 - 26, z1 - 4, 8, 7, true, dark, 1.2);
    w.addCollider(cx - 15, cx + 15, z1 - 26, z1 - 4, 0, 15, true, "bld");
    const px = x1 - 13, pz = hz + 5;
    for (let t = 0; t < 5; t++) {
      const hw = 5.5 - t * 0.7, y0 = 0.15 + t * 5.2;
      pm.box(px - hw + 0.6, px + hw - 0.6, y0, y0 + 3.4, pz - hw + 0.6, pz + hw - 0.6, t % 2 ? C("#b8281e") : red, { scale: 2 });
      pyramid(pm, px, pz, hw + 1.6, hw + 1.6, y0 + 3.4, 1.8, dark);
    }
    pm.cyl(px, pz, 0.25, 0.05, 0.15 + 5 * 5.2, 0.15 + 5 * 5.2 + 7, C("#d8b040"), 6);
    w.addCollider(px - 6, px + 6, pz - 6, pz + 6, 0, 28, true, "pagoda");
    w.places.push({ id: "temple", type: "landmark", name: "Senjo-ji Temple", x: cx, z: cz, r: 5 });
    return "full";
  }

  // Sky Spire (Skytree-like)
  if (kind === "sumida" && i === 17 && j === 2) {
    const m = w.M("metal");
    const steel = C("#d9dee6"), blue = C("#7aa8d8");
    // tapering tripod-ish lattice, circular at top
    lattice(m, cx, cz, 22, 7.5, 0, 340, 22, steel, mul(steel, 0.8), 1.4);
    m.cyl(cx, cz, 9, 9, 340, 352, steel, 14);
    m.cyl(cx, cz, 13, 13, 352, 358, C("#aab8c8"), 14);
    m.cyl(cx, cz, 10, 6, 358, 368, steel, 14);
    m.cyl(cx, cz, 6, 6, 440, 450, steel, 14);
    m.cyl(cx, cz, 8, 8, 450, 456, C("#aab8c8"), 14);
    m.cyl(cx, cz, 3, 0.25, 456, 634, steel, 8);
    const em = w.M("emi");
    em.cyl(cx, cz, 13.2, 13.2, 354, 356, [0.4, 1.2, 2.8], 14, false);
    em.cyl(cx, cz, 8.2, 8.2, 452, 454, [0.4, 1.2, 2.8], 14, false);
    for (let q = 0; q < 22; q++) { const yy = q * 15.4 + 6, hw = lerp(22, 7.5, yy / 340); em.box(cx - hw, cx + hw, yy, yy + 0.4, cz - hw, cz + hw, [0.5, 1.4, 3.0], { sides: true, top: false }); }
    w.beacons.push([cx, 636, cz]);
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) w.addCollider(cx + sx * 22 - 1.5, cx + sx * 22 + 1.5, cz + sz * 22 - 1.5, cz + sz * 22 + 1.5, 0, 60, false, "legs");
    building(w, ck, x0 + 4, x0 + 24, z0 + 4, z1 - 4, 18, 0, [1, 1, 1]);
    building(w, ck, x1 - 24, x1 - 4, z0 + 4, z1 - 4, 18, 4, [1, 1, 1]);
    w.towerPositions.skytree = [cx, cz];
    w.places.push({ id: "skytree", type: "landmark", name: "Sky Spire", x: cx, z: cz, r: 5 });
    return "full";
  }

  // Dome stadium
  if (kind === "dome") {
    const white: RGB = [0.95, 0.95, 0.98];
    for (let r = 0; r < 8; r++) {
      const a = Math.cos((r / 8) * Math.PI / 2), b = Math.cos(((r + 1) / 8) * Math.PI / 2);
      pm.cyl(cx, cz, 38 * a, 38 * b, 6 + 14 * Math.sin((r / 8) * Math.PI / 2), 6 + 14 * Math.sin(((r + 1) / 8) * Math.PI / 2), white, 20, r === 7);
    }
    pm.cyl(cx, cz, 38, 38, 0.15, 6, C("#b8b8b8"), 20, false);
    w.addCollider(cx - 34, cx + 34, cz - 34, cz + 34, 0, 20, true, "dome");
    w.M("emi").cyl(cx, cz, 38.2, 38.2, 5, 5.8, [1.8, 1.8, 2.4], 20, false);
    building(w, ck, x0 + 3, x0 + 16, z0 + 3, z0 + 16, 12, 4);
    return "full";
  }

  // Tsukiji market halls
  if (kind === "tsukiji" || kind === "port") {
    const inner = 6;
    if (kind === "port") {
      const cols = ["#c0392b", "#2980b9", "#27ae60", "#e67e22", "#8e44ad", "#f1c40f", "#7f8c8d", "#16a085"];
      const crane = (j % 2 === 0) && (i === 17 || i === 18 || i === 19);
      // container blocks separated by aisles
      for (let bx = 0; bx < 2; bx++) for (let bz = 0; bz < 2; bz++) {
        const ax0 = x0 + 5 + bx * 44, az0 = z0 + 5 + bz * 44, aw = 34, ad = 34;
        if (rnd() < 0.12) continue;
        for (let cxk = 0; cxk < 3; cxk++) for (let czk = 0; czk < 4; czk++) {
          const px = ax0 + cxk * 11.5, pz = az0 + czk * 8.6, stack = 1 + Math.floor(rnd() * 4);
          for (let s = 0; s < stack; s++) pm.box(px, px + 11.4, 0.15 + s * 2.6, 0.15 + (s + 1) * 2.6, pz, pz + 2.5, C(cols[Math.floor(rnd() * cols.length)]), { scale: 2 });
          w.addCollider(px, px + 11.4, pz, pz + 2.5, 0, 0.15 + stack * 2.6, true, "cont");
        }
        void aw; void ad;
      }
      if (crane) {
        const m = w.M("metal");
        for (const sx of [x0 + 20, x1 - 20]) { m.box(sx - 1, sx + 1, 0, 40, cz - 1, cz + 1, C("#d83a2a")); w.addCollider(sx - 1.4, sx + 1.4, cz - 1.4, cz + 1.4, 0, 40, false, "crane"); }
        m.box(x0 + 18, x1 - 18, 38, 41, cz - 2, cz + 2, C("#d83a2a"));
        m.box(x0 + 18, x1 + 20, 41, 43, cz - 1, cz + 1, C("#f0f0f0"));
      }
      return "full";
    }
    // tsukiji: long low market sheds
    for (let r = 0; r < 3; r++) {
      const zz = z0 + 6 + r * 28;
      building(w, ck, x0 + 6, x1 - 6, zz, zz + 20, 8 + (r % 2) * 2, 4, [0.9, 0.95, 1.05], "#3a6a9a");
      const sg = w.M(`${ck}:sign`);
      w.addHorizSign(sg, x0 + 20, zz + 20, 0, 1, 4, 6);
    }
    void inner;
    return "full";
  }

  // Odaiba landmarks
  if (kind === "odaiba") {
    if (i === 7 && j === 18) {
      // spherical observation hall on four legs
      const m = w.M("metal");
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        m.box(cx + sx * 12 - 1.4, cx + sx * 12 + 1.4, 0.15, 24, cz + sz * 12 - 1.4, cz + sz * 12 + 1.4, C("#c8ccd2"));
        w.addCollider(cx + sx * 12 - 1.6, cx + sx * 12 + 1.6, cz + sz * 12 - 1.6, cz + sz * 12 + 1.6, 0, 24, false, "leg");
      }
      const R0 = 13;
      for (let r = 0; r < 10; r++) {
        const a0 = -Math.PI / 2 + (r / 10) * Math.PI, a1 = -Math.PI / 2 + ((r + 1) / 10) * Math.PI;
        m.cyl(cx, cz, Math.cos(a0) * R0, Math.cos(a1) * R0, 36 + Math.sin(a0) * R0, 36 + Math.sin(a1) * R0, C("#aab4c0"), 16, r === 9);
      }
      w.M("emi").cyl(cx, cz, R0 + 0.2, R0 + 0.2, 35, 36, [1.6, 2.2, 3], 16, false);
      building(w, ck, x0 + 4, x1 - 4, z1 - 26, z1 - 6, 16, 0);
      return "full";
    }
    if (i === 9 && j === 19) {
      // Ferris wheel (animated)
      const g = new THREE.Group();
      g.position.set(cx, 60, cz);
      const wheelR = 52;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(wheelR, 0.7, 6, 64), new THREE.MeshStandardMaterial({ color: 0xe8eaf0, metalness: 0.3, roughness: 0.5 }));
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(wheelR * 0.62, 0.35, 6, 48), ring.material);
      const spokes = new Mesher();
      const cabCols = ["#ff4d6d", "#ffd166", "#06d6a0", "#4cc9f0", "#b5179e", "#f8961e"];
      const cabs = new Mesher();
      for (let s = 0; s < 24; s++) {
        const a = (s / 24) * Math.PI * 2;
        spokes.beam([0, 0, 0], [Math.cos(a) * wheelR, Math.sin(a) * wheelR, 0], 0.3, [0.9, 0.92, 0.96]);
      }
      const em = new Mesher();
      for (let s = 0; s < 36; s++) {
        const a = (s / 36) * Math.PI * 2;
        cabs.box(Math.cos(a) * wheelR - 1.3, Math.cos(a) * wheelR + 1.3, Math.sin(a) * wheelR - 3.2, Math.sin(a) * wheelR - 0.4, -1.3, 1.3, C(cabCols[s % cabCols.length]), { scale: 2 });
        em.box(Math.cos(a) * wheelR - 0.3, Math.cos(a) * wheelR + 0.3, Math.sin(a) * wheelR - 0.2, Math.sin(a) * wheelR + 0.4, -0.3, 0.3, [3, 2.4, 1.2], { sides: true, top: false });
      }
      const sm = new THREE.Mesh(spokes.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
      const cm = new THREE.Mesh(cabs.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
      const emm = new THREE.Mesh(em.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
      g.add(ring, ring2, sm, cm, emm);
      w.root.add(g);
      w.ferris = g;
      // frame legs
      const m = w.M("metal");
      m.beam([cx - 4, 0.15, cz - 9], [cx - 0, 60, cz], 1.6, C("#d8dce2")); m.beam([cx + 4, 0.15, cz - 9], [cx, 60, cz], 1.6, C("#d8dce2"));
      m.beam([cx - 4, 0.15, cz + 9], [cx - 0, 60, cz], 1.6, C("#d8dce2")); m.beam([cx + 4, 0.15, cz + 9], [cx, 60, cz], 1.6, C("#d8dce2"));
      w.addCollider(cx - 6, cx + 6, cz - 10, cz + 10, 0, 8, false, "wheel-base");
      w.places.push({ id: "ferris", type: "landmark", name: "Bayside Wheel", x: cx, z: cz, r: 5 });
      return "full";
    }
    return false;
  }
  return false;
}

// ---------- global landmarks ----------
export class Trains {
  group = new THREE.Group();
  trains: { mesh: THREE.Mesh; x: number; dir: number; z: number; speed: number }[] = [];
  update(dt: number) {
    for (const t of this.trains) {
      t.x += t.dir * t.speed * dt;
      if (t.x > 1500) t.x = -1500;
      if (t.x < -1500) t.x = 1500;
      t.mesh.position.x = t.x;
    }
  }
}

export function buildGlobalLandmarks(w: World) {
  buildHighway(w);
  buildRainbowBridge(w);
  buildRail(w);
  buildStuntRamps(w);
  buildNeonGates(w);
}

function buildHighway(w: World) {
  const road = w.M("road"), pm = w.M("props"), mt = w.M("metal"), em = w.M("emi"), mark = w.M("mark");
  const H = HIGHWAY_H, hw = 7, T = 1.3;
  const concrete = C("#8a8e94");
  const segs: [number, number, number, number][] = [[-1090, -870, 0, H], [-870, 870, H, H], [870, 1090, H, 0]];
  for (const [xa, xb, ha, hb] of segs) {
    road.quad([xa, ha + 0.02, hw], [xb, hb + 0.02, hw], [xb, hb + 0.02, -hw], [xa, ha + 0.02, -hw], [0, 1, 0], [xa / 10, hw / 10, xb / 10, hw / 10, xb / 10, -hw / 10, xa / 10, -hw / 10], [1, 1, 1]);
    pm.quad([xa, ha - T, -hw], [xb, hb - T, -hw], [xb, hb - T, hw], [xa, ha - T, hw], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1], mul(concrete, 0.6));
    pm.quad([xa, ha, hw], [xb, hb, hw], [xb, hb - T, hw], [xa, ha - T, hw], [0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], concrete);
    pm.quad([xb, hb, -hw], [xa, ha, -hw], [xa, ha - T, -hw], [xb, hb - T, -hw], [0, 0, -1], [0, 0, 1, 0, 1, 1, 0, 1], concrete);
    w.surfaces.push({ x0: xa, x1: xb, z0: -hw, z1: hw, axis: ha === hb ? "none" : "x", h0: ha, h1: hb, hw: true });
    // barriers (visual + collider in segments)
    const step = 12;
    for (let x = xa; x < xb; x += step) {
      const x2 = Math.min(xb, x + step), t1 = (x - xa) / (xb - xa), t2 = (x2 - xa) / (xb - xa);
      const h1 = lerp(ha, hb, t1), h2 = lerp(ha, hb, t2);
      for (const zc of [-hw + 0.25, hw - 0.25, 0]) {
        const hh = zc === 0 ? 0.9 : 1.15;
        const wd = zc === 0 ? 0.35 : 0.25;
        pm.quad([x, h1, zc + wd], [x2, h2, zc + wd], [x2, h2 + hh, zc + wd], [x, h1 + hh, zc + wd], [0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], mul(concrete, 1.15));
        pm.quad([x2, h2, zc - wd], [x, h1, zc - wd], [x, h1 + hh, zc - wd], [x2, h2 + hh, zc - wd], [0, 0, -1], [0, 0, 1, 0, 1, 1, 0, 1], mul(concrete, 1.05));
        pm.quad([x, h1 + hh, zc + wd], [x2, h2 + hh, zc + wd], [x2, h2 + hh, zc - wd], [x, h1 + hh, zc - wd], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], mul(concrete, 1.25));
        w.addCollider(x, x2, zc - wd, zc + wd, Math.min(h1, h2) - 0.6, Math.max(h1, h2) + hh, false, "hwrail");
      }
      if (Math.floor(x / 12) % 2 === 0 && h1 > 1) { // amber edge lights
        for (const zc of [-hw + 0.25, hw - 0.25]) em.box(x + 4, x + 5, h1 + 1.15, h1 + 1.3, zc - 0.2, zc + 0.2, [2.6, 1.6, 0.4], { sides: true, top: false });
      }
      // lane lines
      if (Math.floor(x / 12) % 2 === 0) for (const zc of [-3.7, 3.7]) mark.box(x + 2, x + 6, 0, 0.03, 0, 0, [1, 1, 1], { sides: false }), mark.quad([x + 2, lerp(h1, h2, 0.33) + 0.05, zc - 0.12], [x + 6, lerp(h1, h2, 0.5) + 0.05, zc - 0.12], [x + 6, lerp(h1, h2, 0.5) + 0.05, zc + 0.12], [x + 2, lerp(h1, h2, 0.33) + 0.05, zc + 0.12], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1]);
    }
  }
  // pillars in the centre line of the road
  for (const n of w.nodeList) {
    if (n.k !== 10) continue;
    const e = n.nb[1];
    if (!e || n.x < -870 || n.x > 860) continue;
    for (const off of [R / 2 + 22, P - R / 2 - 22]) {
      const x = n.x + off;
      pm.box(x - 0.9, x + 0.9, -4, H - T, -0.9, 0.9, mul(concrete, 0.9), { scale: 3 });
      pm.box(x - 1.3, x + 1.3, H - T - 1.2, H - T, -5, 5, mul(concrete, 0.8), { scale: 3 });
      w.addCollider(x - 1, x + 1, -1, 1, -4, H - T, false, "pillar");
    }
  }
  w.highway = { z: 0, x0: -1060, x1: 1060, h: H };
}

function buildRainbowBridge(w: World) {
  const road = w.M("road"), pm = w.M("props"), mt = w.M("metal"), em = w.M("emi");
  const hw = R / 2, concrete = C("#8e9298"), T = 1.4;
  const segs: [number, number, number, number][] = [[670, 760, 0, 13], [760, 780, 13, 13], [780, 870, 13, 0]];
  for (const [za, zb, ha, hb] of segs) {
    road.quad([-hw, ha + 0.02, zb], [hw, hb + 0.02, zb], [hw, ha + 0.02, za], [-hw, ha + 0.02, za], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1]);
    // fix quad orientation (use explicit box for flat)
    pm.quad([-hw, ha - T, za], [hw, ha - T, za], [hw, hb - T, zb], [-hw, hb - T, zb], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1], mul(concrete, 0.6));
    w.surfaces.push({ x0: -hw, x1: hw, z0: za, z1: zb, axis: ha === hb ? "none" : "z", h0: ha, h1: hb, hw: false });
    const step = 10;
    for (let z = za; z < zb; z += step) {
      const z2 = Math.min(zb, z + step), h1 = lerp(ha, hb, (z - za) / (zb - za)), h2 = lerp(ha, hb, (z2 - za) / (zb - za));
      for (const xc of [-hw + 0.25, hw - 0.25]) {
        pm.box(xc - 0.25, xc + 0.25, Math.min(h1, h2) - T, Math.max(h1, h2) + 1.1, z, z2, concrete, { scale: 3 });
        w.addCollider(xc - 0.3, xc + 0.3, z, z2, Math.min(h1, h2) - 0.6, Math.max(h1, h2) + 1.15, false, "brail");
      }
      for (let q = 0; q < 2; q++) { const zz = z + 2 + q * 5; for (const lane of [-5]) w.M("mark").quad([lane - 0.15, lerp(h1, h2, (zz - z) / step) + 0.05, zz + 2.2], [lane + 0.15, lerp(h1, h2, (zz - z) / step) + 0.05, zz + 2.2], [lane + 0.15, lerp(h1, h2, (zz - z) / step) + 0.05, zz], [lane - 0.15, lerp(h1, h2, (zz - z) / step) + 0.05, zz], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1]); }
    }
  }
  // near-flat piece underneath from 650..670 handled by node square. Towers
  const tz = 770, steel = C("#e8ecf0");
  for (const tx of [-hw - 3, hw + 3]) {
    mt.box(tx - 1.3, tx + 1.3, -4, 82, tz - 1.6, tz + 1.6, steel);
    w.addCollider(tx - 1.5, tx + 1.5, tz - 1.8, tz + 1.8, -4, 82, false, "tower");
  }
  mt.box(-hw - 4.3, hw + 4.3, 60, 63, tz - 1.2, tz + 1.2, steel);
  mt.box(-hw - 4.3, hw + 4.3, 78, 81, tz - 1.2, tz + 1.2, steel);
  mt.box(-hw - 4.3, hw + 4.3, 40, 42, tz - 1.2, tz + 1.2, steel);
  // cables
  const peak = 80;
  for (const cxp of [-hw - 3, hw + 3]) {
    for (const [zs, ze] of [[670, tz], [tz, 870]] as [number, number][]) {
      let prev: [number, number, number] | null = null;
      for (let s = 0; s <= 24; s++) {
        const t = s / 24, zz = lerp(zs, ze, t);
        const dist = Math.abs(zz - tz) / 100;
        const yy = 13 + (peak - 13) * Math.pow(1 - dist, 2) * 1.0 + 0.0;
        const p: [number, number, number] = [cxp, yy, zz];
        if (prev) mt.beam(prev, p, 0.7, steel);
        // suspender + rainbow lights
        const deckH = zz < 760 ? lerp(0, 13, (zz - 670) / 90) : zz <= 780 ? 13 : lerp(13, 0, (zz - 780) / 90);
        if (s % 2 === 0 && s > 0 && s < 24) mt.beam([cxp, deckH + 1, zz], p, 0.18, steel);
        const hue = (s / 24 + (cxp > 0 ? 0.5 : 0)) % 1;
        const cc = new THREE.Color().setHSL(hue, 1, 0.55);
        if (s > 0) em.box(cxp - 0.35, cxp + 0.35, yy - 0.2, yy + 0.5, zz - 0.35, zz + 0.35, [cc.r * 2.4, cc.g * 2.4, cc.b * 2.4], { sides: true, top: false });
        prev = p;
      }
    }
  }
  w.beacons.push([-hw - 3, 83, tz], [hw + 3, 83, tz]);
  // anchorage blocks & supports
  for (const [zc] of [[700], [840]]) pm.box(-hw - 6, hw + 6, -4, -1.5, zc - 3, zc + 3, concrete, { scale: 4 });
  pm.box(-hw - 6, hw + 6, -4, 6, tz - 6, tz + 6, concrete, { scale: 4 });
  w.addCollider(-hw - 6, -hw - 3.2, tz - 6, tz + 6, -4, 6, false, "pier");
  w.addCollider(hw + 3.2, hw + 6, tz - 6, tz + 6, -4, 6, false, "pier");
}

function buildRail(w: World) {
  const pm = w.M("props"), mt = w.M("metal"), em = w.M("emi");
  const z = lineZ(4), H = 9;
  const conc = C("#9a9ea4");
  const x0 = -1090, x1 = 1090;
  pm.box(x0, x1, H - 1.0, H, z - 4.8, z + 4.8, conc, { scale: 4 });
  for (const dz of [-2.2, 2.2]) for (const rz of [-0.72, 0.72]) mt.box(x0, x1, H, H + 0.18, z + dz + rz - 0.06, z + dz + rz + 0.06, C("#555a60"));
  for (const sz of [-1, 1]) pm.box(x0, x1, H, H + 1.0, z + sz * 4.6 - 0.1, z + sz * 4.6 + 0.1, C("#aab0b6"), { scale: 3 });
  for (let x = -1080; x <= 1080; x += 26) {
    pm.box(x - 0.8, x + 0.8, -4, H - 1.0, z - 0.8, z + 0.8, conc, { scale: 3 });
    pm.box(x - 1.2, x + 1.2, H - 2.2, H - 1.0, z - 4.2, z + 4.2, mul(conc, 0.85), { scale: 3 });
    w.addCollider(x - 0.9, x + 0.9, z - 0.9, z + 0.9, -4, H - 1.0, false, "railpillar");
    if (x % 52 === 0) { pm.box(x - 0.12, x + 0.12, H, H + 6.5, z - 4.7, z - 4.5, C("#444"), { scale: 2 }); }
  }
  // stations
  for (const sx of [lineX(3) + 40, lineX(10) + 55]) {
    pm.box(sx - 60, sx + 60, H, H + 0.4, z - 8.5, z - 4.8, C("#b8bcc2"), { scale: 3 });
    pm.box(sx - 60, sx + 60, H, H + 0.4, z + 4.8, z + 8.5, C("#b8bcc2"), { scale: 3 });
    for (const q of [-1, 1]) {
      for (let k = -4; k <= 4; k++) pm.box(sx + k * 13 - 0.2, sx + k * 13 + 0.2, H + 0.4, H + 5, z + q * 7.2 - 0.2, z + q * 7.2 + 0.2, C("#555"), { scale: 2 });
      pm.box(sx - 60, sx + 60, H + 5, H + 5.4, z + q * 6.6 - 3, z + q * 6.6 + 3, C("#5a6a7a"), { scale: 3 });
      em.box(sx - 20, sx + 20, H + 4.6, H + 4.9, z + q * 6.6 - 0.2, z + q * 6.6 + 0.2, [2.2, 2.2, 2.0], { sides: true });
    }
  }
  // trains
  const trains = new Trains();
  const mk = (dir: number, zOff: number, startX: number) => {
    const m = new Mesher();
    const len = 20, gap = 0.6;
    for (let c = 0; c < 9; c++) {
      const xa = c * (len + gap), xb = xa + len;
      m.box(xa, xb, 0.9, 4.0, -1.5, 1.5, [0.92, 0.93, 0.95], { scale: 3 });
      m.box(xa + 0.2, xb - 0.2, 2.0, 3.3, -1.52, 1.52, [0.35, 0.55, 0.75], { sides: true, top: false });
      m.box(xa, xb, 1.5, 1.9, -1.54, 1.54, [0.55, 0.75, 0.15], { sides: true, top: false });
      m.box(xa + 1, xb - 1, 4.0, 4.4, -1.1, 1.1, [0.5, 0.52, 0.55], { scale: 3 });
      m.box(xa, xb, 0.4, 0.9, -1.0, 1.0, [0.2, 0.2, 0.22], { scale: 3 });
    }
    const mesh = new THREE.Mesh(m.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = true;
    mesh.geometry.translate(-(9 * 20.6) / 2, 0, 0);
    mesh.position.set(startX, H, z + zOff);
    if (dir < 0) mesh.rotation.y = Math.PI;
    w.root.add(mesh);
    trains.trains.push({ mesh, x: startX, dir, z: z + zOff, speed: 24 });
  };
  mk(1, -2.2, -600); mk(-1, 2.2, 700); mk(1, -2.2, 900);
  w.trains = trains;
}

function buildStuntRamps(w: World) {
  const pm = w.M("props");
  const defs: [string, number, number, number][] = [ // axis, i, k, dir
    ["x", 17, 14, 1], ["x", 1, 3, 1], ["z", 6, 2, 1], ["z", 18, 8, -1], ["x", 8, 19, 1], ["z", 2, 12, -1], ["x", 11, 13, -1], ["z", 13, 9, 1], ["x", 1, 7, -1], ["z", 16, 12, -1],
  ];
  w.stuntRamps = [];
  defs.forEach(([axis, i, k, dir], id) => {
    const n = w.nodeAt(i, k);
    if (!n) return;
    const len = 24, hh = 4.2, half = 5.5;
    let x0: number, x1: number, z0: number, z1: number, h0: number, h1: number, ax: "x" | "z";
    if (axis === "x") {
      ax = "x";
      if (dir > 0) { x0 = n.x + R / 2 + 22; x1 = x0 + len; h0 = 0; h1 = hh; } else { x1 = n.x + P - R / 2 - 22; x0 = x1 - len; h0 = hh; h1 = 0; }
      z0 = n.z - half; z1 = n.z + half;
    } else {
      ax = "z";
      if (dir > 0) { z0 = n.z + R / 2 + 22; z1 = z0 + len; h0 = 0; h1 = hh; } else { z1 = n.z + P - R / 2 - 22; z0 = z1 - len; h0 = hh; h1 = 0; }
      x0 = n.x - half; x1 = n.x + half;
    }
    w.surfaces.push({ x0, x1, z0, z1, axis: ax, h0, h1, hw: false });
    const col = C("#f08a1c");
    if (ax === "x") {
      pm.quad([x0, h0 + 0.03, z1], [x1, h1 + 0.03, z1], [x1, h1 + 0.03, z0], [x0, h0 + 0.03, z0], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], col);
      pm.tri([x0, 0, z1], [x1, 0, z1], h0 > h1 ? [x0, h0, z1] : [x1, h1, z1], [0, 0, 1], [0, 0, 1, 0, 0, 1], C("#444"));
      pm.tri([x1, 0, z0], [x0, 0, z0], h0 > h1 ? [x0, h0, z0] : [x1, h1, z0], [0, 0, -1], [0, 0, 1, 0, 0, 1], C("#444"));
      for (let q = 0; q < 4; q++) { const xx = x0 + (q + 0.5) * len / 4; const hy = lerp(h0, h1, (xx - x0) / len) + 0.05; w.M("mark").box(xx - 0.6, xx + 0.6, hy, hy + 0.01, n.z - 3, n.z + 3, [1, 1, 1], { sides: false }); }
    } else {
      pm.quad([x0, h0 + 0.03, z1], [x1, h0 + 0.03, z1], [x1, h1 + 0.03, z0], [x0, h1 + 0.03, z0], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], col);
      pm.tri([x1, 0, z1], [x1, 0, z0], h0 > h1 ? [x1, h0, z1] : [x1, h1, z0], [1, 0, 0], [0, 0, 1, 0, 0, 1], C("#444"));
      pm.tri([x0, 0, z0], [x0, 0, z1], h0 > h1 ? [x0, h0, z1] : [x0, h1, z0], [-1, 0, 0], [0, 0, 1, 0, 0, 1], C("#444"));
    }
    w.stuntRamps.push({ id, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, axis, dir });
  });
}

function buildNeonGates(w: World) {
  // Kabukicho-style neon gate at a Shinjuku street, plus arched gate in Ginza
  const em = w.M("emi"), pm = w.M("props");
  const gate = (x: number, z: number, alongX: boolean, text: number) => {
    const span = 7;
    const bx = (a0: number, a1: number, y0: number, y1: number, c0: number, c1: number, col: RGB, e = false) => {
      const m = e ? em : pm;
      if (alongX) m.box(x + a0, x + a1, y0, y1, z + c0, z + c1, col, { scale: 2 });
      else m.box(x + c0, x + c1, y0, y1, z + a0, z + a1, col, { scale: 2 });
    };
    bx(-span, -span + 0.8, 0, 10, -0.5, 0.5, C("#222"));
    bx(span - 0.8, span, 0, 10, -0.5, 0.5, C("#222"));
    bx(-span, span, 8.5, 10.5, -0.7, 0.7, C("#16161c"));
    bx(-span + 0.8, span - 0.8, 8.8, 9.0, 0.7, 0.8, [3, 0.3, 1.4], true);
    bx(-span + 0.8, span - 0.8, 10.0, 10.2, 0.7, 0.8, [0.4, 2.4, 3], true);
    bx(-span + 0.8, span - 0.8, 8.8, 9.0, -0.8, -0.7, [3, 0.3, 1.4], true);
    bx(-span + 0.8, span - 0.8, 10.0, 10.2, -0.8, -0.7, [0.4, 2.4, 3], true);
    const sg = w.M(`${w.chunkKey(x, z)}:sign`);
    // gate sign faces both directions
    const a = alongX ? [x - 5, z + 0.9, 0, 1] : [x + 0.9, z + 5, 1, 0];
    const b = alongX ? [x + 5, z - 0.9, 0, -1] : [x - 0.9, z - 5, -1, 0];
    w.addHorizSign(sg, a[0], a[1], a[2], a[3], 8.9 + 0.0, 10 - 0.0);
    w.addHorizSign(sg, b[0], b[1], b[2], b[3], 8.9, 10);
    void text;
  };
  const n1 = w.nodeAt(3, 4), n2 = w.nodeAt(12, 8);
  if (n1) gate(n1.x + P / 2 - 6, n1.z, true, 0);
  if (n2) gate(n2.x, n2.z + P / 2 + 6, false, 1);
}
