// Converts Microsoft Rocketbox FBX avatars + clips (MIT) into web GLB files.
// Usage: node convert.mjs <rocketbox-checkout> <out-dir>
// Needs: npm i fbx2gltf @gltf-transform/core @gltf-transform/extensions meshoptimizer ; pip install pillow
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTTextureWebP } from "@gltf-transform/extensions";
import { MeshoptSimplifier } from "meshoptimizer";
import { execFileSync } from "child_process";
import fs from "fs"; import path from "path"; import { createRequire } from "module";
const require = createRequire(path.join(process.cwd(), "x.js"));
const BIN = require.resolve("fbx2gltf").replace(/index\.js$/, "bin/Linux/FBX2glTF");
const [RB, OUT] = process.argv.slice(2);
const HERE = path.dirname(new URL(import.meta.url).pathname);
const roster = JSON.parse(fs.readFileSync(path.join(HERE, "roster.json")));
const names = [...new Set(Object.values(roster).flat())];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
// expression name -> ARKit shapes mixed into it
const EXPR = {
  happy: { MouthSmileLeft: 1, MouthSmileRight: 1, CheekSquintLeft: 0.5, CheekSquintRight: 0.5 },
  sad: { MouthFrownLeft: 1, MouthFrownRight: 1, BrowInnerUp: 0.8 },
  angry: { BrowDownLeft: 1, BrowDownRight: 1, NoseSneerLeft: 0.6, NoseSneerRight: 0.6, MouthPressLeft: 0.5, MouthPressRight: 0.5 },
  surprise: { BrowInnerUp: 1, BrowOuterUpLeft: 1, BrowOuterUpRight: 1, EyeWideLeft: 1, EyeWideRight: 1, JawOpen: 0.45 },
  talk: { JawOpen: 0.45, MouthFunnel: 0.25 },
  blink: { EyeBlinkLeft: 1, EyeBlinkRight: 1 },
};
const find = (dir) => { for (const g of fs.readdirSync(dir)) { const p = path.join(dir, g); for (const n of fs.readdirSync(p)) if (names.includes(n)) paths[n] = path.join(p, n); } };
const paths = {}; find(path.join(RB, "Assets/Avatars"));
fs.mkdirSync(path.join(OUT, "anim"), { recursive: true }); fs.mkdirSync("tex", { recursive: true });
for (const name of names) {
  const src = paths[name];
  execFileSync(BIN, ["-b", "-i", `${src}/Export/${name}_facial.fbx`, "-o", "raw.glb"], { stdio: "ignore" });
  execFileSync("python3", [path.join(HERE, "textures.py"), `${src}/Textures`, "tex", ...([roster.hero_ren, roster.hero_goro, roster.hero_mika].includes(name) ? ["hero"] : [])]);
  const doc = await io.read("raw.glb"), root = doc.getRoot(), buffer = root.listBuffers()[0];
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const t of root.listTextures()) t.dispose();
  const tex = (f) => fs.existsSync(`tex/${f}.webp`) ? doc.createTexture(f).setMimeType("image/webp").setImage(fs.readFileSync(`tex/${f}.webp`)) : null;
  for (const m of root.listMaterials()) {
    const part = ["head", "body", "helmet", "tools"].find((p) => m.getName().toLowerCase().includes(p)) || "opacity";
    console.log(name, "material", m.getName(), "->", part);
    m.setName(part).setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setEmissiveFactor([0, 0, 0]).setRoughnessFactor(part === "head" ? 0.9 : 1);
    m.setBaseColorTexture(tex(`${part}_color`));
    if (part !== "opacity") { m.setNormalTexture(tex(`${part}_normal`)); m.setMetallicRoughnessTexture(tex(`${part}_rough`)); }
    else m.setAlphaMode("MASK").setAlphaCutoff(0.4).setDoubleSided(true).setRoughnessFactor(0.75);
  }
  const mesh = root.listMeshes()[0];
  const meshNode = root.listNodes().find((n) => n.getMesh() === mesh);
  const lodMesh = doc.createMesh("lod1");
  let tris = [0, 0];
  for (const prim of mesh.listPrimitives()) {
    const targets = prim.listTargets();
    const byName = {};
    for (const t of targets) byName[(t.getAttribute("POSITION").getName() || "").replace(/^.*\.AK_\d+_/, "AK:")] = t;
    const count = prim.getAttribute("POSITION").getCount();
    const mixed = Object.entries(EXPR).map(([expr, mix]) => {
      const arr = new Float32Array(count * 3);
      for (const [shape, w] of Object.entries(mix)) {
        const t = byName["AK:" + shape]; if (!t) throw new Error(`${name}: missing shape ${shape}`);
        const a = t.getAttribute("POSITION"), v = [];
        for (let i = 0; i < count; i++) { a.getElement(i, v); for (let k = 0; k < 3; k++) arr[i * 3 + k] += v[k] * w; }
      }
      const acc = doc.createAccessor(expr).setType("VEC3").setArray(arr).setBuffer(buffer);
      return doc.createPrimitiveTarget(expr).setAttribute("POSITION", acc);
    });
    for (const t of targets) { prim.removeTarget(t); for (const s of t.listSemantics()) t.getAttribute(s).dispose(); t.dispose(); }
    for (const t of mixed) prim.addTarget(t);
    for (const s of ["TANGENT", "COLOR_0", "TEXCOORD_1"]) prim.getAttribute(s)?.dispose();
    // LOD1: same vertices and skin weights, fewer triangles, no expressions
    const idx = new Uint32Array(prim.getIndices().getArray());
    const pos = new Float32Array(prim.getAttribute("POSITION").getArray());
    const target = Math.floor((idx.length * 0.22) / 3) * 3;
    const [lodIdx] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.05);
    const lp = doc.createPrimitive().setMaterial(prim.getMaterial()).setIndices(doc.createAccessor().setType("SCALAR").setArray(lodIdx).setBuffer(buffer));
    for (const s of prim.listSemantics()) lp.setAttribute(s, prim.getAttribute(s));
    lodMesh.addPrimitive(lp); tris[0] += idx.length / 3; tris[1] += lodIdx.length / 3;
  }
  mesh.setName("lod0").setWeights(Object.keys(EXPR).map(() => 0)).setExtras({ targetNames: Object.keys(EXPR) });
  meshNode.setName("lod0").setWeights([]);
  const lodNode = doc.createNode("lod1").setMesh(lodMesh).setSkin(meshNode.getSkin());
  meshNode.getParentNode() ? meshNode.getParentNode().addChild(lodNode) : root.listScenes()[0].addChild(lodNode);
  for (const a of root.listAnimations()) a.dispose();
  await io.write(path.join(OUT, `${name}.glb`), doc);
  console.log(name, "tris", tris.join("/"), (fs.statSync(path.join(OUT, `${name}.glb`)).size / 1e6).toFixed(2), "MB");
  for (const f of fs.readdirSync("tex")) fs.unlinkSync("tex/" + f);
}
const CLIPS = { idle: "idle_neutral_01", look: "idle_look_around_01", walk: "walk_neutral", run: "run_neutral", sit: "sit_chair_idle_neutral_01", talk: "gestic_talk_neutral_01", phone: "cell_phone_talk_01", crouch: "crouch_idle" };
const all = fs.readdirSync(path.join(RB, "Assets/Animations"), { recursive: true }).map(String);
for (const g of ["m", "f"]) for (const [k, c] of Object.entries(CLIPS)) {
  const hit = all.filter((f) => new RegExp(`(^|/)${g}_${c}(_01)?\\.max\\.fbx$`).test(f)).sort((a, b) => a.length - b.length)[0];
  if (!hit) { console.log("no clip", g, c); continue; }
  execFileSync(BIN, ["-b", "-i", path.join(RB, "Assets/Animations", hit), "-o", path.join(OUT, "anim", `${g}_${k}.glb`)], { stdio: "ignore" });
}
// strip everything except rotation tracks and the root bone's position
for (const f of fs.readdirSync(path.join(OUT, "anim"))) {
  const d = await io.read(path.join(OUT, "anim", f));
  for (const a of d.getRoot().listAnimations()) for (const c of a.listChannels()) {
    const t = c.getTargetPath(), n = c.getTargetNode().getName();
    if (/Nub|Footsteps/.test(n) || t === "scale" || t === "weights" || (t === "translation" && n !== "Bip01")) { c.getSampler().dispose(); c.dispose(); }
  }
  const { prune, resample } = await import("@gltf-transform/functions");
  await d.transform(resample(), prune());
  await io.write(path.join(OUT, "anim", f), d);
}
