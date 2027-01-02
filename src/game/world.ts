import { PARK } from "./stuntpark";
import * as THREE from "three";
import { BRIDGE_ROWS, DISTRICTS, HALF, N, P, R, RIVER_COL, WATER_Y, cellLand, districtAt, lineX, lineZ, type DKind } from "./config";
import { Mesher, hexRGB, mul, type RGB } from "./mesher";
import * as T from "./textures";
import * as PB from "./pbr";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeBlobShadow } from "./pbr";
import { QUALITY } from "./config";
import { settings } from "./store";
import { mulberry32, sleep, clamp, hash2 } from "./util";
import { buildGlobalLandmarks, buildSpecialCell } from "./landmarks";

export interface Collider { minX: number; maxX: number; minZ: number; maxZ: number; base: number; top: number; walk: boolean; stamp: number; tag?: string }
export interface Surface { x0: number; x1: number; z0: number; z1: number; axis: "x" | "z" | "none"; h0: number; h1: number; hw: boolean }
export interface NavNode { id: number; i: number; k: number; x: number; z: number; nb: (NavNode | null)[]; signal: boolean; off: number; scramble?: boolean }
export interface PedNode { id: number; x: number; z: number; links: number[]; cross: boolean[]; i: number; j: number }
export interface Place { id: string; type: string; name: string; x: number; z: number; r: number; data?: any }

const CH = 4; // cells per render chunk
const CELL = 32;
export const SIDEWALK = 3.2;

export class World {
  root = new THREE.Group();
  colGrid = new Map<number, Collider[]>();
  stamp = 1;
  surfaces: Surface[] = [];
  nodes = new Map<number, NavNode>();
  nodeList: NavNode[] = [];
  pedNodes: PedNode[] = [];
  pedKey = new Map<number, number>();
  lamps: { x: number; z: number; rot: number }[] = [];
  vending: { x: number; z: number; rot: number; col: number }[] = [];
  acUnits: { x: number; y: number; z: number; rot: number; c: number }[] = [];
  bollards: { x: number; z: number }[] = [];
  blobs: { x: number; z: number; s: number }[] = [];
  manholes: { x: number; z: number }[] = [];
  trees: { x: number; z: number; s: number; c: number; t: number }[] = [];
  places: Place[] = [];
  beacons: [number, number, number][] = [];
  ledScreens: THREE.Mesh[] = [];
  mats: Record<string, THREE.Material | any> = {};
  meshers = new Map<string, Mesher>();
  rnd = mulberry32(2024);
  led!: ReturnType<typeof T.makeLedScreen>;
  atlas!: T.SignAtlas;
  facadeMats: THREE.MeshStandardMaterial[] = [];
  glowTex!: THREE.Texture;
  waterMesh!: THREE.Mesh;
  waterNormal!: THREE.Texture;
  signalLamps!: THREE.InstancedMesh;
  signalNodes: NavNode[] = [];
  lampGlow!: THREE.InstancedMesh;
  lampHeads!: THREE.InstancedMesh;
  beaconMesh!: THREE.InstancedMesh;
  vendFront!: THREE.InstancedMesh;
  signMat!: THREE.MeshStandardMaterial;
  ledAcc = 0;
  mapCanvas!: HTMLCanvasElement;
  tmpCols: THREE.Color[] = [new THREE.Color("#1fe04a"), new THREE.Color("#ffc21a"), new THREE.Color("#ff2a2a")];
  scrambleNode: NavNode | null = null;
  towerPositions: Record<string, [number, number]> = {};
  ferris: THREE.Group | null = null;
  highway: { z: number; x0: number; x1: number; h: number } = { z: 0, x0: -1060, x1: 1060, h: 10 };
  trains: any = null;
  stuntRamps: { id: number; cx: number; cz: number; axis: string; dir: number; spin?: boolean }[] = [];
  loops: { id: number; x: number; z: number; r: number; shift: number }[] = [];

  M(key: string) {
    let m = this.meshers.get(key);
    if (!m) { m = new Mesher(); this.meshers.set(key, m); }
    return m;
  }
  chunkKey(x: number, z: number) {
    const ci = clamp(Math.floor((x / P + N / 2) / CH), 0, 5), cj = clamp(Math.floor((z / P + N / 2) / CH), 0, 5);
    return `c${ci}_${cj}`;
  }

  // ---------- colliders ----------
  addCollider(minX: number, maxX: number, minZ: number, maxZ: number, base: number, top: number, walk = true, tag?: string) {
    const c: Collider = { minX, maxX, minZ, maxZ, base, top, walk, stamp: 0, tag };
    const cx0 = Math.floor(minX / CELL), cx1 = Math.floor(maxX / CELL), cz0 = Math.floor(minZ / CELL), cz1 = Math.floor(maxZ / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const key = (cx + 256) * 1024 + (cz + 256);
      let a = this.colGrid.get(key);
      if (!a) { a = []; this.colGrid.set(key, a); }
      a.push(c);
    }
    return c;
  }
  query(x: number, z: number, r: number, out: Collider[] = []): Collider[] {
    out.length = 0;
    this.stamp++;
    const cx0 = Math.floor((x - r) / CELL), cx1 = Math.floor((x + r) / CELL), cz0 = Math.floor((z - r) / CELL), cz1 = Math.floor((z + r) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const a = this.colGrid.get((cx + 256) * 1024 + (cz + 256));
      if (!a) continue;
      for (let i = 0; i < a.length; i++) { const c = a[i]; if (c.stamp !== this.stamp) { c.stamp = this.stamp; out.push(c); } }
    }
    return out;
  }
  private qbuf: Collider[] = [];

  /** Push a circle out of walls. Returns penetration info (nx,nz,pen) or null */
  collideCircle(p: { x: number; z: number }, r: number, y: number, hgt: number, res: { nx: number; nz: number; pen: number }): boolean {
    const list = this.query(p.x, p.z, r + 0.5, this.qbuf);
    let hit = false; res.pen = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (y + hgt <= c.base + 0.05 || y >= c.top - 0.5) continue;
      const cx = clamp(p.x, c.minX, c.maxX), cz = clamp(p.z, c.minZ, c.maxZ);
      let dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      let pen: number;
      if (d2 > 1e-8) { const d = Math.sqrt(d2); dx /= d; dz /= d; pen = r - d; }
      else {
        const l = p.x - c.minX, rr = c.maxX - p.x, t = p.z - c.minZ, b = c.maxZ - p.z, m = Math.min(l, rr, t, b);
        if (m === l) { dx = -1; dz = 0; } else if (m === rr) { dx = 1; dz = 0; } else if (m === t) { dx = 0; dz = -1; } else { dx = 0; dz = 1; }
        pen = m + r;
      }
      p.x += dx * pen; p.z += dz * pen;
      hit = true;
      if (pen > res.pen) { res.pen = pen; res.nx = dx; res.nz = dz; }
    }
    return hit;
  }

  rayStatic(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, skipSmall = false): number {
    let best = maxT;
    const step = 14;
    const hl = Math.hypot(dx, dz);
    const steps = hl < 1e-6 ? 1 : Math.ceil(maxT * hl / step) + 1;
    this.stamp++;
    const st = this.stamp;
    for (let s = 0; s <= steps; s++) {
      const t = Math.min(maxT, (s * step) / Math.max(hl, 1e-6));
      const x = ox + dx * t, z = oz + dz * t;
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let ax = -0; ax <= 0; ax++) {
        const a = this.colGrid.get((cx + ax + 256) * 1024 + (cz + 256));
        if (!a) continue;
        for (let i = 0; i < a.length; i++) {
          const c = a[i];
          if (c.stamp === st) continue;
          c.stamp = st;
          if (skipSmall && c.maxX - c.minX < 2.2 && c.maxZ - c.minZ < 2.2) continue; // thin props (poles, bollards, lamps, trees) never block the camera
          let t0 = 0, t1 = best;
          // slab method
          const o = [ox, oy, oz], d = [dx, dy, dz], mn = [c.minX, c.base, c.minZ], mx = [c.maxX, c.top, c.maxZ];
          let ok = true;
          for (let k = 0; k < 3; k++) {
            if (Math.abs(d[k]) < 1e-9) { if (o[k] < mn[k] || o[k] > mx[k]) { ok = false; break; } }
            else {
              let ta = (mn[k] - o[k]) / d[k], tb = (mx[k] - o[k]) / d[k];
              if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
              if (ta > t0) t0 = ta;
              if (tb < t1) t1 = tb;
              if (t0 > t1) { ok = false; break; }
            }
          }
          if (ok && t0 < best && t0 >= 0) best = t0;
        }
      }
      if (best < t) break;
    }
    // also ground plane
    if (dy < -1e-6 && oy > 0) { const tg = -oy / dy; if (tg > 0 && tg < best) best = tg; }
    return best;
  }

  // ---------- ground / height ----------
  isSolid(x: number, z: number): boolean {
    if (z < -HALF - R / 2) return true;
    if (x < -HALF - R / 2 && z < 680) return true;
    if (x > 1500 && z < 680) return true;
    const ci = Math.floor(x / P + N / 2), cj = Math.floor(z / P + N / 2);
    if (cellLand(ci, cj)) return true;
    const fx = x - lineX(ci), fz = z - lineZ(cj), h = R / 2;
    const L = fx < h, Rr = fx > P - h, Tp = fz < h, B = fz > P - h;
    if (L && cellLand(ci - 1, cj)) return true;
    if (Rr && cellLand(ci + 1, cj)) return true;
    if (Tp && cellLand(ci, cj - 1)) return true;
    if (B && cellLand(ci, cj + 1)) return true;
    if (L && Tp && cellLand(ci - 1, cj - 1)) return true;
    if (Rr && Tp && cellLand(ci + 1, cj - 1)) return true;
    if (L && B && cellLand(ci - 1, cj + 1)) return true;
    if (Rr && B && cellLand(ci + 1, cj + 1)) return true;
    return false;
  }
  surfaceH(s: Surface, x: number, z: number) {
    if (s.axis === "x") return s.h0 + (s.h1 - s.h0) * clamp((x - s.x0) / (s.x1 - s.x0), 0, 1);
    if (s.axis === "z") return s.h0 + (s.h1 - s.h0) * clamp((z - s.z0) / (s.z1 - s.z0), 0, 1);
    return s.h0;
  }
  /** Height of the highest standable surface at (x,z) that is not above y+step */
  groundAt(x: number, z: number, y: number, allowHw = true, step = 0.6): number {
    let best = this.isSolid(x, z) ? 0 : WATER_Y;
    for (let i = 0; i < this.surfaces.length; i++) {
      const s = this.surfaces[i];
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      if (s.hw && !allowHw) continue;
      const h = this.surfaceH(s, x, z);
      if (h <= y + step && h > best) best = h;
    }
    const list = this.query(x, z, 0.1, this.qbuf);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c.walk) continue;
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
      if (c.top <= y + step && c.top > best) best = c.top;
    }
    return best;
  }
  inWaterAt(x: number, z: number, y: number) { return this.groundAt(x, z, y) <= WATER_Y + 0.01; }

  // ---------- nav ----------
  nodeAt(i: number, k: number) { return this.nodes.get(i * 64 + k) || null; }
  nearestNode(x: number, z: number): NavNode {
    const i0 = Math.round(x / P + N / 2), k0 = Math.round(z / P + N / 2);
    let best: NavNode | null = null, bd = 1e12;
    for (let r = 0; r < 6 && !best; r++) {
      for (let di = -r; di <= r; di++) for (let dk = -r; dk <= r; dk++) {
        const n = this.nodeAt(i0 + di, k0 + dk);
        if (!n) continue;
        const d = (n.x - x) ** 2 + (n.z - z) ** 2;
        if (d < bd) { bd = d; best = n; }
      }
    }
    return best || this.nodeList[0];
  }
  signal(n: NavNode, axis: number, t: number): number {
    // axis 0 = north-south travel, 1 = east-west. returns 0 green, 1 yellow, 2 red
    if (!n.signal) return 0;
    const c = (t + n.off) % 28;
    if (axis === 0) return c < 12 ? 0 : c < 14 ? 1 : 2;
    return c >= 14 && c < 26 ? 0 : c >= 26 ? 1 : 2;
  }
  findPath(a: NavNode, b: NavNode, avoidBackFrom?: NavNode): NavNode[] {
    if (a === b) return [a];
    const open: NavNode[] = [a]; const g = new Map<NavNode, number>([[a, 0]]); const came = new Map<NavNode, NavNode>(); const f = new Map<NavNode, number>([[a, Math.hypot(a.x - b.x, a.z - b.z)]]);
    const closed = new Set<NavNode>();
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if ((f.get(open[i]) ?? 1e9) < (f.get(open[bi]) ?? 1e9)) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === b) { const path = [cur]; let c = cur; while (came.has(c)) { c = came.get(c)!; path.unshift(c); } return path; }
      closed.add(cur);
      for (const nb of cur.nb) {
        if (!nb || closed.has(nb)) continue;
        if (avoidBackFrom && cur === a && nb === avoidBackFrom) continue;
        const ng = (g.get(cur) ?? 0) + Math.hypot(cur.x - nb.x, cur.z - nb.z);
        if (ng < (g.get(nb) ?? 1e9)) { came.set(nb, cur); g.set(nb, ng); f.set(nb, ng + Math.hypot(nb.x - b.x, nb.z - b.z)); if (!open.includes(nb)) open.push(nb); }
      }
    }
    return [a];
  }
  nearestPedNode(x: number, z: number): PedNode {
    let best = this.pedNodes[0], bd = 1e12;
    const i0 = Math.floor(x / P + N / 2), j0 = Math.floor(z / P + N / 2);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let c = 0; c < 4; c++) {
      const id = this.pedKey.get(((i0 + di) * 32 + (j0 + dj)) * 4 + c);
      if (id === undefined) continue;
      const n = this.pedNodes[id]; const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    if (bd > 1e11) { for (const n of this.pedNodes) { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = n; } } }
    return best;
  }
  findPedPath(a: PedNode, b: PedNode, maxIter = 600): PedNode[] {
    if (a === b) return [a];
    const open = [a.id]; const g = new Map<number, number>([[a.id, 0]]); const came = new Map<number, number>(); const closed = new Set<number>();
    let it = 0;
    while (open.length && it++ < maxIter) {
      let bi = 0, bf = 1e12;
      for (let i = 0; i < open.length; i++) { const n = this.pedNodes[open[i]]; const ff = (g.get(open[i]) ?? 0) + Math.hypot(n.x - b.x, n.z - b.z); if (ff < bf) { bf = ff; bi = i; } }
      const cur = open.splice(bi, 1)[0];
      if (cur === b.id) { const path = [this.pedNodes[cur]]; let c = cur; while (came.has(c)) { c = came.get(c)!; path.unshift(this.pedNodes[c]); } return path; }
      closed.add(cur);
      const cn = this.pedNodes[cur];
      for (const l of cn.links) {
        if (closed.has(l)) continue;
        const ln = this.pedNodes[l];
        const ng = (g.get(cur) ?? 0) + Math.hypot(cn.x - ln.x, cn.z - ln.z);
        if (ng < (g.get(l) ?? 1e12)) { g.set(l, ng); came.set(l, cur); if (!open.includes(l)) open.push(l); }
      }
    }
    return [a];
  }

  /** point on the sidewalk ring of a cell */
  sw(i: number, j: number, side: "N" | "S" | "E" | "W", t = 0.5): [number, number] {
    const x0 = lineX(i) + R / 2, x1 = lineX(i + 1) - R / 2, z0 = lineZ(j) + R / 2, z1 = lineZ(j + 1) - R / 2, o = SIDEWALK / 2;
    if (side === "N") return [x0 + (x1 - x0) * t, z0 + o];
    if (side === "S") return [x0 + (x1 - x0) * t, z1 - o];
    if (side === "W") return [x0 + o, z0 + (z1 - z0) * t];
    return [x1 - o, z0 + (z1 - z0) * t];
  }
  addPlace(id: string, type: string, name: string, i: number, j: number, side: "N" | "S" | "E" | "W", t: number, r = 3, data?: any) {
    const [x, z] = this.sw(i, j, side, t);
    const p = { id, type, name, x, z, r, data };
    this.places.push(p);
    return p;
  }
  randomSidewalk(): PedNode { return this.pedNodes[Math.floor(Math.random() * this.pedNodes.length)]; }

  // ---------- BUILD ----------
  async build(progress: (p: number, msg: string) => void) {
    progress(0.02, "Loading Tokyo fonts…");
    await T.ensureFonts();
    progress(0.05, "Painting facades…");
    await sleep(0);
    await this.makeMaterials(progress);
    progress(0.16, "Laying out the street grid…");
    await sleep(0);
    this.layout();
    this.buildTerrain();
    this.buildRoads();
    progress(0.2, "Pouring sidewalks…");
    await sleep(0);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (cellLand(i, j)) this.buildCell(i, j);
      }
      progress(0.2 + 0.45 * (j / N), "Raising skyscrapers… " + DISTRICTS[districtAt(0, Math.min(j, 15))].name);
      if (j % 2 === 0) await sleep(0);
    }
    this.scatterManholes();
    progress(0.68, "Building landmarks…");
    await sleep(0);
    buildGlobalLandmarks(this);
    progress(0.75, "Wiring neon signs…");
    await sleep(0);
    this.buildPedGraph();
    this.buildPlaces();
    this.finalize();
    progress(0.85, "Planting cherry trees…");
    await sleep(0);
    this.buildFarCity();
    this.buildMapCanvas();
    progress(0.95, "Finishing touches…");
  }

  async makeMaterials(progress: (p: number, m: string) => void) {
    const Q = QUALITY[settings.quality];
    PB.TEX.res = Q.texRes;
    const tile = Q.antiTiling, wet = Q.wetFX;
    const step = async (pct: number, msg: string) => { progress(pct, msg); await sleep(0); };
    for (let s = 0; s < 6; s++) {
      await step(0.04 + s * 0.012, "Weathering facades… (" + (s + 1) + "/6)");
      const f = PB.makeFacadePBR(s);
      const m = PB.makeSurfaceMaterial(f, { macro: 0.24, grime: true, seed: 3.1 + s * 1.7, normalScale: 1.15, metalness: 1, envMapIntensity: 1.1, name: "f" + s });
      this.facadeMats.push(m); this.mats["f" + s] = m;
    }
    await step(0.115, "Laying asphalt…");
    this.mats.road = PB.makeSurfaceMaterial(PB.makeAsphaltPBR(), { tile, wet, macro: 0.28, seed: 5.3, normalScale: 1.0, envMapIntensity: 1.25, name: "road" });
    await step(0.125, "Paving sidewalks…");
    this.mats.sidewalk = PB.makeSurfaceMaterial(PB.makeSidewalkPBR(), { tile, wet, macro: 0.32, seed: 9.1, normalScale: 1.1, envMapIntensity: 1.0, name: "walk" });
    this.mats.grass = PB.makeSurfaceMaterial(PB.makeGrassPBR(), { tile, macro: 0.4, seed: 11.7, normalScale: 1.2, envMapIntensity: 0.6, name: "grass" });
    this.mats.concrete = PB.makeSurfaceMaterial(PB.makeConcretePBR("#8f908c"), { tile, wet, macro: 0.3, grime: false, seed: 13.3, normalScale: 1.1, envMapIntensity: 0.85, name: "conc" });
    this.mats.curb = PB.makeSurfaceMaterial(PB.makeConcretePBR("#b4b3ac"), { tile, macro: 0.25, seed: 17.9, normalScale: 1.2, envMapIntensity: 0.85, name: "curb" });
    await step(0.135, "Rusting steel…");
    this.mats.roof = PB.makeSurfaceMaterial(PB.makeRoofPBR(), { tile, macro: 0.35, seed: 19.2, normalScale: 1.1, envMapIntensity: 0.8, name: "roof" });
    this.mats.metal = PB.makeSurfaceMaterial(PB.makeMetalPBR(), { tile, macro: 0.22, seed: 23.5, metalness: 1, normalScale: 0.9, envMapIntensity: 1.5, name: "metal" });
    this.mats.mark = PB.makeSurfaceMaterial(null, { macro: 0.2, wet, worn: 0.3, seed: 29.1, roughness: 0.55, color: 0xeeeee6, name: "mark" });
    this.mats.mark.polygonOffset = true; this.mats.mark.polygonOffsetFactor = -2; this.mats.mark.polygonOffsetUnits = -2;
    this.mats.sand = new THREE.MeshStandardMaterial({ map: T.makeSand(), vertexColors: true, roughness: 0.95 });
    // props: merged chunk geometry gets the world-space weathering patch; the instanced variant stays plain
    this.mats.props = PB.makeSurfaceMaterial(null, { macro: 0.34, grime: true, seed: 31.7, roughness: 0.66, metalness: 0.06, envMapIntensity: 1.0, name: "props" });
    this.mats.propsI = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.1, envMapIntensity: 1.0 });
    this.mats.propsEmi = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
    this.mats.skirt = new THREE.MeshBasicMaterial({ map: T.makeAOSkirtTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, color: 0x000000, opacity: 1 });
    // street signage: lacquered housing (albedo) + emissive tubes / light-boxes (emissive map) + embossed relief (normal map)
    this.atlas = T.makeSignAtlas();
    this.signMat = new THREE.MeshStandardMaterial({ map: this.atlas.tex, emissiveMap: this.atlas.emi, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.2, normalMap: this.atlas.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.42, metalness: 0.2, side: THREE.DoubleSide, vertexColors: true, envMapIntensity: 0.9 });
    this.mats.sign = this.signMat;
    this.led = T.makeLedScreen();
    this.led.update(0);
    this.mats.led = new THREE.MeshBasicMaterial({ map: this.led.tex, color: new THREE.Color(1.3, 1.3, 1.3), side: THREE.DoubleSide });
    this.glowTex = T.makeGlowTexture(128);
    this.mats.moat = new THREE.MeshStandardMaterial({ color: 0x0f3d46, roughness: 0.1, metalness: 0.4, vertexColors: true });
    this.mats.emi = this.mats.propsEmi;
    this.mats.glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.8, transparent: true, opacity: 0.55 });
  }

  layout() {
    for (let k = 0; k <= N; k++) for (let i = 0; i <= N; i++) {
      const ex = cellLand(i - 1, k - 1) || cellLand(i, k - 1) || cellLand(i - 1, k) || cellLand(i, k) || (i === 10 && k === 17);
      if (!ex) continue;
      const n: NavNode = { id: i * 64 + k, i, k, x: lineX(i), z: lineZ(k), nb: [null, null, null, null], signal: false, off: hash2(i, k) * 28 };
      this.nodes.set(n.id, n); this.nodeList.push(n);
    }
    const link = (a: NavNode | null, b: NavNode | null, da: number, db: number) => { if (a && b) { a.nb[da] = b; b.nb[db] = a; } };
    for (const n of this.nodeList) {
      const { i, k } = n;
      // east edge
      if (i < N && (cellLand(i, k - 1) || cellLand(i, k) || (i === RIVER_COL && BRIDGE_ROWS.includes(k)))) link(n, this.nodeAt(i + 1, k), 1, 3);
      // south edge
      if (k < N && (cellLand(i - 1, k) || cellLand(i, k) || (i === 10 && (k === 16 || k === 17)))) link(n, this.nodeAt(i, k + 1), 2, 0);
    }
    for (const n of this.nodeList) {
      const deg = n.nb.filter(Boolean).length;
      n.signal = deg >= 3;  // Allow scramble crossing at all major intersections
    }
    this.scrambleNode = this.nodeAt(4, 10);
    if (this.scrambleNode) this.scrambleNode.scramble = true;
    // Note: scramble flag persists for world lifetime - clear on world reset if needed
  }

  buildTerrain() {
    // Water
    const wn = (() => {
      const S = 256, c = document.createElement("canvas"); c.width = c.height = S;
      const g = c.getContext("2d")!; const img = g.createImageData(S, S);
      const h = (x: number, y: number) => Math.sin(x * 0.19) * 0.5 + Math.sin(y * 0.23 + x * 0.07) * 0.5 + Math.sin((x + y) * 0.41) * 0.3 + Math.sin(x * 0.7 - y * 0.5) * 0.15;
      const per = (v: number) => ((v % S) + S) % S;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const dx = h(per(x + 1) * (Math.PI * 2 / S) * 8, per(y) * (Math.PI * 2 / S) * 8) - h(per(x - 1) * (Math.PI * 2 / S) * 8, per(y) * (Math.PI * 2 / S) * 8);
        const dy = h(per(x) * (Math.PI * 2 / S) * 8, per(y + 1) * (Math.PI * 2 / S) * 8) - h(per(x) * (Math.PI * 2 / S) * 8, per(y - 1) * (Math.PI * 2 / S) * 8);
        const i = (y * S + x) * 4; img.data[i] = 128 + dx * 70; img.data[i + 1] = 128 + dy * 70; img.data[i + 2] = 230; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(220, 220); return t;
    })();
    this.waterNormal = wn;
    const wm = new THREE.MeshStandardMaterial({ color: 0x0c3552, roughness: 0.08, metalness: 0.35, normalMap: wn, normalScale: new THREE.Vector2(0.6, 0.6) });
    this.mats.water = wm;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000), wm);
    water.rotation.x = -Math.PI / 2; water.position.set(0, WATER_Y, 0);
    water.receiveShadow = false;
    this.waterMesh = water;
    this.root.add(water);
    // Outer land (dark, suburbs behind fog)
    const lm = new THREE.MeshLambertMaterial({ map: this.mats.concrete.map, color: 0x6a7068 });
    (lm.map as THREE.Texture) = (this.mats.concrete.map as THREE.Texture).clone();
    (lm.map as THREE.Texture).repeat.set(900, 900); (lm.map as THREE.Texture).needsUpdate = true;
    const addLand = (x0: number, x1: number, z0: number, z1: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), lm);
      m.rotation.x = -Math.PI / 2; m.position.set((x0 + x1) / 2, -0.05, (z0 + z1) / 2); m.receiveShadow = true; this.root.add(m);
    };
    addLand(-6000, 6000, -6000, -HALF - R / 2);
    addLand(-6000, -HALF - R / 2, -HALF - R / 2, 680);
    addLand(1500, 6000, -HALF - R / 2, 680);
  }

  buildRoads() {
    const road = this.M("road"), mark = this.M("mark");
    const asph: RGB = [1, 1, 1], white: RGB = [1, 1, 1];
    const sideC: RGB = [0.5, 0.5, 0.5];
    for (const n of this.nodeList) {
      road.box(n.x - R / 2, n.x + R / 2, -4, 0, n.z - R / 2, n.z + R / 2, asph, { scale: 10, sideColor: sideC });
    }
    const crosswalk = (n: NavNode, dir: number) => {
      // dir 0 N,1 E,2 S,3 W : arm direction. stripes across the arm
      const dx = [0, 1, 0, -1][dir], dz = [-1, 0, 1, 0][dir];
      const d0 = R / 2 + 1.2, d1 = R / 2 + 4.2;
      for (let s = -R / 2 + 1.4; s <= R / 2 - 1.4; s += 1.25) {
        const px = dz !== 0 ? n.x + s : 0, pz = dx !== 0 ? n.z + s : 0;
        if (dx !== 0) {
          const xa = n.x + dx * d0, xb = n.x + dx * d1;
          mark.box(Math.min(xa, xb), Math.max(xa, xb), 0, 0.03, pz - 0.3, pz + 0.3, white, { scale: 100, sides: false });
        } else {
          const za = n.z + dz * d0, zb = n.z + dz * d1;
          mark.box(px - 0.3, px + 0.3, 0, 0.03, Math.min(za, zb), Math.max(za, zb), white, { scale: 100, sides: false });
        }
      }
      // stop line for cars approaching this node on this arm (left-hand traffic)
      const sd0 = R / 2 + 4.8, sd1 = sd0 + 0.6;
      if (dx !== 0) {
        const xa = n.x + dx * sd0, xb = n.x + dx * sd1;
        // approaching traffic heading -dx uses lane on its left: left of d=(-dx,0) is (0, +dx)
        const z0 = dx > 0 ? 0.3 : -R / 2 + 0.6, z1 = dx > 0 ? R / 2 - 0.6 : -0.3;
        mark.box(Math.min(xa, xb), Math.max(xa, xb), 0, 0.03, n.z + z0, n.z + z1, white, { scale: 100, sides: false });
      } else {
        const za = n.z + dz * sd0, zb = n.z + dz * sd1;
        // heading (0,-dz): left = (d.z, -d.x) = (-dz, 0)
        const x0 = dz > 0 ? -R / 2 + 0.6 : 0.3, x1 = dz > 0 ? -0.3 : R / 2 - 0.6;
        mark.box(n.x + x0, n.x + x1, 0, 0.03, Math.min(za, zb), Math.max(za, zb), white, { scale: 100, sides: false });
      }
    };
    for (const n of this.nodeList) {
      // East edge
      const e = n.nb[1];
      if (e) {
        const bridge = n.i === RIVER_COL && BRIDGE_ROWS.includes(n.k);
        const y0 = bridge ? -1.2 : -4;
        road.box(n.x + R / 2, e.x - R / 2, y0, 0, n.z - R / 2, n.z + R / 2, asph, { scale: 10, sideColor: sideC });
        // dashed centre line
        for (let x = n.x + R / 2 + 8; x < e.x - R / 2 - 8; x += 8) mark.box(x, x + 3.5, 0, 0.03, n.z - 0.15, n.z + 0.15, [1, 0.85, 0.2], { scale: 100, sides: false });
        if (bridge) this.bridgeDeck(n.x + R / 2, e.x - R / 2, n.z);
        if (n.signal) crosswalk(n, 1);
        if (e.signal) crosswalk(e, 3);
      }
      const s = n.nb[2];
      if (s) {
        if (n.i === 10 && n.k >= 16 && n.k <= 17) this.bridgeDeck(n.k === 16 ? n.z + R / 2 : n.z, n.k === 16 ? s.z : s.z - R / 2, n.x, true); // two spans, no gap at the middle
        {
          road.box(n.x - R / 2, n.x + R / 2, -4, 0, n.z + R / 2, s.z - R / 2, asph, { scale: 10, sideColor: sideC });
          for (let z = n.z + R / 2 + 8; z < s.z - R / 2 - 8; z += 8) mark.box(n.x - 0.15, n.x + 0.15, 0, 0.03, z, z + 3.5, [1, 0.85, 0.2], { scale: 100, sides: false });
        }
        if (n.signal) crosswalk(n, 2);
        if (s.signal) crosswalk(s, 0);
      }
    }
    // Scramble crossing diagonals
    const sc = this.scrambleNode;
    if (sc) {
      for (let a = -R / 2 + 2; a < R / 2 - 2; a += 2.4) {
        const w = 0.55;
        mark.quad([sc.x + a - w, 0.035, sc.z - R / 2 + 1], [sc.x + a + w, 0.035, sc.z - R / 2 + 1], [sc.x + a + w - 0, 0.035, sc.z + R / 2 - 1], [sc.x + a - w, 0.035, sc.z + R / 2 - 1], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], white);
        mark.quad([sc.x - R / 2 + 1, 0.035, sc.z + a - w], [sc.x - R / 2 + 1, 0.035, sc.z + a + w], [sc.x + R / 2 - 1, 0.035, sc.z + a + w], [sc.x + R / 2 - 1, 0.035, sc.z + a - w], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], white);
      }
    }
  }

  scatterManholes() {
    if (QUALITY[settings.quality].detail < 1) return;
    const rnd = mulberry32(88);
    for (const n of this.nodeList) {
      const e = n.nb[1], so = n.nb[2];
      if (e && rnd() < 0.5 && !(n.i === RIVER_COL && BRIDGE_ROWS.includes(n.k))) this.manholes.push({ x: n.x + P * (0.3 + rnd() * 0.4), z: n.z + (rnd() < 0.5 ? -3.4 : 3.4) });
      if (so && !(n.i === 10 && n.k >= 16) && rnd() < 0.5) this.manholes.push({ x: n.x + (rnd() < 0.5 ? -3.4 : 3.4), z: n.z + P * (0.3 + rnd() * 0.4) });
    }
  }

  bridgeDeck(x0: number, x1: number, z: number, northSouth = false) {
    // (x0..x1) is the run along the bridge and z its centre line; northSouth swaps the two axes
    const at = (a: number, y: number, c: number): [number, number, number] => (northSouth ? [c, y, a] : [a, y, c]);
    const box = (m: any, a0: number, a1: number, y0: number, y1: number, c0: number, c1: number, col: any) => (northSouth ? m.box(c0, c1, y0, y1, a0, a1, col) : m.box(a0, a1, y0, y1, c0, c1, col));
    this.surfaces.push(northSouth ? { x0: z - R / 2, x1: z + R / 2, z0: x0, z1: x1, axis: "none", h0: 0, h1: 0, hw: false } : { x0, x1, z0: z - R / 2, z1: z + R / 2, axis: "none", h0: 0, h1: 0, hw: false });
    const m = this.M("metal");
    const dark = hexRGB("#4a5560");
    for (const sgn of [-1, 1]) {
      const zc = z + sgn * (R / 2 - 0.3);
      box(m, x0, x1, 0, 1.15, zc - 0.25, zc + 0.25, dark);
      if (northSouth) this.addCollider(zc - 0.3, zc + 0.3, x0, x1, 0, 1.2, false, "rail");
      else this.addCollider(x0, x1, zc - 0.3, zc + 0.3, 0, 1.2, false, "rail");
      for (let x = x0 + 6; x < x1; x += 12) box(m, x - 0.2, x + 0.2, 1.15, 2.6, zc - 0.15, zc + 0.15, dark);
      box(m, x0, x1, 2.5, 2.7, zc - 0.1, zc + 0.1, hexRGB("#c0392b"));
    }
    for (let x = x0 + 12; x < x1 - 6; x += 24) box(m, x - 1.5, x + 1.5, -4, -1.2, z - 5, z + 5, hexRGB("#6a727a"));
    // steel arch trusses along the span
    const mid = (x0 + x1) / 2, span = x1 - x0;
    for (const sgn of [-1, 1]) {
      const zc = z + sgn * (R / 2 - 0.3);
      let prev: [number, number, number] | null = null;
      for (let s = 0; s <= 10; s++) {
        const t = s / 10, x = x0 + span * t, y = 1.2 + Math.sin(t * Math.PI) * 7;
        const p = at(x, y, zc);
        if (prev) m.beam(prev, p, 0.35, hexRGB("#cfd5da"));
        if (s > 0 && s < 10) m.beam(at(x, 1.2, zc), p, 0.14, hexRGB("#cfd5da"));
        prev = p;
      }
    }
    void mid;
  }

  // ---------- cells ----------
  buildCell(i: number, j: number) {
    const kind = districtAt(i, j);
    const def = DISTRICTS[kind];
    const x0 = lineX(i) + R / 2, x1 = lineX(i + 1) - R / 2, z0 = lineZ(j) + R / 2, z1 = lineZ(j + 1) - R / 2;
    const ck = this.chunkKey((x0 + x1) / 2, (z0 + z1) / 2);
    let slabMat = "slab_sidewalk", scale = 8;
    if (def.park) { slabMat = "slab_grass"; scale = 6; }
    else if (kind === "port" || kind === "tsukiji") { slabMat = "slab_concrete"; scale = 10; }
    else if (kind === "odaiba") { slabMat = "slab_concrete"; scale = 8; }
    const slab = this.M(slabMat);
    const tint: RGB = def.park ? [1, 1, 1] : [1, 1, 1];
    slab.box(x0, x1, -4, 0.15, z0, z1, tint, { scale, sideColor: [0.55, 0.55, 0.55] });
    if (QUALITY[settings.quality].detail >= 1) this.curbs(x0, x1, z0, z1);
    // special landmark cells take over
    const handled = buildSpecialCell(this, i, j, kind, { x0, x1, z0, z1, ck });
    if (handled === "full") { this.cellFurniture(i, j, kind, x0, x1, z0, z1, false); return; }
    const rnd = this.rnd;
    const lots = this.subdivide(x0 + SIDEWALK + 0.4, z0 + SIDEWALK + 0.4, x1 - SIDEWALK - 0.4, z1 - SIDEWALK - 0.4, def.lot[0], def.lot[1]);
    for (const lot of lots) {
      if (rnd() < (kind === "resi" ? 0.05 : 0.02)) continue; // gaps/parking
      this.addBuilding(lot, kind, def, { x0, x1, z0, z1 });
    }
    this.cellFurniture(i, j, kind, x0, x1, z0, z1, true);
  }

  /** chamfered granite kerb along the cell edge: flat top, 45° bevel, vertical face (no razor edge between sidewalk and road) */
  curbs(x0: number, x1: number, z0: number, z1: number) {
    const m = this.M("curb"), W = [1, 1, 1] as RGB, top = 0.2, lip = 0.12, bw = 0.42, ch = 0.08;
    const edge = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => {
      const P = (px: number, pz: number, o: number, y: number): [number, number, number] => [px + nx * o, y, pz + nz * o];
      const L = Math.hypot(bx - ax, bz - az) / 2;
      m.up(P(ax, az, -bw, top), P(bx, bz, -bw, top), P(bx, bz, -ch, top), P(ax, az, -ch, top), 2, W);
      m.facing(P(ax, az, -ch, top), P(bx, bz, -ch, top), P(bx, bz, 0.02, lip), P(ax, az, 0.02, lip), [nx * 0.707, 0.707, nz * 0.707], [0, 0, L, 0, L, 0.2, 0, 0.2], mul(W, 0.95));
      m.facing(P(ax, az, 0.02, lip), P(bx, bz, 0.02, lip), P(bx, bz, 0.02, 0), P(ax, az, 0.02, 0), [nx, 0, nz], [0, 0, L, 0, L, 0.1, 0, 0.1], mul(W, 0.8));
    };
    edge(x0, z0, x1, z0, 0, -1); edge(x0, z1, x1, z1, 0, 1); edge(x0, z0, x0, z1, -1, 0); edge(x1, z0, x1, z1, 1, 0);
  }

  subdivide(x0: number, z0: number, x1: number, z1: number, minL: number, maxL: number): number[][] {
    const w = x1 - x0, d = z1 - z0, rnd = this.rnd;
    if ((w <= maxL && d <= maxL) || (w < minL * 2 && d < minL * 2)) return [[x0, z0, x1, z1]];
    const splitX = w >= d;
    const len = splitX ? w : d;
    if (len < minL * 2) return [[x0, z0, x1, z1]];
    const t = 0.38 + rnd() * 0.24;
    let cut = len * t;
    cut = clamp(cut, minL, len - minL);
    if (splitX) return [...this.subdivide(x0, z0, x0 + cut, z1, minL, maxL), ...this.subdivide(x0 + cut, z0, x1, z1, minL, maxL)];
    return [...this.subdivide(x0, z0, x1, z0 + cut, minL, maxL), ...this.subdivide(x0, z0 + cut, x1, z1, minL, maxL)];
  }

  awning(m: Mesher, px: number, pz: number, nx: number, nz: number, w: number, y: number, d: number, c1: RGB, c2: RGB) {
    const tx = nz, tz = -nx, drop = 0.62, len = Math.hypot(d, drop);
    const P = (t: number, o: number, yy: number): [number, number, number] => [px + tx * t + nx * o, yy, pz + tz * t + nz * o];
    const stripes = Math.max(2, Math.round(w / 0.85)), nrm: [number, number, number] = [nx * drop / len, d / len, nz * drop / len];
    for (let s = 0; s < stripes; s++) {
      const a0 = (s / stripes) * w, a1 = ((s + 1) / stripes) * w;
      m.facing(P(a0, 0.06, y), P(a1, 0.06, y), P(a1, d, y - drop), P(a0, d, y - drop), nrm, [0, 0, 1, 0, 1, 1, 0, 1], s % 2 ? c1 : c2);
    }
    m.facing(P(0, d, y - drop), P(w, d, y - drop), P(w, d, y - drop - 0.3), P(0, d, y - drop - 0.3), [nx, 0, nz], [0, 0, 1, 0, 1, 1, 0, 1], c1);          // valance
    m.facing(P(0, 0.06, y - 0.04), P(w, 0.06, y - 0.04), P(w, d, y - drop - 0.04), P(0, d, y - drop - 0.04), [-nx * 0.2, -1, -nz * 0.2], [0, 0, 1, 0, 1, 1, 0, 1], mul(c1, 0.25)); // dark underside
    m.triFacing(P(0, 0.06, y), P(0, d, y - drop), P(0, 0.06, y - drop), [-tx, 0, -tz], mul(c1, 0.8));
    m.triFacing(P(w, 0.06, y), P(w, d, y - drop), P(w, 0.06, y - drop), [tx, 0, tz], mul(c1, 0.8));
    for (const t of [0.15, w - 0.15]) m.beam(P(t, 0.05, y - 0.05), P(t, d - 0.05, y - drop - 0.05), 0.05, [0.12, 0.12, 0.13]); // arms
  }

  addBuilding(lot: number[], kind: DKind, def: (typeof DISTRICTS)[DKind], slab: { x0: number; x1: number; z0: number; z1: number }) {
    const rnd = this.rnd, D = QUALITY[settings.quality].detail;
    const gap = kind === "resi" || kind === "asakusa" || kind === "harajuku" ? 0.5 + rnd() * 1.2 : rnd() * 0.5;
    const x0 = lot[0] + gap, z0 = lot[1] + gap, x1 = lot[2] - gap, z1 = lot[3] - gap;
    if (x1 - x0 < 5 || z1 - z0 < 5) return;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const ck = this.chunkKey(cx, cz);
    const [hmin, hmax] = def.h;
    let h = hmin + (hmax - hmin) * Math.pow(rnd(), kind === "shinjuku" || kind === "roppongi" ? 1.1 : 1.8);
    h = Math.round(h / 3.5) * 3.5;
    const style = def.styles[Math.floor(rnd() * def.styles.length)];
    const hue = rnd(), tintBase = 0.82 + rnd() * 0.25;
    const tint: RGB = style === 5 ? [0.9, 0.95, 1.1] : [tintBase * (0.95 + hue * 0.1), tintBase * (0.96 + (1 - hue) * 0.08), tintBase];
    // every building picks a random window-column/floor offset into the shared facade tile → no two towers repeat the same window grid
    const uvOff: [number, number] = [Math.floor(rnd() * 8) / 8, Math.floor(rnd() * 8) / 8];
    const f = this.M(`${ck}:f${style}`), roof = this.M(`${ck}:roof`), props = this.M(`${ck}:props`), skirtM = this.M(`${ck}:skirt`);
    const roofC = hexRGB(["#6e7278", "#7a7468", "#5d6a74", "#807a72"][Math.floor(rnd() * 4)]);
    const parC = mul(roofC, 1.22);
    const low = h <= 16 && (kind === "resi" || kind === "asakusa" || kind === "harajuku" || kind === "sumida");
    const bev = Math.min(1.1, 0.3 + rnd() * 0.7) * (low ? 0.55 : 1);
    type Tier = { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number };
    const tiers: Tier[] = [];
    const inset = (t: Tier, k: number, y0: number, y1: number): Tier => { const ix = (t.x1 - t.x0) * k * (0.6 + rnd() * 0.8), iz = (t.z1 - t.z0) * k * (0.6 + rnd() * 0.8); return { x0: t.x0 + ix, x1: t.x1 - ix, z0: t.z0 + iz, z1: t.z1 - iz, y0, y1 }; };
    const base: Tier = { x0, x1, z0, z1, y0: 0, y1: h };
    if (h > 45 && rnd() < 0.55) { // podium + tower (+ crown setback on supertalls)
      const ph = Math.min(h * 0.25, 18);
      tiers.push({ ...base, y1: ph });
      const tw = inset(base, 0.16, ph, h);
      if (h > 95 && rnd() < 0.65) { const mid = ph + (h - ph) * (0.55 + rnd() * 0.15); tiers.push({ ...tw, y1: mid }); tiers.push(inset(tw, 0.12, mid, h)); } else tiers.push(tw);
    } else if (h > 26 && rnd() < 0.38) { // stepped block with a setback terrace
      const hs = Math.max(10.5, Math.round((h * (0.55 + rnd() * 0.2)) / 3.5) * 3.5);
      tiers.push({ ...base, y1: hs }); tiers.push(inset(base, 0.1, hs, h));
    } else tiers.push(base);
    const gable = low && rnd() < 0.6;
    const top = tiers[tiers.length - 1];
    let ledgeMax = tiers[0].y1 - 3;
    tiers.forEach((t, ti) => {
      const last = ti === tiers.length - 1;
      f.bevelBox(t.x0, t.x1, t.y0, t.y1, t.z0, t.z1, ti > 0 ? mul(tint, 0.95) : tint, { mode: "facade", top: false, ao: t.y0 < 2, uvOff, c: bev });
      if (last && gable) {
        const ridgeX = (t.x1 - t.x0) > (t.z1 - t.z0);
        roof.gable(t.x0, t.x1, t.z0, t.z1, t.y1, 2.2 + rnd() * 1.5, ridgeX, hexRGB(["#3a4658", "#4a3a3a", "#2e3a40", "#5a4a40"][Math.floor(rnd() * 4)]), 0.55);
      } else {
        roof.box(t.x0, t.x1, t.y1, t.y1 + 0.5, t.z0, t.z1, roofC, { scale: 6 });
        if (D >= 1) { // parapet lip — breaks the razor-sharp roof edge
          const pw = 0.3, ph2 = 0.8, y = t.y1 + 0.5;
          roof.box(t.x0, t.x1, y, y + ph2, t.z0, t.z0 + pw, parC, { scale: 3 }); roof.box(t.x0, t.x1, y, y + ph2, t.z1 - pw, t.z1, parC, { scale: 3 });
          roof.box(t.x0, t.x0 + pw, y, y + ph2, t.z0 + pw, t.z1 - pw, parC, { scale: 3 }); roof.box(t.x1 - pw, t.x1, y, y + ph2, t.z0 + pw, t.z1 - pw, parC, { scale: 3 });
        }
        if (D >= 2 && t.y1 > 12) roof.box(t.x0 - 0.28, t.x1 + 0.28, t.y1 - 0.55, t.y1 + 0.02, t.z0 - 0.28, t.z1 + 0.28, mul(tint, 1.1), { scale: 6, top: false }); // cornice
      }
      this.addCollider(t.x0, t.x1, t.z0, t.z1, t.y0, t.y1 + (gable && last ? 3 : 0.6), true, "bld");
    });
    const h0 = top.y1;
    // contact AO skirt hugging the footprint on the sidewalk
    skirtM.skirt(x0, x1, z0, z1, 0.165, 1.9, 1);
    const faces = [
      { n: [0, 1], near: slab.z1 - z1 < 6, len: x1 - x0, wall: z1 }, // +z
      { n: [0, -1], near: z0 - slab.z0 < 6, len: x1 - x0, wall: z0 }, // -z
      { n: [1, 0], near: slab.x1 - x1 < 6, len: z1 - z0, wall: x1 }, // +x
      { n: [-1, 0], near: x0 - slab.x0 < 6, len: z1 - z0, wall: x0 }, // -x
    ];
    const pointOn = (fc: (typeof faces)[0], p: number): [number, number] => { const [nx, nz] = fc.n; return nz === 1 ? [x0 + p, z1] : nz === -1 ? [x1 - p, z0] : nx === 1 ? [x1, z1 - p] : [x0, z0 + p]; };
    // ---- street-level facade detail: ledges, AC units, drain pipes, awnings ----
    if (D >= 1 && h >= 7) {
      for (const fc of faces) {
        if (!fc.near || fc.len < 7) continue;
        const [nx, nz] = fc.n;
        // outdoor AC condensers hanging off the wall
        const nAC = Math.floor(rnd() * (fc.len / 7) * (kind === "resi" ? 1.6 : 1.1));
        for (let a = 0; a < nAC && this.acUnits.length < 7000; a++) {
          const fl = 1 + Math.floor(rnd() * Math.max(1, Math.min(ledgeMax, 24) / 3.5 - 1)), [px, pz] = pointOn(fc, 1.2 + rnd() * (fc.len - 2.4));
          this.acUnits.push({ x: px + nx * 0.04, y: fl * 3.5 + 0.9, z: pz + nz * 0.04, rot: Math.atan2(nx, nz), c: 0.8 + rnd() * 0.3 });
        }
        // vertical drain pipe + gas meter box
        if (rnd() < 0.4) {
          const [px, pz] = pointOn(fc, rnd() < 0.5 ? 0.5 : fc.len - 0.5), pc = hexRGB(["#8c9096", "#6f6a62", "#a7a49a"][Math.floor(rnd() * 3)]);
          props.box(px + nx * 0.07 - 0.07, px + nx * 0.07 + 0.07, 0.1, Math.min(tiers[0].y1, h) - 0.4, pz + nz * 0.07 - 0.07, pz + nz * 0.07 + 0.07, pc, { scale: 2 });
          if (rnd() < 0.5) { const [mx, mz] = pointOn(fc, 1.3 + rnd() * 2); props.box(mx + nx * 0.14 - 0.3 * (nz !== 0 ? 1 : 0.25), mx + nx * 0.14 + 0.3 * (nz !== 0 ? 1 : 0.25), 0.9, 1.7, mz + nz * 0.14 - 0.3 * (nx !== 0 ? 1 : 0.25), mz + nz * 0.14 + 0.3 * (nx !== 0 ? 1 : 0.25), hexRGB("#9ea39e"), { scale: 2 }); }
        }
        // shop awning over the entrance
        if (def.neon > 0.25 && rnd() < 0.55 && fc.len > 9) {
          const w = Math.min(fc.len - 3, 4 + rnd() * 6), [px, pz] = pointOn(fc, 1.2 + rnd() * Math.max(0.1, fc.len - w - 2.4));
          const palette = [["#c0392b", "#f4efe6"], ["#1f4e8c", "#f4efe6"], ["#2e7d4f", "#efe8d6"], ["#2a2a30", "#d9a441"], ["#7a1f4b", "#f0d9e6"]][Math.floor(rnd() * 5)];
          // awning extends along the tangent; start so it stays within the facade
          const tdir: [number, number] = [nz, -nx], startShift = (nz === 1 || nx === -1) ? 0 : 0;
          void tdir; void startShift;
          this.awning(props, px, pz, nx, nz, w, 3.35, 1.45, hexRGB(palette[0]), hexRGB(palette[1]));
        }
      }
      if (D >= 2) { // projecting floor ledges on the street-facing sides
        for (const fc of faces) {
          if (!fc.near || fc.len < 7) continue;
          for (let yl = 10.5; yl < ledgeMax; yl += 10.5) {
            if (rnd() < 0.2) continue;
            const L = mul(tint, 1.04);
            if (fc.n[1] === 1) roof.box(x0 - 0.05, x1 + 0.05, yl, yl + 0.3, z1, z1 + 0.32, L, { scale: 4 }); else if (fc.n[1] === -1) roof.box(x0 - 0.05, x1 + 0.05, yl, yl + 0.3, z0 - 0.32, z0, L, { scale: 4 });
            else if (fc.n[0] === 1) roof.box(x1, x1 + 0.32, yl, yl + 0.3, z0 - 0.05, z1 + 0.05, L, { scale: 4 }); else roof.box(x0 - 0.32, x0, yl, yl + 0.3, z0 - 0.05, z1 + 0.05, L, { scale: 4 });
          }
        }
      }
    }
    // ---- rooftop clutter: HVAC + fans, exhaust stacks, stair penthouses, dishes, conduits, tanks, railings ----
    if (!(gable)) {
      const ry = h0 + 0.5, rx0 = top.x0 + 1.3, rx1 = top.x1 - 1.3, rz0 = top.z0 + 1.3, rz1 = top.z1 - 1.3;
      if (rx1 - rx0 > 4 && rz1 - rz0 > 4) {
        const nC = 1 + Math.floor(rnd() * 3) + (D >= 2 ? 2 : 0);
        const dark = hexRGB("#2b2e33"), greys = ["#b9bec4", "#9aa0a6", "#c8c2b4", "#8f979e"];
        for (let k = 0; k < nC; k++) {
          const r = rnd(), w = 1.3 + rnd() * 2.4, d = 1.2 + rnd() * 2.2, hh = 0.9 + rnd() * 1.4;
          const px = rx0 + rnd() * Math.max(0.1, rx1 - rx0 - w), pz = rz0 + rnd() * Math.max(0.1, rz1 - rz0 - d), gc = hexRGB(greys[k % 4]);
          if (r < 0.32) { // mechanical box with twin fans + louvres
            props.box(px, px + w, ry, ry + hh, pz, pz + d, gc, { scale: 2 });
            props.box(px, px + w, ry + hh, ry + hh + 0.07, pz - 0.05, pz + d + 0.05, mul(gc, 1.1), { scale: 2 });
            for (const q of [0.28, 0.72]) { props.cyl(px + w * q, pz + d / 2, 0.46, 0.46, ry + hh + 0.07, ry + hh + 0.14, dark, 10); props.cyl(px + w * q, pz + d / 2, 0.08, 0.08, ry + hh + 0.14, ry + hh + 0.22, mul(dark, 1.8), 6); }
            for (let l = 0; l < 4; l++) props.box(px - 0.02, px + w + 0.02, ry + 0.2 + l * (hh - 0.3) / 4, ry + 0.26 + l * (hh - 0.3) / 4, pz + d, pz + d + 0.04, mul(gc, 0.6), { scale: 2, top: false });
          } else if (r < 0.5) { // exhaust stack with rain cap
            props.cyl(px, pz, 0.24, 0.2, ry, ry + 2.1 + rnd() * 1.2, hexRGB("#a8adb3"), 8, false);
            props.cyl(px, pz, 0.38, 0.05, ry + 2.7, ry + 2.95, hexRGB("#8c9298"), 8);
          } else if (r < 0.66 && h0 > 14) { // stair penthouse with door and overhanging roof
            const sw = 2.4 + rnd(), sd = 2.2 + rnd(), sh = 2.7;
            props.bevelBox(px, px + sw, ry, ry + sh, pz, pz + sd, mul(tint, 0.92), { scale: 3, c: 0.12 });
            props.box(px - 0.2, px + sw + 0.2, ry + sh, ry + sh + 0.22, pz - 0.2, pz + sd + 0.2, parC, { scale: 3 });
            props.box(px + sw * 0.35, px + sw * 0.35 + 0.95, ry, ry + 2.05, pz + sd, pz + sd + 0.05, hexRGB("#4a4f55"), { scale: 1, top: false });
          } else if (r < 0.8) { // rack of split units
            for (let u = 0; u < 3; u++) { const ux = px + u * 1.15; props.box(ux, ux + 1.0, ry + 0.3, ry + 1.2, pz, pz + 0.7, hexRGB("#d4d6d2"), { scale: 2 }); props.cyl(ux + 0.5, pz + 0.35, 0.3, 0.3, ry + 1.2, ry + 1.26, dark, 8); props.box(ux + 0.1, ux + 0.2, ry, ry + 0.3, pz + 0.1, pz + 0.2, dark, { scale: 1 }); props.box(ux + 0.8, ux + 0.9, ry, ry + 0.3, pz + 0.1, pz + 0.2, dark, { scale: 1 }); }
          } else if (r < 0.9) { // satellite dish on a pole
            props.cyl(px, pz, 0.06, 0.06, ry, ry + 1.4, hexRGB("#7b8088"), 5, false);
            props.cyl(px, pz, 0.1, 0.62, ry + 1.4, ry + 1.7, hexRGB("#e2e4e6"), 10, true);
          } else { // conduit run on stands
            const len = 3 + rnd() * 5;
            props.box(px, px + len, ry + 0.45, ry + 0.58, pz, pz + 0.13, hexRGB("#a3a6a2"), { scale: 2 });
            for (let sx = 0; sx <= len; sx += 1.8) props.box(px + sx, px + sx + 0.1, ry, ry + 0.45, pz, pz + 0.1, hexRGB("#555a60"), { scale: 1 });
          }
        }
        if (h0 > 20 && rnd() < 0.55) { // water tank on a steel stand with hoops + ladder
          const px = rx0 + rnd() * (rx1 - rx0), pz = rz0 + rnd() * (rz1 - rz0);
          for (const [ox, oz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) props.box(px + ox - 0.08, px + ox + 0.08, ry, ry + 1.9, pz + oz - 0.08, pz + oz + 0.08, hexRGB("#555"), { scale: 2 });
          props.cyl(px, pz, 1.4, 1.4, ry + 1.9, ry + 4.5, hexRGB("#8a6a4a"), 12);
          for (const hy of [2.5, 3.2, 3.9]) props.cyl(px, pz, 1.46, 1.46, ry + hy, ry + hy + 0.07, hexRGB("#3b3f45"), 12, false);
          props.cyl(px, pz, 1.5, 0.3, ry + 4.5, ry + 5.1, hexRGB("#6f5238"), 12);
          props.box(px + 1.45, px + 1.52, ry, ry + 4.4, pz - 0.25, pz - 0.2, hexRGB("#777"), { scale: 1 }); props.box(px + 1.45, px + 1.52, ry, ry + 4.4, pz + 0.2, pz + 0.25, hexRGB("#777"), { scale: 1 });
        }
        if (D >= 2 && rnd() < 0.4) { // safety railing along the front edges
          const rc = hexRGB("#c9cdd2");
          for (const side of [0, 1]) {
            const len = side ? top.z1 - top.z0 - 2.6 : top.x1 - top.x0 - 2.6, ox = side ? top.x1 - 1.0 : top.x0 + 1.3, oz = side ? top.z0 + 1.3 : top.z1 - 1.0;
            for (let t = 0; t <= len; t += 3) { const ppx = side ? ox : ox + t, ppz = side ? oz + t : oz; props.box(ppx - 0.025, ppx + 0.025, ry, ry + 1.0, ppz - 0.025, ppz + 0.025, rc, { scale: 1 }); }
            if (side) { props.box(ox - 0.02, ox + 0.02, ry + 1.0, ry + 1.04, oz, oz + len, rc, { scale: 1 }); props.box(ox - 0.02, ox + 0.02, ry + 0.5, ry + 0.53, oz, oz + len, rc, { scale: 1 }); }
            else { props.box(ox, ox + len, ry + 1.0, ry + 1.04, oz - 0.02, oz + 0.02, rc, { scale: 1 }); props.box(ox, ox + len, ry + 0.5, ry + 0.53, oz - 0.02, oz + 0.02, rc, { scale: 1 }); }
          }
        }
      }
      if (h0 > 60 && rnd() < 0.7) {
        const px = (top.x0 + top.x1) / 2, pz = (top.z0 + top.z1) / 2;
        props.cyl(px, pz, 0.25, 0.1, h0 + 0.6, h0 + 0.6 + 10 + rnd() * 18, hexRGB("#bfc4c9"), 5);
        this.beacons.push([px, h0 + 0.6 + 12 + 6, pz]);
      } else if (h0 > 30 && rnd() < 0.5) {
        const px = (top.x0 + top.x1) / 2, pz = (top.z0 + top.z1) / 2;
        props.cyl(px, pz, 0.15, 0.08, h0 + 0.6, h0 + 8, hexRGB("#bfc4c9"), 4);
        if (h0 > 40) this.beacons.push([px, h0 + 8, pz]);
      }
    }
    // ---- street-facing signage ----
    const neon = def.neon;
    if (neon > 0 && h >= 6) {
      const sg = this.M(`${ck}:sign`);
      for (const fc of faces) {
        const [nx, nz] = fc.n;
        if (!fc.near || fc.len < 8 || rnd() > neon + 0.1) continue;
        let p = 2 + rnd() * 3;
        while (p < fc.len - 2) {
          let px: number, pz: number;
          if (nz === 1) { px = x0 + p; pz = z1; } else if (nz === -1) { px = x1 - p; pz = z0; } else if (nx === 1) { px = x1; pz = z1 - p; } else { px = x0; pz = z0 + p; }
          if (rnd() < 0.55) this.addVertSign(sg, px, pz, nx, nz, 3.0 + rnd() * 0.8, Math.min(6.4, h * 0.6));
          else this.addHorizSign(sg, px, pz, nx, nz, 3.0 + rnd() * 0.5, 6);
          if (h > 18 && rnd() < 0.5) this.addHorizSign(sg, px, pz, nx, nz, 8 + rnd() * Math.min(10, h - 12), 5);
          p += 6 + rnd() * 8;
        }
        if ((kind === "shibuya" || kind === "akiba" || kind === "shinjuku" || kind === "ginza") && h > 24 && rnd() < 0.22 && fc.len > 14) {
          const sw = 13, sh = 7.3, y0 = Math.min(h - sh - 2, 10 + rnd() * 8);
          const t = 0.6;
          const cxp = nz === 1 || nz === -1 ? (x0 + x1) / 2 : fc.wall + nx * t, czp = nx === 1 || nx === -1 ? (z0 + z1) / 2 : fc.wall + nz * t;
          this.addLed(cxp, czp, nx, nz, y0, sw, sh);
        }
      }
      if (h > 28 && rnd() < neon * 0.5) {
        const sg2 = this.M(`${ck}:sign`);
        const f2 = faces.find((fc) => fc.near);
        if (f2) {
          const [nx, nz] = f2.n;
          const px = nz !== 0 ? cx : f2.wall + nx * 0.3, pz = nx !== 0 ? cz : f2.wall + nz * 0.3;
          const uv = this.atlas.horiz[Math.floor(rnd() * 16)];
          const w = Math.min(14, f2.len - 2), hh = w / 4;
          const tx = nz, tz = -nx, y0 = h + 0.8;
          const a: [number, number, number] = [px - tx * w / 2, y0, pz - tz * w / 2], b: [number, number, number] = [px + tx * w / 2, y0, pz + tz * w / 2];
          sg2.quad(a, b, [b[0], y0 + hh, b[2]], [a[0], y0 + hh, a[2]], [nx, 0, nz], [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]], [1, 1, 1]);
          for (const q of [-0.35, 0.35]) props.box(px + tx * w * q - 0.12, px + tx * w * q + 0.12, h + 0.6, y0, pz + tz * w * q - 0.12, pz + tz * w * q + 0.12, hexRGB("#3a3d42"), { scale: 2 });
        }
      }
    }
  }

  addVertSign(m: Mesher, px: number, pz: number, nx: number, nz: number, y0: number, hgt: number) {
    const uv = this.atlas.vert[Math.floor(this.rnd() * 16)];
    const w = 1.5, depth = 0.15;
    const ax = px + nx * depth, az = pz + nz * depth, bx = ax + nx * w, bz = az + nz * w;
    const y1 = y0 + Math.max(3, hgt);
    m.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [-nz, 0, nx], [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]], [1, 1, 1]);
  }
  addHorizSign(m: Mesher, px: number, pz: number, nx: number, nz: number, y0: number, w: number) {
    const uv = this.atlas.horiz[Math.floor(this.rnd() * 16)];
    const tx = nz, tz = -nx, off = 0.14, h = w / 4;
    const ax = px + nx * off, az = pz + nz * off;
    m.quad([ax, y0, az], [ax + tx * w, y0, az + tz * w], [ax + tx * w, y0 + h, az + tz * w], [ax, y0 + h, az], [nx, 0, nz], [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]], [1, 1, 1]);
  }
  addLed(cx: number, cz: number, nx: number, nz: number, y0: number, w: number, h: number) {
    const m = this.M("led");
    const tx = nz, tz = -nx;
    const a: [number, number, number] = [cx - tx * w / 2, y0, cz - tz * w / 2], b: [number, number, number] = [cx + tx * w / 2, y0, cz + tz * w / 2];
    m.quad(a, b, [b[0], y0 + h, b[2]], [a[0], y0 + h, a[2]], [nx, 0, nz], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1]);
  }

  cellFurniture(i: number, j: number, kind: DKind, x0: number, x1: number, z0: number, z1: number, buildings: boolean) {
    const rnd = this.rnd;
    const def = DISTRICTS[kind];
    // street lamps along the sidewalks, staggered
    const lampAt = (x: number, z: number, rot: number) => {
      this.lamps.push({ x, z, rot });
      this.blobs.push({ x, z, s: 1.5 });
      this.addCollider(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 0, 8, false, "lamp");
    };
    const o = 1.0;
    const phase = (i + j) % 2;
    for (let t = 0.25 + phase * 0.25; t < 1; t += 0.5) {
      lampAt(x0 + (x1 - x0) * t, z0 + o, Math.PI / 2 * 3); // north side, arm points -z (toward road)
      lampAt(x0 + (x1 - x0) * (1 - t), z1 - o, Math.PI / 2);
      lampAt(x0 + o, z0 + (z1 - z0) * (1 - t), 0);
      lampAt(x1 - o, z0 + (z1 - z0) * t, Math.PI);
    }
    // bollards guarding the sidewalk corners
    if (QUALITY[settings.quality].detail >= 1) {
      for (const [cx2, cz2, ix, iz] of [[x0, z0, 1, 1], [x1, z0, -1, 1], [x0, z1, 1, -1], [x1, z1, -1, -1]] as number[][]) {
        for (const [dx, dz] of [[0.55, 0.55], [0.55 + 1.9, 0.55], [0.55, 0.55 + 1.9]]) {
          const bx = cx2 + ix * dx, bz = cz2 + iz * dz;
          this.bollards.push({ x: bx, z: bz }); this.blobs.push({ x: bx, z: bz, s: 0.7 });
          this.addCollider(bx - 0.14, bx + 0.14, bz - 0.14, bz + 0.14, 0, 1, false, "bollard");
        }
      }
    }
    // overhead utility poles + sagging cables (very Tokyo) in low-rise districts
    if (kind === "resi" || kind === "asakusa" || kind === "harajuku" || kind === "sumida" || kind === "ueno") {
      const pm = this.M(`${this.chunkKey((x0 + x1) / 2, (z0 + z1) / 2)}:props`);
      const wood = hexRGB("#4d4238"), steel = hexRGB("#6b7178"), cable = hexRGB("#17181b");
      const run = (pts: [number, number][], alongX: boolean) => {
        for (const [px, pz] of pts) {
          pm.cyl(px, pz, 0.17, 0.12, 0, 9.6, wood, 6, false); this.blobs.push({ x: px, z: pz, s: 1.6 });
          if (alongX) pm.box(px - 0.08, px + 0.08, 8.5, 8.65, pz - 1.0, pz + 1.0, wood, { scale: 2 }); else pm.box(px - 1.0, px + 1.0, 8.5, 8.65, pz - 0.08, pz + 0.08, wood, { scale: 2 });
          if (this.rnd() < 0.4) pm.cyl(px + (alongX ? 0 : 0.55), pz + (alongX ? 0.55 : 0), 0.32, 0.32, 6.4, 7.5, steel, 8);
          this.addCollider(px - 0.2, px + 0.2, pz - 0.2, pz + 0.2, 0, 9.6, false, "pole");
        }
        for (let k = 0; k < pts.length - 1; k++) {
          const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
          for (const [dy, off] of [[8.55, -0.95], [8.55, 0], [8.55, 0.95], [7.3, 0.3]] as [number, number][]) {
            let prev: [number, number, number] | null = null;
            for (let q = 0; q <= 5; q++) {
              const t = q / 5, sag = 0.7 * 4 * t * (1 - t);
              const cur: [number, number, number] = [ax + (bx - ax) * t + (alongX ? 0 : off), dy - sag, az + (bz - az) * t + (alongX ? off : 0)];
              if (prev) pm.beam(prev, cur, 0.045, cable);
              prev = cur;
            }
          }
        }
      };
      const nth: [number, number][] = [], wst: [number, number][] = [];
      for (let x = x0 + 10; x < x1 - 6; x += 31) nth.push([x, z0 + 2.4]);
      for (let z = z0 + 10; z < z1 - 6; z += 31) wst.push([x0 + 2.4, z]);
      if (nth.length > 1) run(nth, true);
      if (wst.length > 1) run(wst, false);
    }
    // trees
    const treeN = def.park ? 0 : kind === "resi" || kind === "ginza" || kind === "harajuku" || kind === "marunouchi" || kind === "ueno" ? 10 : 3;
    for (let k = 0; k < treeN; k++) {
      const side = Math.floor(rnd() * 4), t = 0.08 + rnd() * 0.84;
      const px = side === 0 ? x0 + (x1 - x0) * t : side === 1 ? x0 + (x1 - x0) * t : side === 2 ? x0 + 1.4 : x1 - 1.4;
      const pz = side === 0 ? z0 + 1.4 : side === 1 ? z1 - 1.4 : z0 + (z1 - z0) * t;
      this.addTree(px, pz, 0.8 + rnd() * 0.5, kind === "ginza" || kind === "ueno" ? 1 : 0);
    }
    // vending machines
    const vn = def.neon > 0.3 ? 3 : kind === "resi" ? 2 : 1;
    for (let k = 0; k < vn; k++) {
      const side = Math.floor(rnd() * 4), t = 0.1 + rnd() * 0.8;
      const inset = SIDEWALK - 0.8;
      let px: number, pz: number, rot: number;
      if (side === 0) { px = x0 + (x1 - x0) * t; pz = z0 + inset; rot = Math.PI; }
      else if (side === 1) { px = x0 + (x1 - x0) * t; pz = z1 - inset; rot = 0; }
      else if (side === 2) { px = x0 + inset; pz = z0 + (z1 - z0) * t; rot = -Math.PI / 2; }
      else { px = x1 - inset; pz = z0 + (z1 - z0) * t; rot = Math.PI / 2; }
      // vending machine faces the road (away from building). rot = yaw so +z local points toward the road
      // north side: road is -z → local +z should map to -z → yaw = PI
      this.vending.push({ x: px, z: pz, rot, col: Math.floor(rnd() * 4) }); this.blobs.push({ x: px, z: pz, s: 1.7 });
      this.addCollider(px - 0.45, px + 0.45, pz - 0.45, pz + 0.45, 0, 1.9, false, "vend");
    }
    void buildings;
  }

  addTree(x: number, z: number, s: number, t: number) {
    const cols = t === 1 ? [0xf2a8c4, 0xf7b8cf, 0xe88fb4] : [0x2f6b2f, 0x3a7a35, 0x4a8a3a, 0x2a5a30, 0x6a8a30];
    this.trees.push({ x, z, s, c: cols[Math.floor(this.rnd() * cols.length)], t });
    this.blobs.push({ x, z, s: 3.4 * s });
    this.addCollider(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 0, 4, false, "tree");
  }

  // ---------- ped graph ----------
  buildPedGraph() {
    const o = R / 2 + 1.6;
    const add = (i: number, j: number, c: number) => {
      const x = c === 0 || c === 2 ? lineX(i) + o : lineX(i + 1) - o;
      const z = c === 0 || c === 1 ? lineZ(j) + o : lineZ(j + 1) - o;
      const id = this.pedNodes.length;
      this.pedNodes.push({ id, x, z, links: [], cross: [], i, j });
      this.pedKey.set((i * 32 + j) * 4 + c, id);
      return id;
    };
    // corner order: 0 NW, 1 NE, 2 SW, 3 SE
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (cellLand(i, j)) for (let c = 0; c < 4; c++) add(i, j, c);
    const get = (i: number, j: number, c: number) => this.pedKey.get((i * 32 + j) * 4 + c);
    const link = (a: number | undefined, b: number | undefined, cross: boolean) => {
      if (a === undefined || b === undefined) return;
      this.pedNodes[a].links.push(b); this.pedNodes[a].cross.push(cross);
      this.pedNodes[b].links.push(a); this.pedNodes[b].cross.push(cross);
    };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!cellLand(i, j)) continue;
      link(get(i, j, 0), get(i, j, 1), false); link(get(i, j, 1), get(i, j, 3), false);
      link(get(i, j, 3), get(i, j, 2), false); link(get(i, j, 2), get(i, j, 0), false);
      if (cellLand(i + 1, j)) { // cross the vertical road
        const na = this.nodeAt(i + 1, j), nb = this.nodeAt(i + 1, j + 1);
        if (na) link(get(i, j, 1), get(i + 1, j, 0), true);
        if (nb) link(get(i, j, 3), get(i + 1, j, 2), true);
      }
      if (cellLand(i, j + 1)) {
        link(get(i, j, 2), get(i, j + 1, 0), true);
        link(get(i, j, 3), get(i, j + 1, 1), true);
      }
    }
    // scramble diagonals at the big intersections
    for (const [ni, nk] of [[4, 10], [4, 5], [11, 2], [3, 9]] as [number, number][]) {
      link(get(ni - 1, nk - 1, 3), get(ni, nk, 0), true);
      link(get(ni, nk - 1, 2), get(ni - 1, nk, 1), true);
    }
  }

  // ---------- points of interest ----------
  buildPlaces() {
    const A = this.addPlace.bind(this);
    A("safe_ren", "safehouse", "Ren's Apartment", 4, 12, "N", 0.3, 3, { char: "ren" });
    A("safe_goro", "safehouse", "Goro's Dojo", 13, 3, "S", 0.45, 3, { char: "goro" });
    A("safe_mika", "safehouse", "Mika's Loft", 10, 2, "W", 0.5, 3, { char: "mika" });
    A("gun1", "gunshop", "Ironwood Arms – Shinjuku", 2, 4, "S", 0.25);
    A("gun2", "gunshop", "Ironwood Arms – Ginza", 11, 8, "N", 0.5);
    A("gun3", "gunshop", "Ironwood Arms – Sumida", 17, 6, "W", 0.4);
    A("gun4", "gunshop", "Ironwood Arms – Setagaya", 5, 13, "N", 0.6);
    const kon: [number, number, "N" | "S" | "E" | "W", number][] = [[3, 9, "E", 0.6], [10, 2, "N", 0.3], [13, 8, "W", 0.25], [1, 4, "E", 0.5], [17, 10, "N", 0.5], [8, 12, "S", 0.7], [12, 8, "S", 0.5], [6, 5, "W", 0.5]];
    kon.forEach(([i, j, s, t], n) => A("kon" + n, "konbini", "Mini-Lantern 24", i, j, s, t));
    A("hosp1", "hospital", "St. Luka Hospital", 6, 5, "N", 0.5);
    A("hosp2", "hospital", "Sumida General", 17, 8, "S", 0.5);
    A("hosp3", "hospital", "Minato Medical", 3, 14, "N", 0.5);
    A("hosp4", "hospital", "Odaiba Clinic", 9, 18, "S", 0.2);
    A("pol1", "police", "Shinjuku Police Station", 4, 6, "S", 0.5);
    A("pol2", "police", "Marunouchi Police HQ", 11, 6, "S", 0.5);
    A("pol3", "police", "Shibuya Koban", 4, 8, "N", 0.3);
    A("pol4", "police", "Sumida Police", 17, 3, "S", 0.2);
    A("paint1", "paint", "Quick Paint Studio", 6, 12, "E", 0.5);
    A("paint2", "paint", "Quick Paint Studio", 14, 2, "W", 0.3);
    A("paint3", "paint", "Quick Paint Studio", 17, 9, "W", 0.7);
    A("tailor1", "tailor", "Boutique Kuro", 0, 10, "E", 0.5);
    A("tailor2", "tailor", "Ginza Tailors", 12, 7, "E", 0.5);
    A("arc1", "arcade", "Game Center Starfall", 10, 2, "S", 0.6);
    A("arc2", "arcade", "Game Center Starfall", 3, 10, "S", 0.4);
    A("pachi1", "pachinko", "Golden Dragon Pachinko", 3, 5, "W", 0.4);
    A("pachi2", "pachinko", "Lucky 777 Pachinko", 14, 3, "N", 0.5);
    A("cab", "taxi", "Tokyo Cab Depot", 11, 5, "N", 0.5);
    A("heli", "heliport", "Odaiba Heliport", 10, 19, "W", 0.5);
    A("marina", "marina", "Odaiba Marina", 8, 18, "N", 0.5);
  }

  // ---------- final meshes ----------
  finalize() {
    const matFor = (key: string): THREE.Material => {
      const base = key.includes(":") ? key.split(":")[1] : key;
      if (base.startsWith("f") && this.mats[base]) return this.mats[base];
      if (base === "moat") return this.mats.moat;
      if (base === "roof") return this.mats.roof;
      if (base === "props") return this.mats.props;
      if (base === "sign") return this.mats.sign;
      if (base === "road") return this.mats.road;
      if (base === "mark") return this.mats.mark;
      if (base === "slab_sidewalk") return this.mats.sidewalk;
      if (base === "slab_grass") return this.mats.grass;
      if (base === "slab_concrete") return this.mats.concrete;
      if (base === "slab_sand") return this.mats.sand;
      if (base === "led") return this.mats.led;
      if (base === "skirt") return this.mats.skirt;
      if (base === "curb") return this.mats.curb;
      if (base === "metal") return this.mats.metal;
      if (base === "emi") return this.mats.propsEmi;
      if (base === "glass") return this.mats.glass;
      return this.mats.props;
    };
    for (const [key, m] of this.meshers) {
      if (m.empty) continue;
      const geo = m.build(); m.release();
      const mesh = new THREE.Mesh(geo, matFor(key));
      const base = key.includes(":") ? key.split(":")[1] : key;
      mesh.castShadow = !(base === "sign" || base === "mark" || base === "led" || base === "emi" || base === "skirt");
      mesh.receiveShadow = base !== "sign" && base !== "led" && base !== "emi" && base !== "skirt";
      if (base === "skirt") mesh.renderOrder = 1;
      mesh.matrixAutoUpdate = false;
      mesh.userData.key = key;
      this.root.add(mesh);
    }
    this.meshers.clear();
    this.buildInstanced();
  }

  buildInstanced() {
    const dummy = new THREE.Object3D();
    // ---------- improved street lamps: tapered pole, plinth, curved arm, housing ----------
    const poleM = new Mesher(), steelC: [number, number, number] = [0.3, 0.32, 0.35], darkC: [number, number, number] = [0.16, 0.17, 0.19];
    poleM.bevelBox(-0.2, 0.2, 0, 0.55, -0.2, 0.2, [0.42, 0.43, 0.45], { c: 0.06, scale: 1 });
    poleM.cyl(0, 0, 0.15, 0.1, 0.55, 7.4, steelC, 8, false);
    poleM.cyl(0, 0, 0.18, 0.18, 0.55, 0.7, darkC, 8, false);
    const arm: [number, number, number][] = [[0, 7.2, 0], [0.32, 7.72, 0], [0.85, 7.98, 0], [1.45, 8.0, 0], [1.75, 7.92, 0]];
    for (let q = 0; q < arm.length - 1; q++) poleM.beam(arm[q], arm[q + 1], q === 0 ? 0.13 : 0.1, steelC);
    poleM.bevelBox(1.0, 2.0, 7.8, 7.95, -0.23, 0.23, darkC, { c: 0.07, scale: 1 });
    poleM.box(1.05, 1.95, 7.95, 8.03, -0.18, 0.18, [0.25, 0.26, 0.28], { scale: 1 });
    const poleGeo = poleM.build();
    const poles = new THREE.InstancedMesh(poleGeo, this.mats.propsI, this.lamps.length);
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.78, 0.05, 0.34), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 1.0) }), this.lamps.length);
    this.lampHeads = heads;
    const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(1.0, 0.72, 0.4), opacity: 0, fog: false }), this.lamps.length);
    glow.renderOrder = 2;
    this.lampGlow = glow;
    this.lamps.forEach((l, k) => {
      dummy.position.set(l.x, 0, l.z); dummy.rotation.set(0, l.rot, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poles.setMatrixAt(k, dummy.matrix);
      const ax = Math.cos(-l.rot) * 1.5, az = Math.sin(-l.rot) * 1.5;
      dummy.position.set(l.x + ax, 7.77, l.z + az); dummy.rotation.set(0, l.rot, 0); dummy.updateMatrix(); heads.setMatrixAt(k, dummy.matrix);
      dummy.position.set(l.x + ax * 1.2, 0.18, l.z + az * 1.2); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.set(17, 17, 1); dummy.updateMatrix(); glow.setMatrixAt(k, dummy.matrix);
    });
    poles.castShadow = false; poles.frustumCulled = false; heads.frustumCulled = false; glow.frustumCulled = false;
    this.root.add(poles, heads, glow);

    // traffic signals
    const sigPole = new Mesher();
    sigPole.cyl(0, 0, 0.08, 0.08, 0, 5.2, [0.25, 0.27, 0.3], 5, false);
    sigPole.box(-0.25, 0.25, 4.5, 5.3, -0.25, 0.25, [0.1, 0.1, 0.12], { scale: 2 });
    this.signalNodes = this.nodeList.filter((n) => n.signal);
    const sp = new THREE.InstancedMesh(sigPole.build(), this.mats.propsI, this.signalNodes.length * 4);
    const sl = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffffff }), this.signalNodes.length * 8);
    this.signalNodes.forEach((n, k) => {
      let q = 0;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = n.x + sx * (R / 2 + 0.7), pz = n.z + sz * (R / 2 + 0.7);
        dummy.position.set(px, 0, pz); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        sp.setMatrixAt(k * 4 + q, dummy.matrix);
        // two lamps (one per axis) on the road-facing sides
        dummy.position.set(px - sx * 0.28, 4.9, pz); dummy.updateMatrix(); sl.setMatrixAt(k * 8 + q * 2, dummy.matrix);
        dummy.position.set(px, 4.9, pz - sz * 0.28); dummy.updateMatrix(); sl.setMatrixAt(k * 8 + q * 2 + 1, dummy.matrix);
        sl.setColorAt(k * 8 + q * 2, this.tmpCols[0]); sl.setColorAt(k * 8 + q * 2 + 1, this.tmpCols[2]);
        this.addCollider(px - 0.2, px + 0.2, pz - 0.2, pz + 0.2, 0, 5, false, "signal");
        q++;
      }
    });
    sp.frustumCulled = false; sl.frustumCulled = false;
    this.signalLamps = sl;
    this.root.add(sp, sl);

    // ---------- shared helpers for chunk-culled instancing ----------
    const paint = (g: THREE.BufferGeometry, c: number | string) => { const col = new THREE.Color(c as any), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); return g; };
    const nonIdx = (g: THREE.BufferGeometry) => { const y = g.index ? g.toNonIndexed() : g; if (y.getAttribute("uv")) y.deleteAttribute("uv"); return y; };
    type Item = { x: number; y?: number; z: number; rot?: number; s?: number; color?: THREE.Color };
    const chunked = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Item[], cast: boolean, recv = false, order = 0) => {
      const by = new Map<string, Item[]>();
      for (const it of items) { const k = this.chunkKey(it.x, it.z); let a = by.get(k); if (!a) by.set(k, (a = [])); a.push(it); }
      for (const [, arr] of by) {
        const im = new THREE.InstancedMesh(geo, mat, arr.length);
        arr.forEach((it, k) => { dummy.position.set(it.x, it.y ?? 0, it.z); dummy.rotation.set(0, it.rot ?? 0, 0); dummy.scale.setScalar(it.s ?? 1); dummy.updateMatrix(); im.setMatrixAt(k, dummy.matrix); if (it.color) im.setColorAt(k, it.color); });
        im.castShadow = cast; im.receiveShadow = recv; im.renderOrder = order; im.computeBoundingSphere(); this.root.add(im);
      }
    };
    const col = new THREE.Color();
    // ---------- trees: displaced icosphere clusters with vertex-colour AO, tapered trunk + branches ----------
    const trunkG = new Mesher(); trunkG.cyl(0, 0, 0.2, 0.3, 0, 2.9, [0.31, 0.23, 0.16], 6, false); trunkG.beam([0, 2.2, 0], [0.7, 3.6, 0.2], 0.12, [0.28, 0.21, 0.15]); trunkG.beam([0, 2.5, 0], [-0.6, 3.8, -0.3], 0.1, [0.28, 0.21, 0.15]);
    const blobs: THREE.BufferGeometry[] = [];
    const hash3 = (x: number, y: number, z: number) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };
    [[0, 4.5, 0, 1.9, 1], [1.1, 4.1, 0.4, 1.35, 1], [-1.0, 4.3, -0.5, 1.4, 1], [0.1, 5.5, -0.2, 1.2, 1]].forEach(([bx, by, bz, br, det]) => {
      const g = nonIdx(new THREE.IcosahedronGeometry(br, det));
      const pos = g.attributes.position, n = pos.count, cols = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), L = Math.hypot(x, y, z) || 1, d = 1 + (hash3(Math.round(x * 4 + bx * 9), Math.round(y * 4 + by * 9), Math.round(z * 4 + bz * 9)) - 0.5) * 0.34;
        pos.setXYZ(i, x / L * br * d + bx, y / L * br * d * 0.86 + by, z / L * br * d + bz);
        const lum = 0.45 + 0.55 * THREE.MathUtils.clamp((y / br + 1) * 0.5 + (hash3(x * 7, y * 7, z * 7) - 0.5) * 0.35, 0, 1);
        cols[i * 3] = lum; cols[i * 3 + 1] = lum; cols[i * 3 + 2] = lum * 0.95;
      }
      g.setAttribute("color", new THREE.BufferAttribute(cols, 3)); g.deleteAttribute("normal");
      const smooth = mergeVertices(g, 1e-4); smooth.computeVertexNormals(); blobs.push(smooth); // welded → smooth lumpy foliage instead of faceted shading
    });
    const crownGeo = mergeGeometries(blobs, false)!;
    const treeLeaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, envMapIntensity: 0.55, side: THREE.DoubleSide });
    chunked(trunkG.build(), this.mats.propsI, this.trees.map((t) => ({ x: t.x, z: t.z, rot: t.x * 3.1, s: t.s })), true);
    chunked(crownGeo, treeLeaf, this.trees.map((t) => ({ x: t.x, z: t.z, rot: t.z * 2.3, s: t.s * (0.9 + 0.25 * hash3(t.x, t.z, 1)), color: col.clone().setHex(t.c) })), true, true);

    // ---------- vending machines (rounded bodies + lit fronts) ----------
    const vg = new RoundedBoxGeometry(0.9, 1.8, 0.7, 3, 0.06); vg.translate(0, 0.9, 0);
    const vend = new THREE.InstancedMesh(vg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.35, envMapIntensity: 1.2 }), this.vending.length);
    const fg = new THREE.PlaneGeometry(0.7, 1.3); fg.translate(0, 1.0, 0.36);
    const front = new THREE.InstancedMesh(fg, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.6, 1.6) }), this.vending.length);
    this.vendFront = front;
    const vcols = [0xd02830, 0x2a62c8, 0xf0f0f0, 0x2a9a50];
    const fcols = [0xfff2d0, 0xd0f0ff, 0xffe0e8, 0xe0ffe8];
    this.vending.forEach((v, k) => {
      dummy.position.set(v.x, 0, v.z); dummy.rotation.set(0, v.rot, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      vend.setMatrixAt(k, dummy.matrix); front.setMatrixAt(k, dummy.matrix);
      col.setHex(vcols[v.col]); vend.setColorAt(k, col); col.setHex(fcols[v.col]); front.setColorAt(k, col);
    });
    vend.castShadow = true; vend.frustumCulled = false; front.frustumCulled = false;
    this.root.add(vend, front);

    // ---------- outdoor AC condensers (instanced, chunk-culled) ----------
    if (this.acUnits.length) {
      const parts: THREE.BufferGeometry[] = [];
      const body = new RoundedBoxGeometry(0.95, 0.6, 0.34, 2, 0.04); body.translate(0, 0, 0.17); parts.push(paint(nonIdx(body), 0xd4d7d8));
      const grille = new THREE.BoxGeometry(0.66, 0.5, 0.03); grille.translate(0, 0, 0.345); parts.push(paint(nonIdx(grille), 0x2b2e33));
      const fan = new THREE.CylinderGeometry(0.22, 0.22, 0.02, 14); fan.rotateX(Math.PI / 2); fan.translate(0, 0, 0.37); parts.push(paint(nonIdx(fan), 0x15171a));
      const b1 = new THREE.BoxGeometry(0.4, 0.07, 0.012); b1.translate(0, 0, 0.385); parts.push(paint(nonIdx(b1), 0x4a4f55));
      const b2 = new THREE.BoxGeometry(0.07, 0.4, 0.012); b2.translate(0, 0, 0.385); parts.push(paint(nonIdx(b2), 0x4a4f55));
      const br = new THREE.BoxGeometry(0.9, 0.035, 0.3); br.translate(0, -0.33, 0.16); parts.push(paint(nonIdx(br), 0x3a3d42));
      chunked(mergeGeometries(parts, false)!, this.mats.propsI, this.acUnits.map((a) => ({ x: a.x, y: a.y, z: a.z, rot: a.rot, color: col.clone().setScalar(a.c) })), false);
    }
    // ---------- bollards at the corners ----------
    if (this.bollards.length) {
      const bp: THREE.BufferGeometry[] = [];
      const shaft = new THREE.CylinderGeometry(0.085, 0.095, 0.82, 10); shaft.translate(0, 0.41, 0); bp.push(paint(nonIdx(shaft), 0xb9bdc2));
      const dome = new THREE.SphereGeometry(0.085, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2); dome.translate(0, 0.82, 0); bp.push(paint(nonIdx(dome), 0xb9bdc2));
      const band = new THREE.CylinderGeometry(0.0975, 0.0975, 0.1, 10); band.translate(0, 0.62, 0); bp.push(paint(nonIdx(band), 0xd8281e));
      const ring = new THREE.CylinderGeometry(0.12, 0.13, 0.05, 10); ring.translate(0, 0.025, 0); bp.push(paint(nonIdx(ring), 0x62666c));
      chunked(mergeGeometries(bp, false)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.7, envMapIntensity: 1.3 }), this.bollards.map((b) => ({ x: b.x, y: 0.15, z: b.z })), false);
    }
    // ---------- manhole covers ----------
    if (this.manholes.length) {
      const mp: THREE.BufferGeometry[] = [];
      const lid = new THREE.CylinderGeometry(0.46, 0.46, 0.03, 18); mp.push(paint(nonIdx(lid), 0x34363a));
      const rim = new THREE.CylinderGeometry(0.52, 0.52, 0.02, 18); mp.push(paint(nonIdx(rim), 0x1d1e21));
      chunked(mergeGeometries(mp, false)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.85, envMapIntensity: 1.2, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), this.manholes.map((m) => ({ x: m.x, y: 0.015, z: m.z, rot: m.x })), false);
    }
    // ---------- contact shadows under poles, trees, bollards, vending machines ----------
    {
      const bg = new THREE.PlaneGeometry(1, 1); bg.rotateX(-Math.PI / 2);
      const bm2 = new THREE.MeshBasicMaterial({ map: makeBlobShadow(), transparent: true, depthWrite: false, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      chunked(bg, bm2, this.blobs.map((b) => ({ x: b.x, y: 0.17, z: b.z, s: b.s })), false, false, 1);
    }

    // beacons
    const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 6, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.2) }), Math.max(1, this.beacons.length));
    this.beacons.forEach((b, k) => { dummy.position.set(b[0], b[1], b[2]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); bm.setMatrixAt(k, dummy.matrix); });
    bm.frustumCulled = false;
    this.beaconMesh = bm;
    this.root.add(bm);
  }

  buildFarCity() {
    // simple distant skyline blocks outside the playable area
    const rnd = mulberry32(555);
    const ms: Mesher[] = [new Mesher(), new Mesher(), new Mesher()];
    const styles = [0, 1, 4];
    for (let k = 0; k < 2600; k++) {
      const x = (rnd() - 0.5) * 8000, z = (rnd() - 0.5) * 8000;
      if (Math.abs(x) < HALF + 60 && z > -HALF - 60 && z < 1400) continue;
      if (z > 680 && !(x < -HALF - 60 || x > 1500)) continue;
      if (z > 680) continue;
      if (x > -1380 && x < -1090 && z > -280 && z < 180) continue; // stunt park
      if (x > HALF && x < 1500) continue;
      const w = 18 + rnd() * 30, d = 18 + rnd() * 30;
      const dist = Math.hypot(x, z);
      const h = (8 + Math.pow(rnd(), 2.2) * 90) * (dist < 2400 ? 1.3 : 0.8);
      const s = Math.floor(rnd() * 3);
      const tint: RGB = [0.7 + rnd() * 0.3, 0.7 + rnd() * 0.3, 0.75 + rnd() * 0.3];
      ms[s].box(x - w / 2, x + w / 2, 0, h, z - d / 2, z + d / 2, tint, { mode: "facade", top: false });
      ms[s].box(x - w / 2, x + w / 2, h, h + 0.5, z - d / 2, z + d / 2, [0.35, 0.36, 0.38], { sides: false });
    }
    ms.forEach((m, s) => {
      if (m.empty) return;
      const mesh = new THREE.Mesh(m.build(), this.mats["f" + styles[s]]);
      mesh.matrixAutoUpdate = false; this.root.add(mesh);
    });
  }

  buildMapCanvas() {
    const S = 2048, ext = 2700; // metres covered (-1350..1350)
    const c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d")!;
    const sc = S / ext, tx = (x: number) => (x + ext / 2) * sc, tz = (z: number) => (z + ext / 2) * sc;
    g.fillStyle = "#0d2036"; g.fillRect(0, 0, S, S);
    // outer land north/west/east
    g.fillStyle = "#1a2229";
    g.fillRect(0, 0, S, tz(-HALF - R / 2)); g.fillRect(0, 0, tx(-HALF - R / 2), tz(680)); g.fillRect(tx(1500), 0, S, tz(680));
    // land cells
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!cellLand(i, j)) continue;
      const d = DISTRICTS[districtAt(i, j)];
      g.fillStyle = d.park ? "#1f4a2c" : "#262a34";
      const x0 = lineX(i) - R / 2, z0 = lineZ(j) - R / 2;
      g.fillRect(tx(x0), tz(z0), P * sc + 1, P * sc + 1);
    }
    // roads
    g.strokeStyle = "#5a6070"; g.lineCap = "butt";
    g.lineWidth = R * sc * 0.9;
    for (const n of this.nodeList) {
      for (const dir of [1, 2]) {
        const nb = n.nb[dir]; if (!nb) continue;
        g.beginPath(); g.moveTo(tx(n.x), tz(n.z)); g.lineTo(tx(nb.x), tz(nb.z)); g.stroke();
      }
    }
    // blocks (slightly lighter inside)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!cellLand(i, j)) continue;
      const k = districtAt(i, j), d = DISTRICTS[k];
      g.fillStyle = d.park ? "#2b6a3c" : k === "resi" ? "#2f3441" : "#3a3f52";
      g.fillRect(tx(lineX(i) + R / 2), tz(lineZ(j) + R / 2), (P - R) * sc, (P - R) * sc);
    }
    // highway
    g.strokeStyle = "#e6a23a"; g.lineWidth = 3; g.setLineDash([10, 6]);
    g.beginPath(); g.moveTo(tx(-1080), tz(0)); g.lineTo(tx(1080), tz(0)); g.stroke(); g.setLineDash([]);
    // stunt park: its own lot west of the city
    g.fillStyle = "#4a3d2a"; g.fillRect(tx(PARK.x0), tz(PARK.z0), (PARK.x1 - PARK.x0) * sc, (PARK.z1 - PARK.z0) * sc);
    this.mapCanvas = c;
  }

  // ---------- per-frame ----------
  update(dt: number, time: number, night: number, camX: number, camZ: number) {
    // traffic signals colours (only update if changed)
    const sl = this.signalLamps;
    if (sl && sl.instanceColor) {
      const arr = sl.instanceColor.array as Float32Array;
      for (let k = 0; k < this.signalNodes.length; k++) {
        const n = this.signalNodes[k];
        const sNS = this.signal(n, 0, time), sEW = this.signal(n, 1, time);
        for (let q = 0; q < 4; q++) {
          let o = (k * 8 + q * 2) * 3; let c = this.tmpCols[sNS];
          arr[o] = c.r * 2; arr[o + 1] = c.g * 2; arr[o + 2] = c.b * 2;
          o += 3; c = this.tmpCols[sEW];
          arr[o] = c.r * 2; arr[o + 1] = c.g * 2; arr[o + 2] = c.b * 2;
        }
      }
      sl.instanceColor.needsUpdate = true;
    }
    this.ledAcc += dt;
    if (this.ledAcc > 0.12) { this.ledAcc = 0; this.led.update(time); }
    // night dependent materials
    for (const m of this.facadeMats) m.emissiveIntensity = 0.04 + night * 0.95;
    // neon tubes / light-boxes glow after dark (emissive > 1.0 feeds the selective bloom); faint by day
    this.signMat.emissiveIntensity = 0.1 + night * 1.75;
    PB.WET.uTime.value = time;
    (this.lampGlow.material as THREE.MeshBasicMaterial).opacity = night * 0.5;
    this.lampGlow.visible = night > 0.05;
    const hv = 0.3 + night * 1.9;
    (this.lampHeads.material as THREE.MeshBasicMaterial).color.setRGB(hv * 1.1, hv * 0.85, hv * 0.5);
    const bl = Math.sin(time * 3) > 0.2 ? 3 : 0.25;
    (this.beaconMesh.material as THREE.MeshBasicMaterial).color.setRGB(bl, 0.1, 0.1);
    const wn = this.waterNormal; wn.offset.x = time * 0.0006; wn.offset.y = time * 0.0004;
    void camX; void camZ;
  }
}
