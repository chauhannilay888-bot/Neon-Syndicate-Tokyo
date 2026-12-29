import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { WATER_Y, QUALITY, type QualityLevel } from "./config";
import { NOISE_GLSL } from "./pbr";
import { mulberry32, lerp, clamp } from "./util";

// =====================================================================================================================
//  PROCEDURAL ENVIRONMENT PROBE → PMREM
//  A small stylised "Tokyo from street level" scene is rendered into a cube, prefiltered with PMREM and used as
//  scene.environment: every PBR surface (glass, wet asphalt, car clearcoat, metal) reflects physically plausible
//  surroundings instead of flat grey — sky dome, sun, warm/cool neon bounce around the horizon, a lit skyline of
//  towers with windows, and dark light-absorbing ground with a warm sodium-lamp bounce.
// =====================================================================================================================
const NEON_PALETTE = [[1.0, 0.16, 0.55], [0.1, 0.8, 1.0], [1.0, 0.72, 0.18], [0.55, 0.25, 1.0], [0.25, 1.0, 0.55], [1.0, 0.3, 0.2], [0.3, 0.55, 1.0]];

export class EnvProbe {
  pmrem: THREE.PMREMGenerator;
  scene = new THREE.Scene();
  rt: THREE.WebGLRenderTarget | null = null;
  skyMat: THREE.ShaderMaterial;
  neon: { mat: THREE.MeshBasicMaterial; base: THREE.Color; k: number }[] = [];
  cityMat = new THREE.MeshBasicMaterial({ color: 0x050608 });
  winMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  groundMat: THREE.MeshBasicMaterial;
  sunMesh: THREE.Mesh;
  timer = 999; size = 256; interval = 20; level: QualityLevel = "high";

  constructor(private renderer: THREE.WebGLRenderer, private target: THREE.Scene, sky: THREE.ShaderMaterial) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.skyMat = sky.clone();
    this.skyMat.side = THREE.BackSide; this.skyMat.depthTest = false; this.skyMat.depthWrite = false;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 20), this.skyMat); dome.renderOrder = -100; this.scene.add(dome);
    const rnd = mulberry32(2026);
    // glow sprite used for neon blobs / lamp bounce
    const gc = document.createElement("canvas"); gc.width = gc.height = 128; const g = gc.getContext("2d")!;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,0.5)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const glow = new THREE.CanvasTexture(gc);
    // ---- neon bounce ring (warm/cool signage light spilling from the street canyon) ----
    for (let k = 0; k < 30; k++) {
      const a = (k / 30) * Math.PI * 2 + rnd() * 0.15, e = 0.02 + rnd() * 0.42, r = 88, size = 14 + rnd() * 34;
      const c = NEON_PALETTE[Math.floor(rnd() * NEON_PALETTE.length)], col = new THREE.Color(c[0], c[1], c[2]);
      const mat = new THREE.MeshBasicMaterial({ map: glow, color: col.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size * (0.5 + rnd() * 0.8)), mat);
      m.position.set(Math.cos(e) * Math.cos(a) * r, Math.sin(e) * r, Math.cos(e) * Math.sin(a) * r); m.lookAt(0, 0, 0); m.renderOrder = 5;
      this.scene.add(m); this.neon.push({ mat, base: col, k: 0.7 + rnd() * 0.6 });
    }
    // ---- skyline: dark towers + lit windows ----
    const towers = new THREE.Group();
    const winGeo = new THREE.PlaneGeometry(1, 1), winInst = new THREE.InstancedMesh(winGeo, this.winMat, 900); const d = new THREE.Object3D(); let wn = 0;
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2 + rnd() * 0.08, r = 62 + rnd() * 30, w = 7 + rnd() * 16, h = 10 + Math.pow(rnd(), 1.6) * 80, dd = 7 + rnd() * 14;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), this.cityMat); b.position.set(Math.cos(a) * r, h / 2 - 6, Math.sin(a) * r); b.lookAt(0, h / 2 - 6, 0); towers.add(b);
      for (let q = 0; q < 14 && wn < 900; q++) { // window strips on the face looking at the origin
        const fx = (rnd() - 0.5) * (w - 1.5), fy = (rnd() - 0.5) * (h - 3);
        d.position.set(fx, fy, dd / 2 + 0.05); d.scale.set(0.9 + rnd() * 1.6, 0.6 + rnd() * 0.5, 1); d.rotation.set(0, Math.PI, 0); d.updateMatrix();
        const holder = new THREE.Object3D(); holder.position.copy(b.position); holder.quaternion.copy(b.quaternion); holder.updateMatrix();
        const m4 = new THREE.Matrix4().multiplyMatrices(holder.matrix, d.matrix); winInst.setMatrixAt(wn, m4);
        winInst.setColorAt(wn, new THREE.Color(rnd() < 0.7 ? 1.0 : 0.6, rnd() < 0.7 ? 0.8 : 0.9, rnd() < 0.7 ? 0.5 : 1.0)); wn++;
      }
    }
    winInst.count = wn; winInst.instanceMatrix.needsUpdate = true; if (winInst.instanceColor) winInst.instanceColor.needsUpdate = true;
    this.scene.add(towers, winInst);
    // ---- ground: dark, light-absorbing asphalt with a warm sodium-lamp bounce pool ----
    const gc2 = document.createElement("canvas"); gc2.width = gc2.height = 256; const g2 = gc2.getContext("2d")!;
    const gg = g2.createRadialGradient(128, 128, 0, 128, 128, 128); gg.addColorStop(0, "rgba(255,170,90,1)"); gg.addColorStop(0.45, "rgba(120,80,60,0.9)"); gg.addColorStop(1, "rgba(24,24,30,1)");
    g2.fillStyle = gg; g2.fillRect(0, 0, 256, 256);
    this.groundMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(gc2), color: 0x222222 });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(110, 48), this.groundMat); ground.rotation.x = -Math.PI / 2; ground.position.y = -6; ground.renderOrder = 1; this.scene.add(ground);
    // ---- sun disc ----
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 7, 5.5) })); this.sunMesh.renderOrder = 6; this.scene.add(this.sunMesh);
  }

  setLevel(level: QualityLevel) { const q = QUALITY[level]; this.level = level; this.size = q.envSize; this.interval = q.envInterval; this.timer = 999; }

  /** re-light the probe scene from the live sky state and re-prefilter */
  refresh(env: any) {
    const u = this.skyMat.uniforms, s = env.skyMat.uniforms;
    for (const k of Object.keys(s)) { const v = s[k].value; if (v && v.copy) u[k].value.copy(v); else u[k].value = v; }
    const n = env.night, day = env.dayF, cover = env.cover, wet = env.wet;
    // neon ring: dim by day, blaze at night, brighter & smeared when wet
    for (const b of this.neon) b.mat.color.copy(b.base).multiplyScalar(b.k * (0.12 + n * 2.6 + wet * 0.6) * (1 - cover * 0.2));
    // skyline silhouette fades toward the horizon colour (aerial perspective)
    const hor = u.horizon.value as THREE.Color;
    this.cityMat.color.setRGB(lerp(0.012, hor.r * 0.45, 0.35 + day * 0.25), lerp(0.014, hor.g * 0.45, 0.35 + day * 0.25), lerp(0.02, hor.b * 0.5, 0.35 + day * 0.25));
    this.winMat.color.setScalar(0.04 + n * 3.2);
    // ground: absorbs light; warm lamp bounce at night, neutral grey-brown by day; darker & glossier when wet
    this.groundMat.color.setRGB(lerp(0.2, 0.55, day) * (1 - wet * 0.35), lerp(0.2, 0.5, day) * (1 - wet * 0.35), lerp(0.22, 0.45, day) * (1 - wet * 0.35));
    const sd: THREE.Vector3 = env.sunDir;
    this.sunMesh.position.copy(sd).multiplyScalar(90); (this.sunMesh.material as THREE.MeshBasicMaterial).color.setRGB(8, 7, 5.5).multiplyScalar(day * (1 - cover * 0.85)); this.sunMesh.visible = sd.y > -0.05 && day > 0.05;
    try {
      const rt = this.pmrem.fromScene(this.scene, 0, 0.1, 400, { size: this.size } as any);
      const old = this.rt; this.rt = rt; this.target.environment = rt.texture;
      if (old) old.dispose();
    } catch { /* ignore */ }
    this.timer = 0;
  }
  tick(dt: number, env: any) { this.timer += dt; if (this.timer > this.interval) this.refresh(env); }
}

// =====================================================================================================================
//  PLANAR REFLECTIONS — mirrored-camera render of the real scene for (a) the sea and (b) a transparent layer over the
//  asphalt that appears only where the surface is wet (same domain-warped puddle mask as the road material's shader)
// =====================================================================================================================
const VERT = /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vProj; varying vec3 vWorld;
void main(){
  vProj = textureMatrix * vec4(position, 1.0);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const ROAD_FRAG = /* glsl */ `
uniform sampler2D tDiffuse; uniform vec3 color; uniform float time; uniform float wet; uniform float rain; uniform float night; uniform vec3 camPos; uniform float strength;
varying vec4 vProj; varying vec3 vWorld;
${NOISE_GLSL}
void main(){
  vec3 toCam = camPos - vWorld; float dist = length(toCam); vec3 V = toCam / dist;
  float pud = puddleMask(vWorld.xz, wet) * smoothstep(0.03, 0.25, wet);
  float damp = wet * (1.0 - pud);
  float grain = wfbm(vWorld.xz * 1.3);
  vec2 rip = rainRipples(vWorld.xz, time, rain) * pud * exp(-dist * 0.075);
  vec2 d = vec2(wvn(vWorld.xz * 0.9) - 0.5, wvn(vWorld.xz * 0.9 + 19.0) - 0.5) * (0.003 + 0.006 * damp) + rip * 0.014;
  vec4 uv = vProj; uv.xy += d * uv.w * (1.0 + 10.0 / (10.0 + dist * 0.05));
  vec3 refl = texture2DProj(tDiffuse, uv).rgb;
  vec4 uv2 = uv; uv2.xy += vec2(0.004, 0.0) * uv.w * (1.0 - pud);
  refl = mix(refl, texture2DProj(tDiffuse, uv2).rgb, 0.5 * (1.0 - pud));      // rough (damp) asphalt smears the mirror
  float fres = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
  float base = mix(0.03, 0.3, wet) * (0.7 + 0.6 * grain);                      // dry asphalt: almost no mirror; damp: glossy sheen
  float a = fres * (base + pud * 0.85) * strength * exp(-dist * 0.0012);
  gl_FragColor = vec4(refl, clamp(a, 0.0, 0.92));
}`;

const WATER_FRAG = /* glsl */ `
uniform sampler2D tDiffuse; uniform sampler2D normalMap; uniform vec3 color; uniform float time; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunVis;
uniform vec3 camPos; uniform vec3 fogColor; uniform float fogDensity; uniform float night; uniform vec3 deep; uniform vec3 shallow; uniform float rain;
varying vec4 vProj; varying vec3 vWorld;
${NOISE_GLSL}
void main(){
  vec3 toCam = camPos - vWorld; float dist = length(toCam); vec3 V = toCam / dist;
  vec2 p = vWorld.xz;
  vec3 n1 = texture2D(normalMap, p * 0.035 + vec2(time * 0.018, time * 0.011)).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(normalMap, p * 0.09 - vec2(time * 0.014, -time * 0.02)).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(normalMap, p * 0.31 + vec2(time * 0.05, time * 0.03)).xyz * 2.0 - 1.0;
  float amp = 0.22 + rain * 0.25;
  vec3 N = normalize(vec3((n1.x + n2.x * 0.7 + n3.x * 0.35) * amp, 1.0, (n1.y + n2.y * 0.7 + n3.y * 0.35) * amp));
  vec4 uv = vProj; uv.xy += N.xz * 0.075 * uv.w / (1.0 + dist * 0.004);
  vec3 refl = texture2DProj(tDiffuse, uv).rgb;
  float cosv = clamp(dot(V, N), 0.0, 1.0);
  float fres = 0.025 + 0.975 * pow(1.0 - cosv, 5.0);
  vec3 body = mix(shallow, deep, clamp(dist * 0.002, 0.0, 1.0));
  vec3 col = mix(body, refl, clamp(fres * 1.15, 0.0, 1.0));
  vec3 H = normalize(sunDir + V);
  float spec = pow(max(dot(N, H), 0.0), 300.0) * 9.0 + pow(max(dot(N, H), 0.0), 40.0) * 0.25;
  col += sunColor * spec * sunVis;
  float foam = smoothstep(0.78, 1.0, wvn(p * 0.8 + time * 0.2)) * 0.08;
  col += foam * (1.0 - night * 0.8);
  float f = 1.0 - exp(-fogDensity * fogDensity * dist * dist);
  col = mix(col, fogColor, clamp(f, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}`;

export class PlanarReflections {
  road: Reflector | null = null;
  water: Reflector | null = null;
  enabled = false;
  skip = 1; tick = 0;
  hide: THREE.Object3D[] = [];
  private waterNormal: THREE.Texture;
  private worldWater: THREE.Mesh;
  quality: QualityLevel = "high";

  constructor(private scene: THREE.Scene, worldWater: THREE.Mesh, waterNormal: THREE.Texture, hide: THREE.Object3D[]) {
    this.worldWater = worldWater;
    this.hide = hide;
    this.waterNormal = waterNormal.clone();
    this.waterNormal.wrapS = this.waterNormal.wrapT = THREE.RepeatWrapping;
    this.waterNormal.repeat.set(1, 1);
    this.waterNormal.needsUpdate = true;
  }

  private wrap(r: Reflector, extraHide: () => THREE.Object3D[]) {
    const orig = r.onBeforeRender.bind(r);
    r.onBeforeRender = ((renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, ...rest: any[]) => {
      if (!this.enabled) return;
      this.tick++;
      const first = !(r as any).__rendered;
      if (!first && this.skip > 1 && this.tick % this.skip !== 0) return;
      (r as any).__rendered = true;
      const list = [...this.hide, ...extraHide()];
      const prev = list.map((o) => o.visible);
      list.forEach((o) => (o.visible = false));
      (orig as any)(renderer, scene, camera, ...rest);
      list.forEach((o, i) => (o.visible = prev[i]));
    }) as any;
  }

  build(w: number, h: number, quality: QualityLevel) {
    this.dispose();
    this.quality = quality;
    const Q = QUALITY[quality];
    const tw = Math.max(256, Math.floor(w * Q.reflectScale)), th = Math.max(144, Math.floor(h * Q.reflectScale));
    const ms = Q.msaa >= 4 ? 2 : 0;
    const roadShader = {
      name: "RoadMirror",
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, time: { value: 0 }, wet: { value: 0 }, rain: { value: 0 }, night: { value: 0 }, camPos: { value: new THREE.Vector3() }, strength: { value: 1 } },
      vertexShader: VERT, fragmentShader: ROAD_FRAG,
    };
    this.road = new Reflector(new THREE.PlaneGeometry(2700, 2700), { textureWidth: tw, textureHeight: th, clipBias: 0.003, shader: roadShader, multisample: ms });
    this.road.rotation.x = -Math.PI / 2; this.road.position.set(0, 0.04, 0);
    const rm = this.road.material as THREE.ShaderMaterial;
    rm.transparent = true; rm.depthWrite = false; rm.polygonOffset = true; rm.polygonOffsetFactor = -2; rm.polygonOffsetUnits = -4;
    this.road.renderOrder = 2; this.road.frustumCulled = false;
    this.scene.add(this.road);
    const waterShader = {
      name: "SeaMirror",
      uniforms: {
        color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, normalMap: { value: this.waterNormal }, time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 1, 1) }, sunVis: { value: 1 },
        camPos: { value: new THREE.Vector3() }, fogColor: { value: new THREE.Color(0.5, 0.6, 0.7) }, fogDensity: { value: 0.0007 }, night: { value: 0 }, deep: { value: new THREE.Color(0.01, 0.05, 0.09) }, shallow: { value: new THREE.Color(0.03, 0.16, 0.2) }, rain: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: WATER_FRAG,
    };
    this.water = new Reflector(new THREE.PlaneGeometry(14000, 14000), { textureWidth: tw, textureHeight: th, clipBias: 0.003, shader: waterShader, multisample: ms });
    this.water.rotation.x = -Math.PI / 2; this.water.position.set(0, WATER_Y, 0); this.water.frustumCulled = false;
    this.scene.add(this.water);
    (this.water.material as THREE.ShaderMaterial).uniforms.normalMap.value = this.waterNormal;
    this.wrap(this.road, () => []);
    this.wrap(this.water, () => (this.road ? [this.road] : []));
    this.skip = Q.reflectSkip;
    this.setEnabled(Q.reflections);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (this.road) this.road.visible = on;
    if (this.water) this.water.visible = on;
    this.worldWater.visible = !on;
  }

  resize(w: number, h: number) {
    const s = QUALITY[this.quality].reflectScale;
    for (const r of [this.road, this.water]) r?.getRenderTarget().setSize(Math.max(256, Math.floor(w * s)), Math.max(144, Math.floor(h * s)));
  }

  update(time: number, camera: THREE.Camera, env: any) {
    if (!this.enabled || !this.road || !this.water) return;
    const ru = (this.road.material as THREE.ShaderMaterial).uniforms;
    ru.time.value = time; ru.wet.value = env.wet; ru.rain.value = env.rainAmt; ru.night.value = env.night; ru.camPos.value.copy(camera.position);
    ru.strength.value = 0.9 + env.night * 0.5;
    const wu = (this.water.material as THREE.ShaderMaterial).uniforms;
    wu.time.value = time; wu.camPos.value.copy(camera.position); wu.night.value = env.night; wu.rain.value = env.rainAmt;
    wu.sunDir.value.copy(env.lightDir); wu.sunColor.value.copy(env.sun.color).multiplyScalar(Math.max(0.2, env.sun.intensity * 0.6)); wu.sunVis.value = env.sunVis;
    wu.fogColor.value.copy(env.fog.color); wu.fogDensity.value = env.fog.density * 1.4;
    wu.deep.value.setRGB(0.004 + 0.02 * env.dayF, 0.02 + 0.08 * env.dayF, 0.04 + 0.14 * env.dayF);
    wu.shallow.value.setRGB(0.01 + 0.04 * env.dayF, 0.05 + 0.2 * env.dayF, 0.07 + 0.22 * env.dayF);
  }

  dispose() {
    for (const r of [this.road, this.water]) { if (!r) continue; this.scene.remove(r); r.getRenderTarget().dispose(); (r.material as THREE.Material).dispose(); r.geometry.dispose(); }
    this.road = null; this.water = null;
  }
}
void clamp;
