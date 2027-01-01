// Skinned human characters (Microsoft Rocketbox avatars, MIT) — loading, cloning, clips.
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import roster from "./roster.json";

export type ClipName = "idle" | "look" | "walk" | "run" | "sit" | "talk" | "phone" | "crouch";
const CLIPS: ClipName[] = ["idle", "look", "walk", "run", "sit", "talk", "phone", "crouch"];
export type Pool = "civ_m" | "civ_f" | "biz_m" | "biz_f" | "worker" | "cop" | "swat" | "gang";

export interface ClipInfo { clip: THREE.AnimationClip; speed: number }
const models = new Map<string, GLTF>();
const clips: Record<string, Partial<Record<ClipName, ClipInfo>>> = { m: {}, f: {} };
const loader = new GLTFLoader();
const url = (p: string) => `${import.meta.env.BASE_URL}characters/${p}`;

async function load(path: string, tries = 3): Promise<GLTF> {
  for (let i = 1; ; i++) {
    try { return await loader.loadAsync(url(path)); }
    catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 600 * i)); }
  }
}

/** Keep rotations plus the root bone's height; strip forward travel (the game moves characters itself). */
function prepareClip(g: GLTF, name: string): ClipInfo {
  const src = g.animations[0];
  let speed = 0;
  const tracks = src.tracks.filter((t) => !/MotionExtraction|Mouth|Upperlip|UpperLip|BottomLip|Tongue/.test(t.name)).map((t) => {
    if (!t.name.endsWith(".position")) return t;
    const v = t.values.slice(), n = v.length;
    if (src.duration > 0) speed = Math.hypot(v[n - 3] - v[0], v[n - 1] - v[2]) / src.duration;
    for (let i = 0; i < n; i += 3) { v[i] = v[0]; v[i + 2] = v[2]; }
    return new THREE.VectorKeyframeTrack(t.name, t.times as any, v as any);
  });
  return { clip: new THREE.AnimationClip(name, src.duration, tracks), speed };
}

export const modelFiles = (): string[] => [...new Set(Object.values(roster).flat() as string[])];
export const isLoaded = (n: string) => models.has(n);

export async function ensureModel(name: string) { try { await loadModel(name); } catch (e) { console.warn("character failed to load", name, e); } }
async function loadModel(name: string) {
  if (models.has(name)) return;
  const g = await load(`${name}.glb`);
  g.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    mat.envMapIntensity = 0.85;
    if (mat.map) mat.map.anisotropy = 4;
    if (mat.name === "body") addClothingTintSupport(mat);
  });
  models.set(name, g);
}

/** Resolves once the heroes, police and a street crowd are ready; the rest streams in behind. */
export async function preloadCharacters(onProgress: (p: number) => void) {
  const r = roster as any;
  const first = [r.hero_ren, r.hero_goro, r.hero_mika, ...r.civ_m.slice(0, 3), ...r.civ_f.slice(0, 3), r.biz_m[0], r.biz_f[0], r.worker[0], r.cop[0], r.swat[0], r.gang[0]];
  let done = 0; const total = first.length + CLIPS.length * 2;
  const tick = () => onProgress(++done / total);
  await Promise.all([
    ...(["m", "f"] as const).flatMap((s) => CLIPS.map(async (c) => { clips[s][c] = prepareClip(await load(`anim/${s}_${c}.glb`), c); tick(); })),
    ...first.map(async (n) => { await loadModel(n); tick(); }),
  ]);
  void (async () => {
    for (const n of modelFiles()) { try { await loadModel(n); } catch (e) { console.warn("character failed to load", n, e); } }
  })();
}

const uses = new Map<string, number>();
/** Least-used loaded model of a pool, so neighbours rarely look alike. */
export function pickModel(pool: Pool): string {
  const all = (roster as any)[pool] as string[];
  const ready = all.filter(isLoaded);
  const list = ready.length ? ready : all;
  const min = Math.min(...list.map((n) => uses.get(n) || 0));
  const best = list.filter((n) => (uses.get(n) || 0) === min);
  const n = best[Math.floor(Math.random() * best.length)];
  uses.set(n, (uses.get(n) || 0) + 1);
  return n;
}
export const heroModel = (i: number): string => [roster.hero_ren, roster.hero_goro, roster.hero_mika][i];

export function instantiate(name: string) {
  const g = models.get(name) || models.get(roster.hero_ren)!;
  const scene = cloneSkinned(g.scene) as THREE.Group;
  const lod: THREE.SkinnedMesh[][] = [[], []];
  const bones = new Map<string, THREE.Bone>();
  scene.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone);
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    let p: THREE.Object3D | null = m;
    while (p && !/^lod\d/.test(p.name)) p = p.parent;
    lod[p?.name.startsWith("lod1") ? 1 : 0].push(m);
  });
  // one skeleton per person instead of one per mesh part
  const all = lod[0].concat(lod[1]);
  for (const m of all.slice(1)) if (m.skeleton !== all[0].skeleton && m.skeleton.bones.length === all[0].skeleton.bones.length) m.bind(all[0].skeleton, m.bindMatrix);
  const sex = /Female/.test(name) ? "f" : "m";
  return { scene, lod, bones, clips: clips[sex] as Record<ClipName, ClipInfo> };
}

// ---------- clothing colours (tailor shop) ----------
export interface TintUniforms { uTop: { value: THREE.Color }; uBottom: { value: THREE.Color }; uAmt: { value: THREE.Vector2 } }
/** Recolours cloth above/below the waist and leaves skin-toned pixels alone. Untinted unless uAmt > 0. */
function addClothingTintSupport(mat: THREE.MeshStandardMaterial) {
  const u: TintUniforms = { uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uAmt: { value: new THREE.Vector2() } };
  mat.userData.tint = u;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying float vBodyY;")
      .replace("#include <skinning_vertex>", "vBodyY = (modelMatrix * vec4(position,1.0)).y - modelMatrix[3].y;\n#include <skinning_vertex>");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vBodyY;\nuniform vec3 uTop; uniform vec3 uBottom; uniform vec2 uAmt;")
      .replace("#include <map_fragment>", `#include <map_fragment>
      {
        vec3 c = diffuseColor.rgb;
        bool skin = c.r > c.g * 1.15 && c.g > c.b * 1.05 && c.r > 0.12;
        bool upper = vBodyY > 0.98;
        float amt = upper ? uAmt.x : uAmt.y;
        if (!skin && amt > 0.0 && vBodyY > 0.12) {
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(c, (upper ? uTop : uBottom) * (0.25 + l * 2.2), amt);
        }
      }`);
  };
}
