// Road-vehicle bodies (cars, vans, trucks, buses). Original, brand-free designs.
import * as THREE from "three";
import type { VehicleDef } from "./config";
import { ALLOY, BLACK, CHROME, GLOSS, PAINT, PLASTIC, SILVER, TRIM, ball, curve, cylX, cylZ, inflate, loft, rbox, stations, tint, tube, type Face } from "./vehicleKit";

export interface Parts { body: THREE.BufferGeometry[]; glass: THREE.BufferGeometry[]; head: THREE.BufferGeometry[]; tail: THREE.BufferGeometry[] }
export const newParts = (): Parts => ({ body: [], glass: [], head: [], tail: [] });
export function collect(p: Parts, out: Record<string, THREE.BufferGeometry>) {
  for (const [k, g] of Object.entries(out)) {
    if (k === "head" || k === "tail") { p.body.push(tint(g.clone(), "#2a2c30", CHROME)); p[k].push(inflate(g, 0.006)); }
    else p[k as "body" | "glass"].push(g);
  }
}

type Pts = [number, number][];
/** u runs -0.5 (rear) to 0.5 (nose); y in metres. */
interface Spec { belt: Pts; green: Pts; wind: [number, number]; rear: [number, number]; pillars: Pts; solid?: number; wheelBase: number; wr: number; head: number; tail: number }

export const CAR_SPECS: Record<string, Spec> = {
  kei: { belt: [[-.5, .9], [-.46, 1], [.2, .98], [.34, .9], [.46, .8], [.5, .66]], green: [[-.49, .96], [-.465, 1.45], [-.36, 1.59], [.1, 1.57], [.16, 1.52], [.32, .94]], rear: [-.49, -.44], wind: [.16, .32], pillars: [[-.45, -.39], [-.1, -.07], [.14, .165]], wheelBase: .68, wr: .31, head: .2, tail: .14 },
  sedan: { belt: [[-.5, .82], [-.47, .98], [-.3, 1.01], [0, .95], [.19, .92], [.36, .83], [.47, .73], [.5, .58]], green: [[-.33, 1], [-.19, 1.36], [-.07, 1.45], [.04, 1.43], [.08, 1.39], [.23, .91]], rear: [-.33, -.17], wind: [.08, .23], pillars: [[-.19, -.16], [-.035, -.01], [.07, .09]], wheelBase: .62, wr: .33, head: .3, tail: .17 },
  taxi: { belt: [[-.5, .94], [-.45, 1.02], [0, .98], [.22, .97], [.4, .86], [.48, .76], [.5, .64]], green: [[-.47, .99], [-.42, 1.45], [-.3, 1.59], [.07, 1.58], [.13, 1.52], [.28, .96]], rear: [-.47, -.4], wind: [.13, .28], pillars: [[-.41, -.36], [-.09, -.06], [.11, .135]], wheelBase: .64, wr: .33, head: .26, tail: .15 },
  police: { belt: [[-.5, .84], [-.47, 1], [-.3, 1.03], [0, .97], [.19, .94], [.36, .85], [.47, .75], [.5, .6]], green: [[-.33, 1.02], [-.19, 1.41], [-.07, 1.5], [.04, 1.48], [.08, 1.44], [.23, .93]], rear: [-.33, -.17], wind: [.08, .23], pillars: [[-.19, -.16], [-.035, -.01], [.07, .09]], wheelBase: .62, wr: .33, head: .3, tail: .17 },
  sport: { belt: [[-.5, .74], [-.46, .87], [-.3, .9], [-.1, .8], [.14, .74], [.34, .66], [.46, .55], [.5, .4]], green: [[-.34, .86], [-.19, 1.1], [-.07, 1.2], [.01, 1.18], [.06, 1.13], [.25, .7]], rear: [-.34, -.16], wind: [.06, .25], pillars: [[-.17, -.12], [.05, .07]], wheelBase: .63, wr: .32, head: .28, tail: .12 },
  super: { belt: [[-.5, .72], [-.42, .84], [-.28, .86], [-.14, .7], [.14, .66], [.3, .59], [.44, .47], [.5, .32]], green: [[-.33, .8], [-.16, 1.0], [-.04, 1.1], [.04, 1.08], [.09, 1.02], [.3, .55]], rear: [-.33, -.14], wind: [.09, .3], pillars: [[-.15, -.09], [.08, .1]], wheelBase: .62, wr: .32, head: .25, tail: .1 },
  suv: { belt: [[-.5, 1.0], [-.47, 1.12], [0, 1.12], [.2, 1.1], [.4, 1.02], [.48, .92], [.5, .76]], green: [[-.48, 1.11], [-.44, 1.68], [-.34, 1.79], [.04, 1.77], [.09, 1.71], [.23, 1.09]], rear: [-.48, -.42], wind: [.09, .23], pillars: [[-.36, -.31], [-.075, -.045], [.075, .1]], wheelBase: .62, wr: .39, head: .22, tail: .14 },
  van: { belt: [[-.5, 1.1], [-.48, 1.18], [.3, 1.18], [.42, 1.12], [.48, 1.0], [.5, .84]], green: [[-.497, 1.16], [-.485, 2.06], [-.44, 2.2], [.2, 2.18], [.27, 2.08], [.43, 1.12]], rear: [-.497, -.47], wind: [.27, .43], pillars: [[.1, .13], [.26, .285]], solid: .1, wheelBase: .64, wr: .38, head: .2, tail: .09 },
  swat: { belt: [[-.5, 1.18], [-.48, 1.3], [.3, 1.3], [.42, 1.24], [.48, 1.12], [.5, .92]], green: [[-.497, 1.28], [-.488, 2.15], [-.45, 2.3], [.19, 2.28], [.26, 2.18], [.41, 1.24]], rear: [-.497, -.47], wind: [.26, .41], pillars: [[.12, .16], [.25, .275]], solid: .14, wheelBase: .62, wr: .4, head: .18, tail: .09 },
  bus: { belt: [[-.5, 1.1], [-.49, 1.25], [.47, 1.25], [.5, 1.12]], green: [[-.499, 1.22], [-.493, 3.1], [-.47, 3.27], [.455, 3.27], [.487, 3.08], [.499, 1.18]], rear: [-.499, -.488], wind: [.485, .499], pillars: [[-.488, -.47], [-.37, -.362], [-.25, -.242], [-.13, -.122], [-.01, -.002], [.11, .118], [.23, .238], [.35, .358], [.47, .485]], wheelBase: .58, wr: .5, head: .13, tail: .07 },
};

const GROUND = 0.24;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function buildCarShell(def: VehicleDef, colorHex: string, lo: boolean, spec = CAR_SPECS[def.model] || CAR_SPECS.sedan) {
  const { w, l } = def, m = def.model;
  const p = newParts();
  const boxy = m === "bus" || m === "van" || m === "swat";
  const belt = curve(spec.belt), roof = curve(spec.green);
  const wb = l * spec.wheelBase, wr = spec.wr, arch = wr + 0.07;
  const wheelZ = wb ? [wb / 2, -wb / 2 + (m === "bus" ? 0.2 : 0)] : [0];
  const hwAt = (z: number) => {
    const u = z / l, a = Math.abs(u);
    const taper = Math.max(0, (a - 0.34) / 0.16);
    let k = 1 - (boxy ? 0.035 : u > 0 ? 0.14 : 0.09) * taper * taper;
    const edge = Math.max(0, (a - (boxy ? 0.485 : 0.455)) / (boxy ? 0.015 : 0.045));
    k -= (boxy ? 0.05 : 0.11) * edge * edge * edge;
    return (w / 2) * k;
  };
  const archY = (z: number) => {
    let y = GROUND;
    for (const zw of wheelZ) { const d = Math.abs(z - zw); if (d < arch) y = Math.max(y, wr + Math.sqrt(arch * arch - d * d)); }
    return y;
  };
  const ringBody = (z: number): [number, number][] => {
    const u = z / l, hw = hwAt(z);
    const end = smooth(Math.max(0, (Math.abs(u) - 0.465) / 0.035));
    const g = GROUND + end * (u > 0 ? 0.08 : 0.14);
    const yt = belt(u);
    // fender humps: the outer edge rises over each wheel where the bonnet line is lower than the arch
    let yf = yt;
    for (const zw of wheelZ) yf = Math.max(yf, wr + arch + 0.055 - Math.pow((z - zw) / 0.8, 2) * 0.55);
    const yb = Math.min(Math.max(archY(z), g), yf - 0.08);
    const wi = Math.max(0.05, hw - 0.34), L = (f: number) => yb + (yf - yb) * f;
    return [[0, g], [wi, g], [wi, yb], [hw * 0.955, yb], [hw * 0.985, Math.min(yb + 0.07, L(0.3))], [hw, L(0.45)], [hw * 0.995, L(0.74)], [hw * 0.965, L(0.92)], [hw * 0.89, yf - 0.008], [hw * 0.55, yt + 0.022 + (yf - yt) * 0.15], [0, yt + 0.035]];
  };
  const police = m === "police";
  const paint = m === "swat" ? "#1b2231" : police ? "#0e1015" : colorHex;
  const zs = stations(-l / 2, l / 2, lo ? 0.3 : 0.065, [...wheelZ.flatMap((z) => [z - arch, z + arch, z - arch * 0.8, z + arch * 0.8, z - arch * 0.45, z + arch * 0.45]), l / 2 - spec.head, -l / 2 + spec.tail, -l * 0.17, l * 0.17]);
  const bodyFace = (i: number, z: number): Face => {
    if (i <= 2) return { color: BLACK, surf: PLASTIC };
    if (i === 3) return { color: TRIM, surf: PLASTIC };
    if (z > l / 2 - spec.head && (i === 6 || i === 7)) return { color: "#eef4ff", surf: GLOSS, to: "head" };
    if (z < -l / 2 + spec.tail && i === 6) return { color: "#c4101a", surf: GLOSS, to: "tail" };
    if (police && i >= 4 && i <= 7 && z > -l * 0.17 && z < l * 0.17) return { color: "#f2f2f2" };
    if (m === "truck") return { color: i >= 4 ? colorHex : TRIM };
    if (m === "bus" && i === 6) return { color: "#f0f0f0" };
    return { color: paint };
  };
  collect(p, loft(zs, ringBody, bodyFace, { color: paint }));

  // glasshouse
  const u0 = spec.green[0][0], u1 = spec.green[spec.green.length - 1][0];
  const ringG = (z: number): [number, number][] => {
    const u = z / l, hw = hwAt(z);
    const yb = belt(u) - 0.015, yr = Math.max(roof(u), yb + 0.012);
    const ht = yr - yb, wb0 = hw * (boxy ? 0.985 : 0.9), wt = hw * (boxy ? 0.92 : 0.73);
    const X = (f: number) => wb0 + (wt - wb0) * f;
    return [[wb0 + 0.004, yb], [X(0.1), yb + ht * 0.1], [X(0.86), yb + ht * 0.86], [wt * 0.94, yr - ht * 0.025], [wt * 0.62, yr + Math.min(0.025, ht * 0.2)], [0, yr + Math.min(0.045, ht * 0.3)]];
  };
  const gz = stations(u0 * l, u1 * l, lo ? 0.3 : 0.07, [...spec.pillars.flat(), ...spec.rear, ...spec.wind, spec.solid ?? 0].map((u) => u * l));
  const inR = (u: number, r: number[]) => u >= r[0] && u <= r[1];
  const roofColor = police ? "#f2f2f2" : m === "bus" ? "#e4e4e4" : paint;
  const greenFace = (i: number, z: number): Face => {
    const u = z / l;
    const pillar = spec.pillars.some((r) => inR(u, r));
    const solid = spec.solid !== undefined && u < spec.solid;
    const glass: Face = { color: "#0b151d", to: "glass" };
    if (i === 0) return { color: solid ? paint : BLACK, surf: solid ? PAINT : PLASTIC };
    if (i === 1) return solid ? { color: paint } : pillar ? { color: BLACK, surf: GLOSS } : glass;
    if (i >= 3 && (inR(u, spec.wind) || (inR(u, spec.rear) && !solid))) return glass;
    return { color: i === 2 ? paint : roofColor };
  };
  collect(p, loft(gz, ringG, greenFace, { color: paint }));

  // ---------- details ----------
  const B = p.body;
  const sideX = (z: number, y: number) => {
    const r = ringBody(z);
    for (let i = 4; i <= 8; i++) if (y <= r[i][1]) { const [ax, ay] = r[i - 1], [bx, by] = r[i]; return ax + ((bx - ax) * Math.max(0, y - ay)) / Math.max(1e-4, by - ay); }
    return r[8][0];
  };
  const seam = (pts: [number, number][], r = 0.005) => {
    for (const s of [-1, 1]) B.push(tube(pts.map(([z, y]) => [s * (sideX(z, y) + 0.002), y, z] as [number, number, number]), r, BLACK, PLASTIC, 4));
  };
  const cowl = u1 * l, lowY = GROUND + 0.14;
  const vline = (z: number) => seam([[z, lowY], [z, lowY + (belt(z / l) - lowY) * 0.5], [z, belt(z / l) - 0.05]]);
  if (m !== "bus" && m !== "truck") {
    const doors = m === "sport" || m === "super" ? [cowl - 0.1, cowl - 1.25] : m === "kei" ? [cowl - 0.12, -l * 0.08, -l * 0.33] : [cowl - 0.1, -l * 0.02, -wb / 2 + arch * 0.75];
    doors.forEach(vline);
    if (!lo) {
      seam([[doors[0], lowY], [(doors[0] + doors[doors.length - 1]) / 2, lowY], [doors[doors.length - 1], lowY]]);
      for (let i = 1; i < doors.length; i++) for (const s of [-1, 1]) {
        const z = doors[i] + 0.19, y = belt(z / l) - 0.15;
        B.push(rbox(0.028, 0.032, 0.15, 0.012, s * (sideX(z, y) + 0.008), y, z, SILVER, CHROME));
      }
    }
  }
  // mirrors
  const mz = cowl - (boxy || m === "truck" ? 0.05 : 0.16), my = belt(mz / l) + 0.1;
  for (const s of [-1, 1]) {
    const x = s * (hwAt(mz) + 0.13);
    B.push(tube([[s * hwAt(mz) * 0.9, my - 0.08, mz], [x, my - 0.02, mz]], 0.022, TRIM, PLASTIC, 6));
    B.push(ball(0.1, m === "bus" ? 0.2 : 0.072, 0.065, x, my, mz, police ? "#f2f2f2" : paint));
    B.push(ball(0.085, m === "bus" ? 0.17 : 0.058, 0.012, x, my, mz - 0.06, "#8fa0b0", CHROME));
  }
  // nose and tail furniture
  const nose = l / 2, noseTop = belt(0.5), tailTop = belt(-0.5), nw = hwAt(nose);
  const gy = GROUND + (noseTop - GROUND) * 0.62;
  const sporty = m === "super" || m === "sport";
  if (!sporty) B.push(rbox(nw * 0.95, 0.13, 0.04, 0.05, 0, gy, nose + 0.004, BLACK, GLOSS));
  if (!lo && !sporty) for (let k = -1; k <= 1; k++) B.push(rbox(nw * 0.9, 0.012, 0.02, 0.005, 0, gy + k * 0.034, nose + 0.024, "#8a9098", CHROME));
  B.push(rbox(nw * 1.3, 0.11, 0.06, 0.04, 0, GROUND + 0.17, nose + 0.002, "#0c0c0f", PLASTIC));
  B.push(rbox(0.36, 0.12, 0.012, 0.01, 0, Math.min(GROUND + 0.31, gy - 0.12), nose + (sporty ? 0.008 : 0.036), "#ecebe4", GLOSS));
  B.push(rbox(0.36, 0.14, 0.012, 0.01, 0, Math.max(GROUND + 0.34, tailTop - 0.22), -nose - 0.012, "#ecebe4", GLOSS));
  B.push(rbox(hwAt(-nose) * 1.6, 0.14, 0.05, 0.04, 0, GROUND + 0.22, -nose - 0.004, "#0c0c0f", PLASTIC));
  // small lamps on the end faces so lights read head-on too
  for (const s of [-1, 1]) {
    p.head.push(rbox(0.2, 0.06, 0.02, 0.025, s * nw * 0.7, noseTop - 0.085, nose + 0.012, "#ffffff", GLOSS));
    p.tail.push(rbox(0.24, 0.07, 0.02, 0.025, s * hwAt(-nose) * 0.68, tailTop - 0.1, -nose - 0.012, "#ff1020", GLOSS));
    B.push(cylZ(0.042, 0.12, s * w * 0.28, GROUND + 0.15, -nose - 0.01, SILVER, CHROME, 14), cylZ(0.028, 0.125, s * w * 0.28, GROUND + 0.15, -nose - 0.012, BLACK, PLASTIC, 12));
  }
  // wipers
  if (!lo) for (const s of [-0.34, 0.2]) B.push(tube([[s * w, belt(u1 - 0.01) + 0.05, cowl - 0.02], [(s + 0.2) * w, roof(u1 - 0.035) + 0.04, cowl - 0.035 * l]], 0.008, BLACK, PLASTIC, 4));
  // inner wheel wells
  for (const zw of wheelZ) B.push(cylX(0.07, w * 0.8, 0, wr, zw, BLACK, PLASTIC, 8));

  const roofY = roof((spec.rear[1] + spec.wind[0]) / 2) + 0.045, roofZ = ((spec.rear[1] + spec.wind[0]) / 2) * l;
  if (m === "taxi") {
    B.push(rbox(0.5, 0.17, 0.2, 0.07, 0, roofY + 0.1, roofZ, "#f4f4ee", GLOSS), rbox(0.56, 0.035, 0.24, 0.015, 0, roofY + 0.015, roofZ, TRIM, PLASTIC));
    for (const s of [-1, 1]) for (let k = 0; k < 18; k++) { const z = -l * 0.2 + k * 0.09, y = belt(z / l) - 0.3 + (k % 2) * 0.05; B.push(rbox(0.012, 0.05, 0.09, 0.002, s * (sideX(z, y) + 0.004), y, z, BLACK, GLOSS)); }
  }
  if (m === "super" || m === "sport") {
    const zr = -l / 2 + 0.22, yr = tailTop + (m === "super" ? 0.24 : 0.08);
    B.push(rbox(w * 0.84, 0.035, 0.26, 0.015, 0, yr, zr, m === "super" ? TRIM : paint, m === "super" ? GLOSS : PAINT, 0.08));
    for (const s of [-1, 1]) {
      B.push(rbox(0.05, yr - tailTop + 0.06, 0.12, 0.02, s * w * 0.3, (yr + tailTop) / 2 - 0.02, zr, TRIM, PLASTIC));
      B.push(rbox(0.06, 0.16, 0.5, 0.02, s * (sideX(-l * 0.13, 0.5) - 0.02), 0.5, -l * 0.13, BLACK, PLASTIC));
      B.push(rbox(0.09, 0.07, wb - arch * 2, 0.02, s * (w / 2 - 0.04), GROUND + 0.06, 0, TRIM, GLOSS));
    }
    B.push(rbox(nw * 2.04, 0.03, 0.16, 0.012, 0, GROUND + 0.085, nose - 0.06, TRIM, GLOSS));
  }
  if (m === "suv") for (const s of [-1, 1]) {
    B.push(tube([[s * w * 0.3, roofY - 0.02, -l * 0.3], [s * w * 0.3, roofY + 0.07, -l * 0.27], [s * w * 0.3, roofY + 0.07, l * 0.01], [s * w * 0.3, roofY - 0.04, l * 0.05]], 0.022, SILVER, ALLOY));
    B.push(rbox(0.16, 0.06, wb - arch * 2.1, 0.025, s * (w / 2 - 0.02), GROUND + 0.04, 0, TRIM, PLASTIC));
  }
  if (police) B.push(rbox(1.14, 0.05, 0.26, 0.02, 0, roofY + 0.02, roofZ, TRIM, PLASTIC));
  if (m === "swat") {
    for (const s of [-1, 1]) {
      B.push(tube([[s * 0.55, GROUND + 0.1, nose + 0.02], [s * 0.55, GROUND + 0.55, nose + 0.1], [s * 0.2, GROUND + 0.65, nose + 0.1]], 0.04, "#2a2c30", ALLOY));
      B.push(rbox(0.24, 0.07, wb - arch * 2.1, 0.02, s * (w / 2), GROUND + 0.08, 0, "#222428", ALLOY));
      B.push(rbox(0.025, 0.09, l * 0.55, 0.008, s * (hwAt(0) + 0.004), 1.02, -l * 0.15, "#d8dde4", GLOSS));
    }
    B.push(tube([[-0.55, GROUND + 0.3, nose + 0.1], [0.55, GROUND + 0.3, nose + 0.1]], 0.04, "#2a2c30", ALLOY), rbox(w * 0.7, 0.09, 1.3, 0.03, 0, roofY + 0.03, -l * 0.18, "#2b3038", PLASTIC));
  }
  if (m === "van") seam([[-l * 0.44, 0.98], [-l * 0.2, 0.99], [l * 0.08, 0.99]], 0.012);
  if (m === "bus") {
    B.push(rbox(w * 0.62, 0.24, 0.06, 0.02, 0, 2.95, nose - 0.02, BLACK, GLOSS));
    for (let k = 0; k < 9; k++) p.head.push(rbox(0.07, 0.1, 0.02, 0.01, -0.55 + k * 0.137, 2.95 + (k % 3 - 1) * 0.02, nose + 0.012, "#ffa820", GLOSS));
    for (const z of [l * 0.385, -l * 0.04]) {
      for (const dz of [-0.55, 0, 0.55]) B.push(rbox(0.015, 1.95, 0.035, 0.005, hwAt(z) + 0.006, 1.4, z + dz, TRIM, PLASTIC));
    }
    B.push(rbox(w * 0.6, 0.16, l * 0.34, 0.06, 0, 3.36, -l * 0.08, "#d4d6da", PLASTIC));
  }
  return { parts: p, wr, wheelZ, roofY, roofZ, hwAt };
}

/** Cab-over box truck: lofted cab plus a ribbed cargo body on a ladder frame. */
export function buildTruck(def: VehicleDef, colorHex: string, lo: boolean) {
  const { w, l, h } = def;
  const cabL = 2.0;
  const spec: Spec = { belt: [[-.5, 1.45], [.45, 1.45], [.5, 1.28]], green: [[-.495, 1.43], [-.47, 2.34], [-.3, 2.46], [.18, 2.44], [.29, 2.32], [.47, 1.42]], rear: [-.6, -.55], wind: [.29, .47], pillars: [[-.5, -.2], [.26, .31]], solid: -.2, wheelBase: 0, wr: 0.5, head: .2, tail: .02 };
  const cab = buildCarShell({ ...def, l: cabL, model: "truck" }, colorHex, lo, spec);
  const p = cab.parts, cz = l / 2 - cabL / 2;
  for (const list of Object.values(p)) for (const g of list as THREE.BufferGeometry[]) g.translate(0, 0, cz);
  const B = p.body, boxL = l - cabL - 0.15, bz = -l / 2 + boxL / 2, y0 = 1.08;
  B.push(rbox(w * 0.98, h - y0, boxL, 0.06, 0, y0 + (h - y0) / 2, bz, "#eceef1"));
  B.push(rbox(w * 0.99, 0.14, boxL - 0.1, 0.02, 0, y0 + 0.24, bz, colorHex));
  for (const s of [-1, 1]) {
    if (!lo) for (let z = -l / 2 + 0.35; z < -l / 2 + boxL - 0.2; z += 0.48) B.push(rbox(0.02, h - y0 - 0.18, 0.05, 0.008, s * w * 0.492, y0 + (h - y0) / 2, z, "#d8dbe0"));
    B.push(rbox(0.1, 0.22, l * 0.86, 0.02, s * 0.45, 0.82, -0.1, "#141518", ALLOY));
    B.push(cylX(0.34, 0.42, s * (w / 2 - 0.3), 0.75, -0.2, "#9aa0a8", ALLOY, 24));
    B.push(rbox(0.03, h - y0 - 0.2, 0.03, 0.01, s * 0.04, y0 + (h - y0) / 2, -l / 2 - 0.012, "#50545a", ALLOY));
    p.tail.push(rbox(0.3, 0.12, 0.04, 0.02, s * w * 0.36, 0.78, -l / 2 + 0.05, "#ff1020", GLOSS));
  }
  B.push(rbox(w * 0.96, 0.14, 0.1, 0.03, 0, 0.66, -l / 2 + 0.08, "#181a1e", PLASTIC));
  const wheelZ = [l / 2 - cabL / 2, -l / 2 + 1.45];
  for (const zw of wheelZ) B.push(cylX(0.09, w * 0.8, 0, 0.5, zw, BLACK, PLASTIC, 10));
  // rear mudguards
  for (const s of [-1, 1]) B.push(rbox(0.42, 0.05, 1.2, 0.02, s * (w / 2 - 0.22), 1.04, wheelZ[1], "#17181c", PLASTIC));
  return { parts: p, wr: 0.5, wheelZ, roofY: 2.5, roofZ: cz, hwAt: cab.hwAt };
}
