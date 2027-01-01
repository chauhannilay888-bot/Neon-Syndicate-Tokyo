// Two-wheelers, helicopters and the speedboat.
import type { VehicleDef } from "./config";
import { ALLOY, BLACK, CHROME, GLOSS, PAINT, PLASTIC, SILVER, TRIM, ball, curve, cylX, cylZ, loft, rbox, stations, tube, type Face, type Surf } from "./vehicleKit";
import { collect, newParts } from "./vehicleCars";

type V = [number, number, number];
/** Smooth closed pod: superellipse cross-section lofted between z0 and z1. */
function pod(z0: number, z1: number, halfW: (t: number) => number, top: (t: number) => number, bot: (t: number) => number, face: (i: number, t: number) => Face, lo: boolean, k = 0.75) {
  const zs = stations(z0, z1, lo ? (z1 - z0) / 6 : (z1 - z0) / 22);
  const steps = 10;
  return loft(zs, (z) => {
    const t = (z - z0) / (z1 - z0), hw = halfW(t), y1 = top(t), y0 = bot(t), cy = (y0 + y1) / 2, ry = (y1 - y0) / 2;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const a = -Math.PI / 2 + (Math.PI * i) / steps, c = Math.cos(a), s = Math.sin(a);
      return [i === 0 || i === steps ? 0 : hw * Math.pow(Math.abs(c), k), cy + ry * Math.sign(s) * Math.pow(Math.abs(s), k)] as [number, number];
    });
  }, (i, z) => face(i, (z - z0) / (z1 - z0)), face(0, 0));
}

export function buildBike(def: VehicleDef, col: string, lo: boolean) {
  const p = newParts(), B = p.body;
  const sc = def.model === "scooter", l = def.l, wr = sc ? 0.26 : 0.32;
  const zf = l * 0.36, zr = -l * 0.36;
  const paint = (): Face => ({ color: col });
  const leather = (): Face => ({ color: "#141316", surf: [0.7, 0, 0] as Surf });
  // front fork, axles, handlebar
  for (const s of [-1, 1]) {
    B.push(tube([[s * 0.085, wr, zf], [s * 0.085, 0.72, zf - 0.13], [s * 0.085, 0.98, zf - 0.21]], 0.026, SILVER, CHROME));
    B.push(tube([[0, 1.0, zf - 0.22], [s * 0.19, 1.07, zf - 0.25], [s * 0.33, 1.05, zf - 0.31]], 0.017, TRIM, ALLOY));
    B.push(cylX(0.026, 0.13, s * 0.34, 1.05, zf - 0.31, BLACK, PLASTIC, 10));
    B.push(tube([[s * 0.25, 1.06, zf - 0.27], [s * 0.33, 1.19, zf - 0.3]], 0.008, TRIM, ALLOY, 5), ball(0.055, 0.04, 0.022, s * 0.34, 1.2, zf - 0.3, col));
    B.push(tube([[s * 0.09, wr, zr], [s * 0.09, 0.45, -l * 0.08]], 0.032, "#3a3d44", ALLOY));
    B.push(tube([[s * 0.09, wr + 0.04, zr + 0.06], [s * 0.1, 0.78, zr + 0.2]], 0.022, "#c8a028", CHROME));
    B.push(ball(0.03, 0.022, 0.04, s * 0.15, 0.82, -l * 0.43, "#ff9010", GLOSS, 8), ball(0.03, 0.022, 0.04, s * 0.14, 0.93, zf - 0.06, "#ff9010", GLOSS, 8));
  }
  B.push(cylX(0.03, 0.22, 0, wr, zf, SILVER), cylX(0.03, 0.24, 0, wr, zr, SILVER));
  // fenders
  const fender = (z: number, a0: number, a1: number, wdt: number) => {
    for (let i = 0; i < 7; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / 7, r = wr + 0.045;
      B.push(rbox(wdt, 0.022, (r * (a1 - a0)) / 7 + 0.02, 0.009, 0, wr + Math.sin(a) * r, z + Math.cos(a) * r, col, PAINT, Math.PI / 2 - a));
    }
  };
  fender(zf, 0.55, 2.35, 0.15); fender(zr, 1.0, 2.6, 0.17);
  const add = (g: ReturnType<typeof pod>) => collect(p, g);
  if (sc) {
    add(pod(zf - 0.3, zf - 0.08, (t) => 0.2 - t * 0.05, () => 1.03, (t) => 0.34 + t * 0.24, paint, lo, 0.6)); // leg shield
    B.push(rbox(0.34, 0.07, 0.56, 0.03, 0, 0.31, 0.03, TRIM, PLASTIC));
    add(pod(-l * 0.47, -0.08, (t) => 0.1 + 0.11 * Math.sin(Math.PI * (0.12 + t * 0.76)), (t) => 0.7 + 0.04 * t, (t) => 0.5 - 0.22 * Math.min(1, t * 2), paint, lo, 0.65));
    add(pod(-l * 0.42, -0.06, (t) => 0.08 + 0.07 * Math.sin(Math.PI * (0.1 + t * 0.8)), () => 0.83, () => 0.69, leather, lo));
    add(pod(zf - 0.3, zf - 0.1, (t) => 0.13 * Math.sin(Math.PI * (0.15 + t * 0.7)), () => 1.09, () => 0.93, paint, lo));
    B.push(cylZ(0.04, 0.55, 0.17, 0.3, zr + 0.05, SILVER));
  } else {
    // tank, seat, tail, belly and nose cowls
    add(pod(-0.14, 0.42, (t) => 0.08 + 0.11 * Math.sin(Math.PI * (0.1 + t * 0.78)), (t) => 0.88 + 0.14 * Math.sin(Math.PI * Math.min(1, t * 0.9)), () => 0.66, paint, lo, 0.8));
    add(pod(-0.55, -0.08, (t) => 0.075 + 0.05 * t, (t) => 0.86 - 0.02 * t, () => 0.74, leather, lo, 0.6));
    add(pod(-l * 0.47, -0.4, (t) => 0.02 + 0.1 * t, (t) => 0.95 - 0.07 * t, (t) => 0.86 - 0.12 * t, paint, lo, 0.7));
    add(pod(0.2, zf + 0.07, (t) => 0.17 * (1 - t * t * 0.7), (t) => 0.99 - 0.02 * t, (t) => 0.5 + 0.3 * t * t, (i, t) => (t > 0.86 && i > 4 && i < 8 ? { color: "#eef4ff", surf: GLOSS, to: "head" } : { color: col }), lo, 0.7));
    add(pod(-0.2, 0.36, (t) => 0.06 + 0.08 * Math.sin(Math.PI * t), () => 0.42, (t) => 0.3 - 0.07 * Math.sin(Math.PI * t), paint, lo));
    // engine block with cooling fins
    B.push(rbox(0.22, 0.26, 0.4, 0.06, 0, 0.5, 0.06, "#3b3e44", ALLOY));
    for (let i = 0; i < 6; i++) B.push(rbox(0.27, 0.014, 0.3, 0.006, 0, 0.45 + i * 0.038, 0.1, "#777c84", ALLOY));
    for (const s of [-1, 1]) B.push(cylX(0.09, 0.05, s * 0.13, 0.44, -0.04, "#8a8f98", ALLOY, 20));
    B.push(tube([[0.1, 0.55, 0.26], [0.13, 0.28, 0.24], [0.14, 0.28, -0.3]], 0.03, "#9a9288", CHROME), tube([[0.14, 0.28, -0.3], [0.17, 0.52, -l * 0.4]], 0.06, SILVER, CHROME, 12));
    B.push(tube([[-0.08, 0.66, 0.34], [-0.08, 0.6, -0.2], [-0.07, 0.8, -0.55]], 0.024, col, PAINT));
    for (const s of [-1, 1]) B.push(cylX(0.018, 0.16, s * 0.18, 0.4, -0.22, SILVER));
    B.push(rbox(0.25, 0.14, 0.02, 0.008, 0, 1.08, zf - 0.13, "#1a2630", GLOSS, -0.6));
  }
  p.head.push(ball(0.075, 0.055, 0.03, 0, sc ? 0.99 : 0.9, sc ? zf - 0.085 : zf + 0.075, "#ffffff", GLOSS));
  B.push(ball(0.09, 0.07, 0.04, 0, sc ? 0.99 : 0.9, sc ? zf - 0.11 : zf + 0.05, SILVER, CHROME));
  p.tail.push(rbox(0.13, 0.05, 0.03, 0.012, 0, sc ? 0.62 : 0.89, -l * 0.47, "#ff1020", GLOSS));
  B.push(rbox(0.19, 0.12, 0.012, 0.01, 0, sc ? 0.5 : 0.68, -l * 0.49, "#ecebe4", GLOSS));
  return { parts: p, wr, wheelZ: [zf, zr] };
}

export function buildHeli(def: VehicleDef, colorHex: string, lo: boolean) {
  const p = newParts(), B = p.body;
  const police = def.model === "pheli", col = police ? "#f4f4f4" : colorHex, accent = police ? "#14306a" : "#c8ccd2";
  const hw = curve([[0, 0.3], [0.2, 0.8], [0.45, 1.05], [0.7, 1.02], [0.88, 0.75], [1, 0.12]]);
  const top = curve([[0, 2.05], [0.25, 2.42], [0.5, 2.5], [0.72, 2.38], [0.9, 1.95], [1, 1.4]]);
  const bot = curve([[0, 1.55], [0.25, 0.8], [0.45, 0.58], [0.75, 0.6], [0.92, 0.82], [1, 1.2]]);
  collect(p, pod(-1.3, 2.55, hw, top, bot, (i, t) => {
    if ((t > 0.72 && i >= 4) || (t > 0.45 && t < 0.66 && i >= 5 && i <= 7)) return { color: "#0d1c2a", to: "glass" };
    if (i === 4) return { color: accent };
    return { color: col };
  }, lo, 0.82));
  collect(p, pod(-5.3, -1.0, (t) => 0.1 + 0.26 * t, (t) => 1.98 + 0.24 * t, (t) => 1.78 - 0.02 * t, () => ({ color: col }), lo, 0.9));
  // engine cowling and mast
  collect(p, pod(-1.1, 1.1, (t) => 0.55 * Math.sin(Math.PI * (0.08 + t * 0.84)), (t) => 2.5 + 0.28 * Math.sin(Math.PI * t), () => 2.2, () => ({ color: col }), lo));
  B.push(cylZ(0.14, 0.4, 0.3, 2.55, -1.0, "#2a2c30", ALLOY), cylZ(0.14, 0.4, -0.3, 2.55, -1.0, "#2a2c30", ALLOY));
  B.push(tube([[0, 2.65, 0.4], [0, 2.86, 0.4]], 0.09, "#55585e", ALLOY));
  // fin, tailplane, skids
  B.push(rbox(0.07, 1.25, 0.5, 0.03, 0, 2.45, -5.1, col, PAINT, -0.35), rbox(1.7, 0.06, 0.42, 0.025, 0, 1.95, -4.1, accent));
  for (const s of [-1, 1]) {
    B.push(rbox(0.06, 0.45, 0.34, 0.02, s * 0.86, 1.98, -4.1, col));
    B.push(tube([[s * 0.95, 0.42, 2.25], [s * 0.95, 0.14, 1.85], [s * 0.95, 0.12, -0.9], [s * 0.95, 0.16, -1.15]], 0.06, "#1c1e22", ALLOY, 10));
    for (const z of [1.25, -0.35]) B.push(tube([[s * 0.95, 0.13, z], [s * 0.75, 0.55, z], [s * 0.45, 0.78, z]], 0.045, "#1c1e22", ALLOY));
    B.push(rbox(0.025, 0.03, 0.18, 0.01, s * 1.05, 1.35, 0.5, SILVER, CHROME));
  }
  if (police) B.push(cylX(0.17, 0.2, 0.0, 0.55, 2.0, "#20242a", GLOSS, 20), ball(0.13, 0.13, 0.13, 0, 0.55, 2.1, "#3a4a5a", CHROME));
  p.head.push(ball(0.11, 0.11, 0.05, 0, 0.95, 2.37, "#ffffff", GLOSS));
  p.tail.push(ball(0.07, 0.07, 0.07, 0, 3.05, -5.33, "#ff1020", GLOSS));
  // rotors (returned separately so they can spin)
  const blades = newParts().body;
  for (let k = 0; k < 4; k++) {
    for (const [len, x, c] of [[4.3, 2.5, "#1b1c20"], [0.35, 4.82, "#e8c020"]] as const) blades.push(rbox(len, 0.03, 0.27, 0.012, x, 0, 0, c, PLASTIC).rotateY((k * Math.PI) / 2));
    blades.push(rbox(0.4, 0.06, 0.09, 0.02, 0.28, 0, 0, SILVER, CHROME).rotateY((k * Math.PI) / 2));
  }
  blades.push(ball(0.17, 0.1, 0.17, 0, 0.02, 0, "#6a6e76", ALLOY));
  const tailBlades = newParts().body;
  for (const s of [-1, 1]) tailBlades.push(rbox(0.022, 0.62, 0.11, 0.008, 0, s * 0.42, 0, "#1b1c20", PLASTIC), rbox(0.11, 0.022, 0.62, 0.008, 0, 0, s * 0.42, "#1b1c20", PLASTIC));
  tailBlades.push(cylX(0.08, 0.1, 0, 0, 0, SILVER));
  return { parts: p, blades, tailBlades };
}

export function buildBoat(def: VehicleDef, col: string, lo: boolean) {
  const p = newParts(), B = p.body, { w, l } = def;
  const half = curve([[-0.5, 0.46], [-0.3, 0.5], [0.1, 0.48], [0.3, 0.36], [0.44, 0.18], [0.53, 0.015]]);
  const zs = stations(-l / 2, l * 0.53, lo ? 0.6 : 0.15);
  collect(p, loft(zs, (z) => {
    const u = z / l, x = half(u) * w, rise = Math.max(0, u - 0.15) * 1.0;
    return [[0, rise * 1.3 - 0.02], [x * 0.55, 0.1 + rise], [x * 0.9, 0.24 + rise * 0.8], [x * 0.93, 0.3 + rise * 0.7], [x * 0.98, 0.6 + rise * 0.3], [x, 0.82 + rise * 0.12], [x * 0.93, 0.87 + rise * 0.12], [x * 0.8, 0.82 + rise * 0.14], [0, 0.84 + rise * 0.16]];
  }, (i) => (i <= 1 ? { color: "#14222e", surf: GLOSS } : i === 3 ? { color: "#f4f4f6" } : i >= 6 ? { color: "#e8e8ec", surf: [0.4, 0.05, 0.4] } : { color: col }), { color: col }));
  // wraparound screen with frame
  const screen: V[] = [[-w * 0.37, 0.86, 0.35], [-w * 0.3, 0.86, 1.05], [0, 0.86, 1.3], [w * 0.3, 0.86, 1.05], [w * 0.37, 0.86, 0.35]];
  for (let i = 0; i < screen.length - 1; i++) {
    const [a, b] = [screen[i], screen[i + 1]], dx = b[0] - a[0], dz = b[2] - a[2];
    p.glass.push(rbox(0.025, 0.4, Math.hypot(dx, dz), 0.01, 0, 0, 0, "#10242e").rotateY(Math.atan2(dx, dz)).translate((a[0] + b[0]) / 2, 1.07, (a[2] + b[2]) / 2));
  }
  B.push(tube(screen.map(([x, , z]) => [x, 1.28, z] as V), 0.025, SILVER, CHROME));
  for (const s of [-1, 1]) {
    B.push(rbox(0.46, 0.16, 0.46, 0.07, s * 0.4, 0.93, -0.1, "#8a2a24", [0.7, 0, 0]), rbox(0.46, 0.5, 0.13, 0.06, s * 0.4, 1.16, -0.36, "#8a2a24", [0.7, 0, 0], -0.15));
    B.push(tube([[s * w * 0.42, 0.93, -l * 0.1], [s * w * 0.4, 1.08, l * 0.12], [s * w * 0.28, 1.12, l * 0.3], [s * w * 0.07, 1.14, l * 0.43]], 0.022, SILVER, CHROME));
  }
  B.push(rbox(w * 0.74, 0.22, 0.6, 0.09, 0, 0.94, -l * 0.34, "#8a2a24", [0.7, 0, 0]));
  B.push(tube([[-0.4, 0.86, 0.55], [-0.4, 1.12, 0.45]], 0.03, TRIM, PLASTIC), tube([[-0.56, 1.1, 0.45], [-0.4, 1.27, 0.43], [-0.24, 1.1, 0.45], [-0.4, 0.96, 0.47], [-0.56, 1.1, 0.45]], 0.02, BLACK, PLASTIC));
  // outboard motor
  B.push(rbox(0.42, 0.45, 0.46, 0.14, 0, 0.98, -l / 2 - 0.2, "#17181c", GLOSS), rbox(0.2, 0.75, 0.16, 0.05, 0, 0.42, -l / 2 - 0.2, "#2a2c30", ALLOY), rbox(0.43, 0.04, 0.47, 0.015, 0, 0.93, -l / 2 - 0.2, SILVER, CHROME));
  p.head.push(ball(0.09, 0.05, 0.07, 0, 1.0, l * 0.42, "#ffffff", GLOSS));
  for (const s of [-1, 1]) p.tail.push(rbox(0.12, 0.07, 0.03, 0.012, s * w * 0.34, 0.66, -l / 2 - 0.01, "#ff1020", GLOSS));
  return { parts: p };
}
