import * as THREE from "three";
import * as N from "./noise";
import { PBRSurface, mkCanvas, finishTex, type PBRSet } from "./textures";
import { mulberry32 } from "./util";

export type { PBRSet };
/** global texture resolution cap (set from the quality preset before materials are generated) */
export const TEX = { res: 512 };

// =====================================================================================================================
//  Wet-weather uniforms + shared GLSL (used by every patched surface AND by the planar-reflection road overlay so the
//  mirror appears exactly where the asphalt is wet)
// =====================================================================================================================
export const WET = { uWet: { value: 0 }, uRain: { value: 0 }, uTime: { value: 0 } };

export const NOISE_GLSL = /* glsl */ `
float wh21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float wvn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(wh21(i), wh21(i+vec2(1,0)), f.x), mix(wh21(i+vec2(0,1)), wh21(i+vec2(1,1)), f.x), f.y); }
float wfbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * wvn(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; } return s; }
float wh31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float wvn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(wh31(i), wh31(i+vec3(1,0,0)), f.x), mix(wh31(i+vec3(0,1,0)), wh31(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(wh31(i+vec3(0,0,1)), wh31(i+vec3(1,0,1)), f.x), mix(wh31(i+vec3(0,1,1)), wh31(i+vec3(1,1,1)), f.x), f.y), f.z); }
float wfbm3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * wvn3(p); p = p * 2.03 + vec3(7.1, 3.7, 11.3); a *= 0.5; } return s / 0.875; }
// domain-warped, world-space puddle mask: puddles never tile and cluster in organic shapes. coverage grows with wetness.
float puddleMask(vec2 p, float wet){
  vec2 q = vec2(wfbm(p * 0.021), wfbm(p * 0.021 + vec2(5.2, 1.3)));
  float f = wfbm(p * 0.034 + q * 2.2);
  float thr = mix(0.78, 0.50, clamp(wet, 0.0, 1.0));
  return smoothstep(thr, thr + 0.07, f);
}
// expanding rain-drop rings → surface slope (xz)
vec2 rainRipples(vec2 p, float t, float rain){
  vec2 g = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * (1.9 + float(k) * 1.1) + float(k) * 13.7, id = floor(q), f = fract(q) - 0.5;
    float h = wh21(id), ph = fract(t * (0.65 + 0.35 * h) + h * 7.0);
    vec2 c = (vec2(wh21(id + 3.1), wh21(id + 7.7)) - 0.5) * 0.5; vec2 d = f - c; float r = length(d);
    float ring = sin((r - ph * 0.5) * 24.0) * smoothstep(0.5 * ph + 0.08, 0.5 * ph - 0.02, r) * (1.0 - ph) * step(h, rain * 0.85);
    g += normalize(d + 1e-4) * ring * 0.5;
  }
  return g;
}
`;
export const PUDDLE_FRAG_UNIFORM = "uniform float uWet;";

const AT_GLSL = (seed: number) => /* glsl */ `
varying vec3 vWP;
uniform float uWet; uniform float uRain; uniform float uTime;
${NOISE_GLSL}
// ---- anti-tiling: two offset lookups blended by a low-frequency noise selector (hides the repeat grid) ----
vec4 tbA(sampler2D s, vec2 uv){
  float k = wfbm(uv * 0.43 + ${seed.toFixed(2)});
  float l = k * 8.0, f = fract(l), ia = floor(l), ib = ia + 1.0;
  vec2 oa = sin(vec2(3.0, 7.0) * ia + ${seed.toFixed(2)}), ob = sin(vec2(3.0, 7.0) * ib + ${seed.toFixed(2)});
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 ca = textureGrad(s, uv + oa, dx, dy), cb = textureGrad(s, uv + ob, dx, dy);
  float w = smoothstep(0.2, 0.8, f - 0.1 * ((ca.r + ca.g + ca.b) - (cb.r + cb.g + cb.b)));
  return mix(ca, cb, w);
}
bool ormDone = false; vec4 ormVal = vec4(1.0, 0.85, 0.0, 1.0);
vec4 tbORM(sampler2D s, vec2 uv){ if (!ormDone) { ormVal = tbA(s, uv); ormDone = true; } return ormVal; }
`;

export interface SurfaceOpts { tile?: boolean; macro?: number; wet?: boolean; grime?: boolean; seed?: number; worn?: number; name?: string }

/** MeshStandardMaterial that reads the paired PBR set (map/normal/ORM[+emissive]) and carries the realism shader patch. */
export function makeSurfaceMaterial(set: PBRSet | null, o: SurfaceOpts & { normalScale?: number; envMapIntensity?: number; metalness?: number; roughness?: number; color?: number } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: o.roughness ?? 1, metalness: o.metalness ?? 0, envMapIntensity: o.envMapIntensity ?? 1, color: o.color ?? 0xffffff,
  });
  if (set) {
    m.map = set.map; m.normalMap = set.normal; m.normalScale.set(o.normalScale ?? 1, o.normalScale ?? 1);
    m.roughnessMap = set.orm; m.aoMap = set.orm; m.aoMapIntensity = 1;
    if (o.metalness) m.metalnessMap = set.orm;
    if (set.emi) { m.emissiveMap = set.emi; m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = 0.1; }
  }
  patchSurface(m, o);
  return m;
}

export function patchSurface(m: THREE.MeshStandardMaterial, o: SurfaceOpts) {
  const seed = o.seed ?? 3.7, macro = (o.macro ?? 0.3).toFixed(3);
  m.customProgramCacheKey = () => `psf:${o.name || ""}:${o.tile ? 1 : 0}:${macro}:${o.wet ? 1 : 0}:${o.grime ? 1 : 0}:${o.worn ?? 0}:${seed}`;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = WET.uWet; shader.uniforms.uRain = WET.uRain; shader.uniforms.uTime = WET.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    let fs = shader.fragmentShader.replace("#include <common>", "#include <common>\n" + AT_GLSL(seed));
    const chunk = (name: string, fn: (c: string) => string) => { fs = fs.replace(`#include <${name}>`, fn((THREE.ShaderChunk as any)[name])); };
    if (o.tile) {
      chunk("map_fragment", (c) => c.replace(/texture2D\(\s*map\s*,\s*vMapUv\s*\)/, "tbA(map, vMapUv)"));
      chunk("roughnessmap_fragment", (c) => c.replace(/texture2D\(\s*roughnessMap\s*,\s*vRoughnessMapUv\s*\)/, "tbORM(roughnessMap, vRoughnessMapUv)"));
      chunk("metalnessmap_fragment", (c) => c.replace(/texture2D\(\s*metalnessMap\s*,\s*vMetalnessMapUv\s*\)/, "tbORM(metalnessMap, vMetalnessMapUv)"));
      chunk("aomap_fragment", (c) => c.replace(/texture2D\(\s*aoMap\s*,\s*vAoMapUv\s*\)/, "tbORM(aoMap, vAoMapUv)"));
      chunk("normal_fragment_maps", (c) => c.replace(/texture2D\(\s*normalMap\s*,\s*vNormalMapUv\s*\)/g, "tbA(normalMap, vNormalMapUv)"));
    }
    // ---- albedo: world-space macro breakup (+ facade grime) ----
    let diffuse = `
      float m1 = wfbm3(vWP * 0.013 + ${seed.toFixed(2)}), m2 = wfbm3(vWP * 0.085 + ${(seed * 1.7).toFixed(2)});
      diffuseColor.rgb *= 1.0 + (m1 - 0.5) * ${macro} * 1.3 + (m2 - 0.5) * ${macro} * 0.55;
      diffuseColor.rgb *= vec3(1.0 + (m2 - 0.5) * ${macro} * 0.2, 1.0, 1.0 - (m2 - 0.5) * ${macro} * 0.2);`;
    if (o.grime) diffuse += `
      float gnd = exp(-max(vWP.y, 0.0) * 0.085);
      float strk = wvn(vec2(vWP.x * 0.9 + vWP.z * 0.9, vWP.y * 0.06) + ${seed.toFixed(2)});
      diffuseColor.rgb *= 1.0 - 0.34 * gnd * (0.35 + m1 * 0.9) - 0.13 * smoothstep(0.55, 0.9, strk) * (1.0 - gnd);
      diffuseColor.rgb *= 1.0 - uWet * 0.2 * smoothstep(14.0, 0.0, vWP.y);`;
    if (o.worn) diffuse += `
      float paintWear = wfbm(vWP.xz * 7.0 + 3.0) * 0.65 + wvn(vWP.xz * 41.0) * 0.35;
      if (paintWear < ${o.worn.toFixed(2)} * (0.55 + m1 * 0.9)) discard;
      diffuseColor.rgb *= 0.8 + 0.2 * wvn(vWP.xz * 17.0);`;
    chunk("map_fragment", (c) => c + diffuse);
    // ---- roughness: macro breakup + wet asphalt (very low roughness in puddles, damp sheen elsewhere) ----
    let rough = `
      roughnessFactor = clamp(roughnessFactor + (m2 - 0.5) * ${macro} * 0.3, 0.04, 1.0);`;
    if (o.wet) rough += `
      vec3 wnrm = normalize(cross(dFdx(vWP), dFdy(vWP)));
      float topFace = smoothstep(0.82, 0.95, abs(wnrm.y));
      float pud = puddleMask(vWP.xz, uWet) * topFace * smoothstep(0.03, 0.25, uWet);
      float dampA = uWet * topFace * (1.0 - pud);
      diffuseColor.rgb *= mix(1.0, 0.42, pud) * mix(1.0, 0.7, dampA);
      roughnessFactor = mix(roughnessFactor, max(roughnessFactor * 0.55, 0.24), dampA);   // damp film: glossier, but never so smooth that pores alias
      roughnessFactor = mix(roughnessFactor, mix(0.04, 0.12, wvn(vWP.xz * 2.7)), pud);`;
    else if (o.grime) rough += `
      roughnessFactor *= 1.0 - uWet * 0.3 * smoothstep(20.0, 0.0, vWP.y);`;
    chunk("roughnessmap_fragment", (c) => c + rough);
    if (o.wet) chunk("normal_fragment_maps", (c) => c + `
      // water fills the pores: micro-normals flatten as the surface gets wetter (also kills specular sparkle/aliasing)
      normal = normalize(mix(normal, nonPerturbedNormal, clamp(pud * 0.96 + dampA * 0.9, 0.0, 0.98)));
      vec2 rg = rainRipples(vWP.xz, uTime, uRain) * pud * exp(-length(vWP - cameraPosition) * 0.075); // ripples fade with distance (they alias into noise otherwise)
      normal = normalize(normal + (viewMatrix * vec4(rg.x, 0.0, rg.y, 0.0)).xyz * 0.5);`);
    shader.fragmentShader = fs;
  };
}

// =====================================================================================================================
//  Canvas "structure layers" (windows, bricks, tiles, panels) — drawn in a 512-unit space regardless of final resolution,
//  then enriched per pixel with noise (grime, pores, streaks, edge wear…) in PBRSurface
// =====================================================================================================================
class Layers {
  col: HTMLCanvasElement; hgt: HTMLCanvasElement; orm: HTMLCanvasElement; emi: HTMLCanvasElement;
  g: CanvasRenderingContext2D; gh: CanvasRenderingContext2D; go: CanvasRenderingContext2D; ge: CanvasRenderingContext2D;
  constructor(public S: number, baseCol = "#888", baseH = 0.5, baseR = 0.85, baseM = 0) {
    this.col = mkCanvas(S); this.hgt = mkCanvas(S); this.orm = mkCanvas(S); this.emi = mkCanvas(S);
    this.g = this.col.getContext("2d")!; this.gh = this.hgt.getContext("2d")!; this.go = this.orm.getContext("2d")!; this.ge = this.emi.getContext("2d")!;
    const k = S / 512; for (const c of [this.g, this.gh, this.go, this.ge]) c.scale(k, k);
    this.ge.fillStyle = "#000"; this.ge.fillRect(0, 0, 512, 512);
    this.R(0, 0, 512, 512, baseCol, baseH, baseR, baseM);
  }
  R(x: number, y: number, w: number, h: number, color: string | CanvasGradient, height = 0.5, rough = 0.85, metal = 0) {
    this.g.fillStyle = color; this.g.fillRect(x, y, w, h);
    const hv = Math.round(height * 255); this.gh.fillStyle = `rgb(${hv},${hv},${hv})`; this.gh.fillRect(x, y, w, h);
    this.go.fillStyle = `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`; this.go.fillRect(x, y, w, h);
  }
  E(x: number, y: number, w: number, h: number, color: string) { this.ge.fillStyle = color; this.ge.fillRect(x, y, w, h); }
}

// =====================================================================================================================
//  FACADES (6 styles) — structure + noise-driven weathering, window glass smudges, per-window interior light variation
// =====================================================================================================================
export function makeFacadePBR(style: number): PBRSet {
  const S = Math.min(TEX.res, 512), cols = 8, rows = 8, cw = 64, ch = 64;
  const wallCols = ["#8c97a8", "#e0dccf", "#8e4a3a", "#d8d1c2", "#b8bcbf", "#20262e"];
  const L = new Layers(S, wallCols[style], 0.5, style === 4 ? 0.5 : 0.92, style === 5 ? 0.6 : 0);
  const rnd = mulberry32(1000 + style * 77), { g } = L, seed = 40 + style * 13;
  const lit = ["#ffe2a8", "#fff0c8", "#ffd488", "#cfe8ff", "#ffcf9a"];
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const x = k * cw, y = r * ch;
    const on = rnd() < (style === 5 ? 0.5 : 0.42), col = lit[Math.floor(rnd() * lit.length)], curtain = rnd() < 0.3;
    if (style === 0) { // glass-and-aluminium office
      L.R(x, y, cw, ch, "#5d6672", 0.78, 0.4, 0.8);
      const gl = g.createLinearGradient(x, y, x + cw, y + ch); gl.addColorStop(0, "#6a93c0"); gl.addColorStop(0.5, "#36567c"); gl.addColorStop(1, "#243c58");
      L.R(x + 3, y + 3, cw - 6, ch - 16, gl, 0.22, 0.04, 0.8);
      L.R(x, y + ch - 12, cw, 12, "#2f3844", 0.65, 0.35, 0.6);
      L.R(x + cw / 2 - 1, y + 3, 2, ch - 16, "#5d6672", 0.7, 0.4, 0.8);
      if (on) L.E(x + 5, y + 5, cw - 10, ch - 20, col);
    } else if (style === 1) { // apartment block with balconies
      L.R(x, y, cw, ch, "#e4dfd2", 0.5, 0.92, 0);
      L.R(x, y + ch - 16, cw, 16, "#c2bdb0", 0.82, 0.9, 0);
      L.R(x, y + ch - 17, cw, 2, "#8f8a7e", 0.35, 0.9, 0);
      for (let b = 0; b < 9; b++) L.R(x + 3 + b * 6.6, y + ch - 32, 2.4, 15, "#868a8e", 0.72, 0.5, 0.7);
      L.R(x + 2, y + ch - 34, cw - 4, 3, "#9a9ea2", 0.8, 0.45, 0.7);
      L.R(x + 10, y + 8, cw - 20, ch - 42, "#243040", 0.22, 0.06, 0.6);
      L.R(x + cw / 2 - 1, y + 8, 2, ch - 42, "#9aa0a6", 0.7, 0.45, 0.7);
      if (curtain) L.R(x + 12, y + 10, cw / 2 - 14, ch - 46, "rgba(230,225,200,.9)", 0.35, 0.95, 0);
      if (on) L.E(x + 12, y + 10, cw - 24, ch - 46, col);
    } else if (style === 2) { // brick
      L.R(x, y, cw, ch, "#a39c90", 0.3, 0.95, 0);
      for (let by = 0; by < 8; by++) for (let bx = 0; bx < 5; bx++) {
        const ox = (by % 2) * 6, v = 0.8 + rnd() * 0.4;
        L.R(x + bx * 13 - ox + 1, y + by * 8 + 1, 12, 6, `rgb(${Math.round(150 * v)},${Math.round(72 * v)},${Math.round(56 * v)})`, 0.62 + rnd() * 0.06, 0.93, 0);
      }
      L.R(x + 8, y + 6, cw - 16, ch - 18, "#d6ccb8", 0.85, 0.7, 0);
      L.R(x + 12, y + 10, cw - 24, ch - 26, "#2a3440", 0.28, 0.06, 0.6);
      L.R(x + 6, y + ch - 12, cw - 12, 5, "#cfc6b2", 0.9, 0.7, 0);
      if (on) L.E(x + 13, y + 11, cw - 26, ch - 28, col);
    } else if (style === 3) { // plaster house
      L.R(x, y, cw, ch, "#d8d1c2", 0.5, 0.96, 0);
      L.R(x + 11, y + 11, cw - 22, ch - 24, "#cfc9bc", 0.78, 0.8, 0);
      L.R(x + 14, y + 14, cw - 28, ch - 30, "#33404c", 0.24, 0.07, 0.55);
      L.R(x + 14, y + 14 + (ch - 30) / 2 - 1, cw - 28, 2, "#c9c4b8", 0.8, 0.8, 0);
      L.R(x + 8, y + ch - 12, cw - 16, 4, "#b5afa2", 0.88, 0.85, 0);
      if (curtain) L.R(x + 15, y + 15, cw - 30, 12, "rgba(235,230,215,.85)", 0.35, 0.95, 0);
      if (on) L.E(x + 15, y + 15, cw - 30, ch - 32, col);
    } else if (style === 4) { // glazed tile with window band
      L.R(x, y, cw, ch, "#8d9094", 0.3, 0.7, 0);
      for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 4; tx++) { const v = 0.9 + rnd() * 0.15; L.R(x + tx * 16 + 1, y + ty * 16 + 1, 14, 14, `rgb(${Math.round(194 * v)},${Math.round(197 * v)},${Math.round(199 * v)})`, 0.62, 0.32, 0.05); }
      L.R(x + 4, y + 14, cw - 8, ch - 32, "#3f4a56", 0.2, 0.06, 0.7);
      L.R(x + 4, y + ch - 14, cw - 8, 3, "#757b82", 0.85, 0.4, 0.8);
      if (on) L.E(x + 6, y + 16, cw - 12, ch - 36, col);
    } else { // dark curtain wall
      L.R(x, y, cw, ch, "#0b1017", 0.75, 0.25, 0.85);
      const gl = g.createLinearGradient(x, y, x, y + ch); gl.addColorStop(0, "#2a5282"); gl.addColorStop(1, "#122a44");
      L.R(x + 3, y + 4, cw - 6, ch - 8, gl, 0.2, 0.03, 0.9);
      L.R(x + 3, y + 4, cw - 6, 3, "#6a8cb4", 0.3, 0.03, 0.9);
      L.R(x + cw / 2 - 1, y + 4, 2, ch - 8, "#0b1017", 0.78, 0.25, 0.85);
      if (on) L.E(x + 5, y + 9, cw - 10, ch - 18, rnd() < 0.5 ? "#9fd4ff" : col);
    }
  }
  const sf = new PBRSurface(S).ingest(L);
  // ---------- per-pixel weathering ----------
  const F = (n: number) => Math.max(16, (S / n) | 0);
  const dirtF = new N.Field(F(4), F(4), (u, v) => N.warped(u * 5, v * 5, 5, 5, 4, seed, 1.3));
  const streakF = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 32, v * 2, 32, 2, 3, seed + 3));
  const mottleF = new N.Field(F(4), F(4), (u, v) => N.fbm(u * 12, v * 12, 12, 12, 4, seed + 9));
  const dirtAmt = [0.18, 0.3, 0.38, 0.4, 0.2, 0.1][style], grainH = [0.012, 0.03, 0.05, 0.07, 0.02, 0.008][style];
  const gp = 64;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, gd = dirtF.at(u, v), st = streakF.at(u, v), mo = mottleF.at(u, v), fl = (v * 8) % 1;
    const glass = sf.rgh[i] < 0.2 && sf.met[i] > 0.3 || (sf.rgh[i] < 0.12);
    if (!glass) {
      const w = N.worley(u * gp, v * gp, gp, gp, seed + 7, 1);
      const dirt = N.clamp01((gd - 0.35) * 1.5 * dirtAmt * 2 + N.smooth(0.55, 0.9, st) * (0.25 + 0.75 * fl) * dirtAmt * 1.5);
      const k = (1 - dirt * 0.6) * (0.92 + 0.16 * mo) * (0.97 + 0.06 * w.id);
      sf.alb[i * 3] *= k; sf.alb[i * 3 + 1] *= k * (1 - dirt * 0.02); sf.alb[i * 3 + 2] *= k * (1 - dirt * 0.06);
      sf.hgt[i] += (w.f1 - 0.45) * grainH + (mo - 0.5) * 0.03;
      sf.rgh[i] = N.clamp01(sf.rgh[i] * (0.9 + 0.2 * gd) + dirt * 0.1);
    } else {
      sf.rgh[i] = Math.min(0.6, Math.max(0.03, sf.rgh[i] + N.smooth(0.6, 0.95, st) * 0.3 + (mo - 0.5) * 0.12)); // water streaks, smudges
      const k = 0.9 + 0.2 * mo; sf.alb[i * 3] *= k; sf.alb[i * 3 + 1] *= k; sf.alb[i * 3 + 2] *= k;
    }
    const er = sf.emi[i * 3];
    if (er > 0.02 || sf.emi[i * 3 + 1] > 0.02) {
      // interior lighting: per-window tint, ceiling-to-floor falloff, patchy glass, occasional blinds
      const wc = Math.floor(u * 8), wr = Math.floor(v * 8), h1 = N.ihash(wc, wr, seed), h2 = N.ihash(wc, wr, seed + 5), t = (v * 8) % 1;
      let k = (0.72 + 0.4 * mo) * (0.82 + 0.3 * (1 - t));
      if (h1 < 0.3) k *= 0.7 + 0.3 * ((y % 6) < 4 ? 1 : 0.25);
      sf.emi[i * 3] *= k; sf.emi[i * 3 + 1] *= k * (0.93 + 0.1 * h2); sf.emi[i * 3 + 2] *= k * (0.82 + 0.28 * h1);
    }
  }
  return sf.build(style === 2 ? 3.4 : 2.6);
}

// =====================================================================================================================
//  ASPHALT — aggregate stones (Worley), binder, wear/exposure, tar-repair patches, cracks, oil stains with iridescence,
//  baked damp patches. Dry roughness 0.72–0.93; oil 0.2–0.34; damp patches 0.07–0.12 (puddles are added in the shader)
// =====================================================================================================================
export function makeAsphaltPBR(): PBRSet {
  const S = Math.min(TEX.res, 512), sf = new PBRSurface(S), seed = 5;
  const F = (n: number) => Math.max(16, (S / n) | 0);
  const wear = new N.Field(F(4), F(4), (u, v) => N.warped(u * 5, v * 5, 5, 5, 4, seed, 1.6));
  const oil = new N.Field(F(4), F(4), (u, v) => N.warped(u * 3, v * 3, 3, 3, 4, seed + 7, 1.9));
  const patch = new N.Field(F(4), F(4), (u, v) => N.warped(u * 2, v * 2, 2, 2, 3, seed + 13, 1.2));
  const damp = new N.Field(F(4), F(4), (u, v) => N.warped(u * 4, v * 4, 4, 4, 4, seed + 19, 1.5));
  const tone = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 16, v * 16, 16, 16, 3, seed + 23));
  const crk = new N.Field(F(4), F(4), (u, v) => N.fbm(u * 4, v * 4, 4, 4, 3, seed + 29));
  const aggP = Math.round(S / 4.6);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S;
    const w = wear.at(u, v), o = oil.at(u, v), p = patch.at(u, v), d = damp.at(u, v), t = tone.at(u, v), cm = crk.at(u, v);
    const grain = N.ihash(x, y, seed + 2);
    const A = N.worley(u * aggP, v * aggP, aggP, aggP, seed + 1, 0.95), aid = A.id, stone = 1 - N.smooth(0.27, 0.5, A.f1);
    const expose = N.smooth(0.35, 0.8, w), stoneAmt = stone * (0.35 + 0.65 * expose);
    const binder = 0.18 + 0.03 * t + 0.05 * (grain - 0.5), stoneCol = 0.29 + 0.3 * aid;
    let base = N.lerp(binder, stoneCol, stoneAmt);
    let r = base * (1.0 + 0.04 * (aid - 0.5)), gg = base, b = base * 1.03;
    // cracks: polygon edges of a coarse Worley, wobbled by the wear field, only where asphalt is aged
    const C = N.worley(u * 6 + (w - 0.5) * 0.9, v * 6 + (t - 0.5) * 0.9, 6, 6, seed + 41, 1);
    const crack = (1 - N.smooth(0, 0.05, C.f2 - C.f1)) * N.smooth(0.52, 0.72, cm);
    let hgt = 0.5 + stoneAmt * 0.17 * (0.55 + 0.45 * aid) + (grain - 0.5) * 0.03 + (t - 0.5) * 0.05 - crack * 0.24;
    let rgh = N.lerp(0.9, 0.76, stoneAmt * expose) + (grain - 0.5) * 0.07;
    // tar repair patches (smoother, darker, slightly raised with a ridge on the border)
    const pm = N.smooth(0.63, 0.64, p), ridge = pm * (1 - N.smooth(0.645, 0.665, p));
    r *= 1 - 0.28 * pm; gg *= 1 - 0.28 * pm; b *= 1 - 0.28 * pm; hgt += pm * 0.05 + ridge * 0.07; rgh = N.lerp(rgh, 0.6 + 0.1 * grain, pm * 0.8);
    // oil stains: darker, glossy, faint iridescent tint
    const os = N.smooth(0.6, 0.7, o);
    r = r * (1 - 0.5 * os) + os * 0.03 * Math.sin(o * 60); gg = gg * (1 - 0.5 * os) + os * 0.03 * Math.sin(o * 60 + 2.1); b = b * (1 - 0.5 * os) + os * 0.03 * Math.sin(o * 60 + 4.2);
    rgh = N.lerp(rgh, 0.2 + 0.14 * aid, os);
    // baked damp patches (very glossy)
    const dm = N.smooth(0.7, 0.76, d);
    r *= 1 - 0.38 * dm; gg *= 1 - 0.38 * dm; b *= 1 - 0.38 * dm; rgh = N.lerp(rgh, 0.07 + 0.05 * aid, dm);
    const ck = 1 - 0.58 * crack; r *= ck; gg *= ck; b *= ck; rgh = N.lerp(rgh, 0.95, crack);
    sf.alb[i * 3] = r; sf.alb[i * 3 + 1] = gg; sf.alb[i * 3 + 2] = b; sf.hgt[i] = hgt; sf.rgh[i] = Math.min(0.97, Math.max(0.05, rgh));
  }
  return sf.build(3.2);
}

// =====================================================================================================================
//  SIDEWALK — paving slabs with chamfered edges & grout, per-slab tint/tilt, Worley pits, gum spots, damp stains, moss
// =====================================================================================================================
export function makeSidewalkPBR(): PBRSet {
  const S = Math.min(TEX.res, 512), sf = new PBRSurface(S), seed = 9, n = 8, slab = S / n, k = S / 512;
  const F = (q: number) => Math.max(16, (S / q) | 0);
  const stain = new N.Field(F(4), F(4), (u, v) => N.warped(u * 5, v * 5, 5, 5, 4, seed, 1.4));
  const gum = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 24, v * 24, 24, 24, 3, seed + 3));
  const moss = new N.Field(F(4), F(4), (u, v) => N.fbm(u * 8, v * 8, 8, 8, 4, seed + 5));
  const pitP = Math.round(S / 3.6);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, sx = x % slab, sy = y % slab, cx = Math.floor(x / slab), cy = Math.floor(y / slab);
    const e = Math.min(sx, sy, slab - 1 - sx, slab - 1 - sy), sid = N.ihash(cx, cy, seed), sid2 = N.ihash(cx, cy, seed + 3);
    const grout = 1 - N.smooth(1.2 * k, 3.2 * k, e), cham = N.smooth(2.5 * k, 7 * k, e);
    const grain = N.ihash(x, y, seed + 2), P = N.worley(u * pitP, v * pitP, pitP, pitP, seed + 4, 1);
    const pit = 1 - N.smooth(0.08, 0.2, P.f1);
    let tone = 0.43 + 0.11 * sid + (grain - 0.5) * 0.04;
    let r = tone * (1 + 0.05 * (sid2 - 0.5)), g = tone, b = tone * (1.02 + 0.04 * (0.5 - sid2));
    const st = stain.at(u, v), gm = N.smooth(0.82, 0.88, gum.at(u, v)), wetP = N.smooth(0.62, 0.7, st), ms = N.smooth(0.55, 0.75, moss.at(u, v)) * grout;
    const dk = 1 - 0.3 * gm - 0.18 * wetP; r *= dk; g *= dk; b *= dk;
    r = N.lerp(r, 0.12, grout * 0.8); g = N.lerp(g, 0.12, grout * 0.8); b = N.lerp(b, 0.12, grout * 0.8);
    r = N.lerp(r, 0.1, ms * 0.8); g = N.lerp(g, 0.2, ms * 0.8); b = N.lerp(b, 0.07, ms * 0.8);
    const tilt = ((sx / slab - 0.5) * (sid - 0.5) + (sy / slab - 0.5) * (sid2 - 0.5)) * 0.07;
    sf.alb[i * 3] = r * (1 - 0.15 * pit); sf.alb[i * 3 + 1] = g * (1 - 0.15 * pit); sf.alb[i * 3 + 2] = b * (1 - 0.15 * pit);
    sf.hgt[i] = 0.5 + cham * 0.22 - grout * 0.12 + tilt - pit * 0.05 + (grain - 0.5) * 0.02;
    sf.rgh[i] = Math.min(0.96, 0.7 + 0.18 * grain + 0.1 * (1 - cham) + grout * 0.15 - wetP * 0.18 - gm * 0.1 - (1 - e / (slab / 2)) * 0.0 + (1 - Math.min(1, e / (slab * 0.5))) * 0.06);
  }
  return sf.build(3.4);
}

// =====================================================================================================================
//  CONCRETE — formwork panels with tie holes, pores, mottling, vertical rain/grime streaks, efflorescence
// =====================================================================================================================
export function makeConcretePBR(base = "#9a9a96"): PBRSet {
  const S = Math.min(TEX.res, 512), sf = new PBRSurface(S), seed = 21, k = S / 512, panel = S / 2;
  const c = new THREE.Color(base), br = c.r ** (1 / 2.2), bg = c.g ** (1 / 2.2), bb = c.b ** (1 / 2.2);
  const F = (q: number) => Math.max(16, (S / q) | 0);
  const mot = new N.Field(F(4), F(4), (u, v) => N.warped(u * 6, v * 6, 6, 6, 4, seed, 1.4));
  const strk = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 28, v * 2, 28, 2, 3, seed + 3));
  const eff = new N.Field(F(4), F(4), (u, v) => N.fbm(u * 5, v * 5, 5, 5, 4, seed + 7));
  const poreP = Math.round(S / 5);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, px = x % panel, py = y % panel;
    const e = Math.min(px, py, panel - 1 - px, panel - 1 - py), seam = 1 - N.smooth(1 * k, 3.4 * k, e), lip = N.smooth(3 * k, 7 * k, e);
    const grain = N.ihash(x, y, seed + 2), m = mot.at(u, v), st = strk.at(u, v), ef = N.smooth(0.66, 0.8, eff.at(u, v));
    const P = N.worley(u * poreP, v * poreP, poreP, poreP, seed + 5, 1), pore = (1 - N.smooth(0.07, 0.2, P.f1)) * N.smooth(0.35, 0.5, P.id);
    // tie holes at panel quarter points
    const tx = Math.abs(((px / panel + 0.25) % 0.5) - 0.25) * panel, ty = Math.abs(((py / panel + 0.25) % 0.5) - 0.25) * panel;
    const th = Math.hypot(((px - panel * 0.25 + panel) % (panel * 0.5)) - panel * 0.25 * 0, 0) * 0; void tx; void ty; void th;
    const qx = (px % (panel / 2)) - panel / 4, qy = (py % (panel / 2)) - panel / 4, hole = 1 - N.smooth(2.5 * k, 4.8 * k, Math.hypot(qx, qy) * (Math.abs(qx) < panel / 4 ? 1 : 1));
    const holeMask = hole * (Math.hypot(qx, qy) < 6 * k ? 1 : 0);
    const dirt = N.smooth(0.55, 0.92, st) * 0.4 + N.smooth(0.4, 0.85, m) * 0.18;
    let kc = (0.9 + 0.2 * m) * (1 - dirt) * (1 - 0.14 * pore) * (0.97 + 0.06 * grain);
    kc *= 1 - 0.5 * seam - 0.7 * holeMask;
    sf.alb[i * 3] = Math.min(1, br * kc + ef * 0.1); sf.alb[i * 3 + 1] = Math.min(1, bg * kc + ef * 0.1); sf.alb[i * 3 + 2] = Math.min(1, bb * kc * (1 - 0.03 * dirt) + ef * 0.09);
    sf.hgt[i] = 0.5 + lip * 0.04 - seam * 0.14 - pore * 0.07 - holeMask * 0.2 + (m - 0.5) * 0.04 + (grain - 0.5) * 0.015;
    sf.rgh[i] = Math.min(0.97, 0.84 + 0.1 * grain - 0.1 * (1 - m) + dirt * 0.08 + ef * 0.06 + seam * 0.06);
  }
  return sf.build(3.0);
}

// =====================================================================================================================
//  GRASS — blades (stretched noise), Worley tufts, dry patches, clover, soil showing through
// =====================================================================================================================
export function makeGrassPBR(): PBRSet {
  const S = Math.min(TEX.res, 256), sf = new PBRSurface(S), seed = 11;
  const F = (q: number) => Math.max(16, (S / q) | 0);
  const patchF = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 8, v * 8, 8, 8, 4, seed));
  const dryF = new N.Field(F(2), F(2), (u, v) => N.warped(u * 3, v * 3, 3, 3, 3, seed + 3, 1.4));
  const tuftP = Math.round(S / 7);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, t = patchF.at(u, v), dry = N.smooth(0.6, 0.78, dryF.at(u, v));
    const blade = N.fbm(u * 120, v * 16, 120, 16, 2, seed + 5), tuft = N.worley(u * tuftP, v * tuftP, tuftP, tuftP, seed + 9, 1), grain = N.ihash(x, y, seed + 2);
    const lum = 0.8 + 0.4 * blade, ao = 0.62 + 0.38 * N.smooth(0.0, 0.55, tuft.f1);
    let r = N.lerp(0.14, 0.33, t) * lum, g = N.lerp(0.26, 0.47, t) * lum, b = N.lerp(0.08, 0.14, t) * lum;
    r = N.lerp(r, 0.46, dry * 0.55); g = N.lerp(g, 0.42, dry * 0.55); b = N.lerp(b, 0.2, dry * 0.55);
    const soil = N.smooth(0.82, 0.95, 1 - t) * N.smooth(0.5, 0.9, grain);
    r = N.lerp(r, 0.22, soil * 0.5); g = N.lerp(g, 0.15, soil * 0.5); b = N.lerp(b, 0.09, soil * 0.5);
    sf.alb[i * 3] = r * ao; sf.alb[i * 3 + 1] = g * ao; sf.alb[i * 3 + 2] = b * ao;
    sf.hgt[i] = 0.35 + blade * 0.3 + (1 - tuft.f1) * 0.25 + (grain - 0.5) * 0.06;
    sf.rgh[i] = 0.86 + 0.1 * grain - dry * 0.04;
  }
  return sf.build(5.0, [1, 3, 4, 1.2]);
}

// =====================================================================================================================
//  ROOF — bitumen membrane with roll seams, gravel patches, ponding stains, rust streaks
// =====================================================================================================================
export function makeRoofPBR(): PBRSet {
  const S = Math.min(TEX.res, 256), sf = new PBRSurface(S), seed = 13;
  const F = (q: number) => Math.max(16, (S / q) | 0);
  const patchF = new N.Field(F(2), F(2), (u, v) => N.warped(u * 4, v * 4, 4, 4, 4, seed, 1.5));
  const pondF = new N.Field(F(2), F(2), (u, v) => N.warped(u * 3, v * 3, 3, 3, 3, seed + 4, 1.8));
  const rustF = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 14, v * 2, 14, 2, 3, seed + 8));
  const gravP = Math.round(S / 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, pt = patchF.at(u, v), pond = N.smooth(0.6, 0.72, pondF.at(u, v)), rust = N.smooth(0.62, 0.85, rustF.at(u, v));
    const G = N.worley(u * gravP, v * gravP, gravP, gravP, seed + 1, 0.95), grain = N.ihash(x, y, seed + 2), gravel = N.smooth(0.3, 0.6, pt) * (1 - N.smooth(0.3, 0.5, G.f1));
    const seam = 1 - N.smooth(0.8, 2.6, Math.abs(((x % (S / 4)) - 0.5)));
    let base = 0.3 + 0.07 * pt + (grain - 0.5) * 0.03;
    let r = base, g = base * 1.02, b = base * 1.06;
    const gv = 0.32 + 0.35 * G.id; r = N.lerp(r, gv, gravel * 0.85); g = N.lerp(g, gv, gravel * 0.85); b = N.lerp(b, gv * 0.96, gravel * 0.85);
    const pd = 1 - 0.38 * pond; r *= pd; g *= pd; b *= pd * 1.05;
    r = N.lerp(r, 0.36, rust * 0.35); g = N.lerp(g, 0.18, rust * 0.35); b = N.lerp(b, 0.09, rust * 0.35);
    r *= 1 - 0.4 * seam; g *= 1 - 0.4 * seam; b *= 1 - 0.4 * seam;
    sf.alb[i * 3] = r; sf.alb[i * 3 + 1] = g; sf.alb[i * 3 + 2] = b;
    sf.hgt[i] = 0.5 + gravel * (1 - G.f1) * 0.22 - seam * 0.1 + (grain - 0.5) * 0.03;
    sf.rgh[i] = N.lerp(0.88, 0.95, gravel) - pond * 0.3 - rust * 0.05 + (grain - 0.5) * 0.05;
  }
  return sf.build(3.2);
}

// =====================================================================================================================
//  METAL — brushed / weathered steel: anisotropic streaks, scratches, rust blooms (metalness drops where corroded), paint chips
// =====================================================================================================================
export function makeMetalPBR(): PBRSet {
  const S = Math.min(TEX.res, 256), sf = new PBRSurface(S), seed = 17, rnd = mulberry32(99);
  const F = (q: number) => Math.max(16, (S / q) | 0);
  const brush = new N.Field(F(1), F(1), (u, v) => N.fbm(u * 3, v * 150, 3, 150, 3, seed));
  const brush2 = new N.Field(F(1), F(1), (u, v) => N.fbm(u * 2, v * 40, 2, 40, 2, seed + 3));
  const rustF = new N.Field(F(2), F(2), (u, v) => N.warped(u * 4, v * 4, 4, 4, 4, seed + 7, 1.6));
  const chipF = new N.Field(F(2), F(2), (u, v) => N.fbm(u * 9, v * 9, 9, 9, 4, seed + 11));
  // scratches drawn as thin lines, then read back into the height / albedo layers
  const sc = mkCanvas(S), sg = sc.getContext("2d")!; sg.fillStyle = "#000"; sg.fillRect(0, 0, S, S); sg.lineCap = "round";
  for (let k = 0; k < 90; k++) { const x = rnd() * S, y = rnd() * S, a = (rnd() - 0.5) * 0.5, l = 8 + rnd() * 50; sg.strokeStyle = `rgba(255,255,255,${0.15 + rnd() * 0.5})`; sg.lineWidth = 0.5 + rnd() * 0.8; sg.beginPath(); sg.moveTo(x, y); sg.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); sg.stroke(); }
  const scr = sg.getImageData(0, 0, S, S).data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, u = x / S, v = y / S, b1 = brush.at(u, v), b2 = brush2.at(u, v), rust = N.smooth(0.6, 0.72, rustF.at(u, v)), chip = N.smooth(0.7, 0.78, chipF.at(u, v)), grain = N.ihash(x, y, seed + 2), s = scr[i * 4] / 255;
    let lum = 0.74 + 0.16 * b1 + 0.06 * (b2 - 0.5) + s * 0.1;
    let r = lum, g = lum * 0.99, b = lum * 1.02;
    r = N.lerp(r, 0.46 + 0.1 * grain, rust); g = N.lerp(g, 0.21 + 0.06 * grain, rust); b = N.lerp(b, 0.09, rust);
    r = N.lerp(r, 0.55, chip * 0.25); g = N.lerp(g, 0.55, chip * 0.25); b = N.lerp(b, 0.55, chip * 0.25);
    sf.alb[i * 3] = r; sf.alb[i * 3 + 1] = g; sf.alb[i * 3 + 2] = b;
    sf.met[i] = N.lerp(0.9 - 0.12 * b2, 0.05, rust * 0.95);
    sf.rgh[i] = Math.min(0.95, N.lerp(0.3 + 0.2 * b1 + 0.1 * b2 - s * 0.1, 0.88, rust));
    sf.hgt[i] = 0.5 + (b1 - 0.5) * 0.06 - s * 0.1 + rust * 0.1 * (0.5 + grain) - chip * 0.04;
  }
  return sf.build(2.6, [1, 2, 3, 1]);
}

/** soft round blob (contact shadows under props) */
export function makeBlobShadow() {
  const c = mkCanvas(128), g = c.getContext("2d")!;
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, "rgba(0,0,0,0.95)"); gr.addColorStop(0.55, "rgba(0,0,0,0.5)"); gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return finishTex(new THREE.CanvasTexture(c), true, false);
}

/** 4x2 particle atlas: 0 soft glow · 1 smoke puff · 2 dust speck · 3 petal · 4 ripple ring · 5 spark · 6 flame · 7 steam wisp */
export function makeParticleAtlas() {
  const T = 128, c = mkCanvas(T * 4, T * 2), g = c.getContext("2d")!; const rnd = mulberry32(42);
  const at = (i: number, fn: (cx: number, cy: number) => void) => { g.save(); g.beginPath(); g.rect((i % 4) * T, Math.floor(i / 4) * T, T, T); g.clip(); fn((i % 4) * T + T / 2, Math.floor(i / 4) * T + T / 2); g.restore(); };
  at(0, (cx, cy) => { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, T / 2); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.3, "rgba(255,255,255,0.55)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(cx - T / 2, cy - T / 2, T, T); });
  const puff = (i: number, n: number, rr: number, a: number) => at(i, (cx, cy) => { for (let k = 0; k < n; k++) { const x = cx + (rnd() - 0.5) * T * 0.5, y = cy + (rnd() - 0.5) * T * 0.5, r = rr * (0.5 + rnd() * 0.7); const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(cx - T / 2, cy - T / 2, T, T); } const m = g.createRadialGradient(cx, cy, T * 0.25, cx, cy, T / 2); m.addColorStop(0, "rgba(0,0,0,0)"); m.addColorStop(1, "rgba(0,0,0,1)"); g.globalCompositeOperation = "destination-out"; g.fillStyle = m; g.fillRect(cx - T / 2, cy - T / 2, T, T); g.globalCompositeOperation = "source-over"; });
  puff(1, 26, 30, 0.28);
  at(2, (cx, cy) => { g.fillStyle = "#fff"; g.beginPath(); g.arc(cx, cy, 14, 0, 7); g.fill(); });
  at(3, (cx, cy) => { const gr = g.createLinearGradient(cx - 30, cy, cx + 30, cy); gr.addColorStop(0, "rgba(255,255,255,0.9)"); gr.addColorStop(1, "rgba(230,230,230,0.95)"); g.fillStyle = gr; g.beginPath(); g.moveTo(cx - 30, cy + 4); g.bezierCurveTo(cx - 18, cy - 30, cx + 20, cy - 26, cx + 32, cy + 2); g.bezierCurveTo(cx + 18, cy + 22, cx - 16, cy + 22, cx - 30, cy + 4); g.fill(); });
  at(4, (cx, cy) => { g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, T * 0.36, 0, 7); g.stroke(); g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, T * 0.22, 0, 7); g.stroke(); });
  at(5, (cx, cy) => { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 22); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(cx - 40, cy - 40, 80, 80); });
  at(6, (cx, cy) => { for (let k = 0; k < 5; k++) { const gr = g.createRadialGradient(cx + (rnd() - 0.5) * 12, cy + 12 - k * 6, 0, cx, cy, 44 - k * 6); gr.addColorStop(0, `rgba(255,255,255,${0.9 - k * 0.1})`); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.beginPath(); g.moveTo(cx - 24 + k * 3, cy + 30); g.quadraticCurveTo(cx - 20, cy - 4, cx + (rnd() - 0.5) * 8, cy - 52 + k * 8); g.quadraticCurveTo(cx + 20, cy - 4, cx + 24 - k * 3, cy + 30); g.fill(); } });
  puff(7, 12, 36, 0.16);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; t.anisotropy = 4; return t;
}
