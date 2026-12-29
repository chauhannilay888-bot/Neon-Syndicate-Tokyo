import * as THREE from "three";
import { clamp, lerp, smoothstep, rand } from "./util";
import type { World } from "./world";
import { EnvProbe } from "./reflect";
import { WET } from "./pbr";
import { QUALITY, type QualityLevel } from "./config";

export type Weather = "clear" | "cloudy" | "rain" | "storm" | "fog";
const WEATHER_NAMES: Record<Weather, string> = { clear: "Clear", cloudy: "Overcast", rain: "Rain", storm: "Thunderstorm", fog: "Fog" };

const skyVert = `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }`;
const skyFrag = `
varying vec3 vDir;
uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float night; uniform float cover; uniform float time; uniform float flash;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x), mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.03; a*=0.5; } return v; }
void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  // Rayleigh-ish gradient (zenith deepens quickly, horizon is pale) + a Mie haze band that is EXACTLY the fog colour,
  // so distant towers dissolve into the sky instead of ending at a hard edge
  vec3 col = mix(horizon, zenith, pow(h, 0.42));
  col = mix(col, horizon, exp(-h * 11.0) * 0.8);
  if (d.y < 0.0) col = mix(horizon, horizon*0.42, clamp(-d.y*3.2, 0.0, 1.0));
  float sd = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(sd, 6.0) * 0.4 + pow(sd, 90.0) * 0.6 + pow(sd, 1800.0) * 14.0) * (1.0 - night*0.9);
  vec3 moonDir = -sunDir;
  float md = max(dot(d, moonDir), 0.0);
  col += vec3(0.8,0.85,1.0) * pow(md, 900.0) * 2.5 * night + vec3(0.25,0.3,0.5)*pow(md, 14.0) * 0.18 * night;
  // stars
  if (night > 0.02 && d.y > 0.0) {
    vec3 sp = floor(d * 220.0);
    float s = hash(sp);
    float tw = 0.6 + 0.4 * sin(time*3.0 + s*40.0);
    col += vec3(1.0) * step(0.9965, s) * tw * night * smoothstep(0.0, 0.25, d.y) * (1.0 - cover);
  }
  // neon city glow bleeding into the low sky
  {
    float gl = exp(-abs(d.y) * 5.5);
    float nz = noise(d.xz * 4.0 + time * 0.01);
    vec3 neon = mix(vec3(1.0, 0.22, 0.55), vec3(0.15, 0.7, 1.0), nz);
    col += neon * gl * night * (0.16 + 0.12 * nz) * (1.0 - 0.45 * cover);
  }
  // clouds
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.18) * 0.9 + vec2(time*0.004, time*0.002);
    float c = fbm(uv * 1.3);
    float thr = mix(0.62, 0.28, cover);
    float cl = smoothstep(thr, thr + 0.25, c) * smoothstep(0.0, 0.18, d.y);
    vec3 cc = mix(horizon*1.15 + vec3(0.1), vec3(1.0), 0.45) * (1.0 - 0.8*night);
    cc = mix(cc, vec3(0.35,0.37,0.42)*(1.0-0.75*night), cover*0.8);
    col = mix(col, cc, cl * (0.55 + 0.4*cover));
  }
  col += vec3(0.7,0.75,1.0) * flash * (0.4 + 0.6*h);
  gl_FragColor = vec4(col, 1.0);
}`;

export class Environment {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sky: THREE.Mesh;
  skyMat: THREE.ShaderMaterial;
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  mountain: THREE.Mesh;
  mountainMat: THREE.ShaderMaterial;
  rain: THREE.LineSegments;
  rainPos: Float32Array;
  lampLights: THREE.PointLight[] = [];
  fxLight: THREE.PointLight;
  policeLights: THREE.PointLight[] = [];
  hour = 19.4;
  day = 1;
  timeScale = 1 / 60; // hours per real second → 1 min = 1 hour-ish? (24 min per day)
  weather: Weather = "clear";
  weatherTarget: Weather = "clear";
  weatherTimer = 150;
  rainAmt = 0; cover = 0.1; fogExtra = 0; wet = 0;
  night = 1; dayF = 0; twi = 0; lightDir = new THREE.Vector3(0, 1, 0); sunVis = 0; fxActive = false;
  flash = 0; thunderCb: (() => void) | null = null; nextBolt = 8;
  sunDir = new THREE.Vector3();
  lampT = 0;
  drawDist = 1;
  probe!: EnvProbe; fill!: THREE.AmbientLight;
  envT = 99; level: QualityLevel = "high";
  time = 0;
  frozen = false;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer) {
    this.scene = scene; this.camera = camera; this.renderer = renderer;
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() }, night: { value: 0 }, cover: { value: 0 }, time: { value: 0 }, flash: { value: 0 } },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 32, 20), this.skyMat);
    this.sky.renderOrder = -100; this.sky.frustumCulled = false;
    scene.add(this.sky);
    this.hemi = new THREE.HemisphereLight(0xaac4ff, 0x404048, 0.8);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = -100; sc.right = 100; sc.top = 100; sc.bottom = -100; sc.near = 10; sc.far = 800;
    this.sun.shadow.bias = -0.0002; this.sun.shadow.normalBias = 0.15;
    scene.add(this.sun, this.sun.target);
    this.fog = new THREE.FogExp2(0x8899aa, 0.0007);
    scene.fog = this.fog;
    // Mount Fuji-like volcano
    const prof: THREE.Vector2[] = [];
    const H = 1800, Rb = 4200;
    for (let k = 0; k <= 24; k++) { const t = k / 24; prof.push(new THREE.Vector2(Rb * Math.pow(1 - t, 1.9) + (t > 0.97 ? 0 : 60 * (1 - t)), H * t)); }
    prof[prof.length - 1].x = 0;
    this.mountainMat = new THREE.ShaderMaterial({
      fog: false, depthWrite: false,
      uniforms: { haze: { value: new THREE.Color() }, light: { value: 1 }, snowLine: { value: 0.55 } },
      vertexShader: `varying float vH; varying vec3 vP; void main(){ vH = position.y/${H.toFixed(1)}; vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying float vH; varying vec3 vP; uniform vec3 haze; uniform float light; uniform float snowLine;
        float hs(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        void main(){ float n = hs(floor(vP.xz*0.004)) * 0.12; vec3 rock = vec3(0.22,0.26,0.36) + n; float snow = smoothstep(snowLine - 0.06 + n*0.8, snowLine + 0.08, vH);
          vec3 c = mix(rock, vec3(0.92,0.94,1.0), snow) * (0.35 + 0.65*light); c = mix(c, haze, smoothstep(0.55, 0.0, vH)*0.8 + 0.12); gl_FragColor = vec4(c,1.0); }`,
    });
    this.mountain = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), this.mountainMat);
    this.mountain.renderOrder = -90; this.mountain.frustumCulled = false;
    scene.add(this.mountain);
    // rain
    const RN = 3500;
    this.rainPos = new Float32Array(RN * 6);
    for (let k = 0; k < RN; k++) { const x = rand(-40, 40), y = rand(0, 40), z = rand(-40, 40); this.rainPos.set([x, y, z, x, y, z], k * 6); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaac8ff, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.rain.frustumCulled = false; this.rain.visible = false;
    scene.add(this.rain);
    // light pool
    for (let k = 0; k < 5; k++) { const l = new THREE.PointLight(0xffc880, 0, 34, 1.7); scene.add(l); this.lampLights.push(l); }
    this.fxLight = new THREE.PointLight(0xffaa55, 0, 40, 1.6); scene.add(this.fxLight);
    for (let k = 0; k < 2; k++) { const l = new THREE.PointLight(k ? 0x2255ff : 0xff2222, 0, 30, 1.8); scene.add(l); this.policeLights.push(l); }
    this.probe = new EnvProbe(renderer, scene, this.skyMat);
    this.fill = new THREE.AmbientLight(0x5a78c8, 0.1); scene.add(this.fill);
    this.applyTime(0);
  }

  get clockStr() {
    const h = Math.floor(this.hour) % 24, m = Math.floor((this.hour % 1) * 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  get volDensity() { return 0.0012 + this.rainAmt * 0.0014 + this.fogExtra * 2.4 + this.night * 0.0005 + this.cover * 0.0006; }
  get weatherName() { return WEATHER_NAMES[this.weather]; }
  setHour(h: number) { this.hour = ((h % 24) + 24) % 24; this.envT = 99; }
  setWeather(w: Weather) { this.weatherTarget = w; this.weatherTimer = 150 + rand(0, 150); }

  private tmp = new THREE.Color();
  applyTime(dt: number) {
    const a = ((this.hour - 6) / 12) * Math.PI;
    this.sunDir.set(Math.cos(a) * 0.82, Math.sin(a), 0.42).normalize();
    const e = this.sunDir.y;
    const dayF = smoothstep(-0.08, 0.3, e);
    const twi = 1 - smoothstep(0.0, 0.32, Math.abs(e + 0.02));
    this.dayF = dayF; this.twi = twi;
    this.night = 1 - smoothstep(-0.22, 0.06, e);
    const cover = this.cover;
    const zen = new THREE.Color().setRGB(lerp(0.01, 0.22, dayF), lerp(0.02, 0.46, dayF), lerp(0.07, 0.9, dayF));
    const hor = new THREE.Color().setRGB(lerp(0.035, 0.68, dayF), lerp(0.05, 0.8, dayF), lerp(0.12, 0.95, dayF));
    hor.lerp(this.tmp.setRGB(1.0, 0.42, 0.22), twi * 0.85 * (1 - cover * 0.6));
    zen.lerp(this.tmp.setRGB(0.18, 0.14, 0.4), twi * 0.5);
    // overcast
    const grey = lerp(0.08, 0.55, dayF);
    zen.lerp(this.tmp.setRGB(grey, grey * 1.02, grey * 1.1), cover * 0.75);
    hor.lerp(this.tmp.setRGB(grey * 1.25, grey * 1.28, grey * 1.35), cover * 0.7);
    const u = this.skyMat.uniforms;
    u.zenith.value.copy(zen); u.horizon.value.copy(hor);
    u.sunDir.value.copy(this.sunDir);
    u.sunColor.value.setRGB(1.0, lerp(0.55, 0.9, smoothstep(0, 0.5, e)), lerp(0.3, 0.75, smoothstep(0, 0.6, e)));
    u.night.value = this.night; u.cover.value = cover; u.time.value = this.time; u.flash.value = this.flash;
    this.fog.color.copy(hor).lerp(this.tmp.setRGB(lerp(0.03, 0.62, dayF), lerp(0.04, 0.72, dayF), lerp(0.08, 0.86, dayF)), 0.1);
    (this.scene.background as any) = null;
    // lights
    const sunUp = e > -0.04;
    const ld = sunUp ? this.sunDir : this.tmp2.copy(this.sunDir).multiplyScalar(-1);
    this.sun.position.copy(this.sun.target.position).addScaledVector(ld, 400);
    this.lightDir.copy(ld);
    this.sunVis = sunUp ? clamp(dayF, 0, 1) * (1 - cover * 0.85) : 0.1 * (1 - cover * 0.7);
    const sunI = sunUp ? dayF * (2.9 - cover * 1.7) : 0;
    const moonI = (1 - dayF) * 0.55 * (1 - cover * 0.5);
    this.sun.intensity = sunUp ? Math.max(sunI, moonI * smoothstep(-0.04, -0.15, e)) : moonI;
    this.sun.color.setRGB(sunUp ? 1 : 0.55, sunUp ? lerp(0.62, 0.97, smoothstep(0, 0.45, e)) : 0.65, sunUp ? lerp(0.4, 0.92, smoothstep(0, 0.55, e)) : 0.95);
    // fill: shadows stay cool (sky-tinted) and readable, never pitch black. Hemisphere = blue sky / warm dim ground bounce.
    this.hemi.intensity = lerp(0.42, 0.58, dayF) * (1 - cover * 0.1) + this.flash * 2;
    this.hemi.color.copy(zen).lerp(this.tmp.setRGB(0.62, 0.74, 1.0), 0.55 + 0.25 * dayF);
    this.hemi.groundColor.setRGB(lerp(0.11, 0.26, dayF), lerp(0.095, 0.22, dayF), lerp(0.085, 0.17, dayF));
    this.fill.intensity = lerp(0.24, 0.07, dayF) + twi * 0.04;
    this.fill.color.setRGB(lerp(0.3, 0.42, dayF), lerp(0.42, 0.56, dayF), lerp(0.78, 0.9, dayF));
    // ACES filmic exposure: lifted at night (neon city), restrained by day so sunlit walls keep texture instead of clipping
    this.renderer.toneMappingExposure = lerp(1.32, 0.9, dayF) * (1 + twi * 0.06);
    (this.scene as any).environmentIntensity = lerp(0.7, 1.15, dayF) * (1 - cover * 0.3) + this.flash * 1.5;
    this.mountainMat.uniforms.haze.value.copy(hor);
    this.mountainMat.uniforms.light.value = dayF * 0.9 + 0.12;
    void dt;
  }
  private tmp2 = new THREE.Vector3();

  update(dt: number, world: World, focus: THREE.Vector3, gameDt: number) {
    this.time += dt;
    if (!this.frozen) this.hour = (this.hour + gameDt * this.timeScale * 1.0 * 1) % 24;
    if (this.hour < gameDt * this.timeScale && this.hour >= 0 && Math.floor(this.hour) === 0 && this.hour < 0.02) this.day++;
    // weather
    this.weatherTimer -= gameDt;
    if (this.weatherTimer <= 0) {
      const r = Math.random();
      const next: Weather = r < 0.42 ? "clear" : r < 0.62 ? "cloudy" : r < 0.82 ? "rain" : r < 0.92 ? "storm" : "fog";
      this.setWeather(next);
    }
    if (this.weatherTarget !== this.weather && this.rainAmt < 0.02 && this.weather !== "fog") this.weather = this.weatherTarget;
    const tgt = this.weatherTarget;
    const rainT = tgt === "rain" ? 0.7 : tgt === "storm" ? 1 : 0;
    const coverT = tgt === "clear" ? 0.08 : tgt === "cloudy" ? 0.7 : tgt === "fog" ? 0.45 : 0.95;
    const fogT = tgt === "fog" ? 0.0042 : 0;
    this.rainAmt += (rainT - this.rainAmt) * Math.min(1, dt * 0.2);
    this.cover += (coverT - this.cover) * Math.min(1, dt * 0.15);
    this.fogExtra += (fogT - this.fogExtra) * Math.min(1, dt * 0.15);
    if (Math.abs(this.rainAmt - rainT) < 0.03 && this.weather !== tgt) this.weather = tgt;
    this.weather = Math.abs(this.cover - coverT) < 0.15 || this.rainAmt > 0.1 ? tgt : this.weather;
    this.wet += ((this.rainAmt > 0.1 ? 1 : 0) - this.wet) * Math.min(1, dt * (this.rainAmt > 0.1 ? 0.1 : 0.02));
    // lightning
    this.flash = Math.max(0, this.flash - dt * 2.5);
    if (tgt === "storm") {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) { this.nextBolt = rand(5, 16); this.flash = 1; setTimeout(() => this.thunderCb?.(), rand(400, 2500)); }
    }
    this.applyTime(dt);
    this.fog.density = ((0.00072 + this.rainAmt * 0.0005 + this.fogExtra) / Math.max(0.5, this.drawDist) + this.night * 0.00015) * (this.fxActive ? 0.45 : 1);
    // follow focus
    this.sky.position.copy(this.camera.position);
    this.mountain.position.set(this.camera.position.x - 5600, -60, this.camera.position.z + 2200);
    { const tx = (2 * QUALITY[this.level].shadowRange) / this.sun.shadow.mapSize.x; this.sun.target.position.set(Math.round(focus.x / tx) * tx, 0, Math.round(focus.z / tx) * tx); }
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir.y > -0.04 ? this.sunDir : this.tmp2.copy(this.sunDir).multiplyScalar(-1), 400);
    // wet roads
    const road = world.mats.road as THREE.MeshStandardMaterial;
    road.roughness = lerp(0.88, 0.22, this.wet); road.color.setScalar(lerp(1, 0.62, this.wet));
    road.envMapIntensity = 1 + this.wet;
    (world.mats.water as THREE.MeshStandardMaterial).color.setRGB(lerp(0.01, 0.05, this.dayF) , lerp(0.04, 0.2, this.dayF), lerp(0.07, 0.32, this.dayF));
    // rain
    this.rain.visible = this.rainAmt > 0.03;
    if (this.rain.visible) {
      (this.rain.material as THREE.LineBasicMaterial).opacity = 0.12 + this.rainAmt * 0.3;
      const p = this.rainPos, cx = this.camera.position.x, cy = this.camera.position.y, cz = this.camera.position.z;
      const n = Math.floor(p.length / 6 * this.rainAmt);
      for (let k = 0; k < p.length / 6; k++) {
        const o = k * 6;
        if (k > n) { p[o + 1] = p[o + 4] = -999; continue; }
        let y = p[o + 1] - dt * 38;
        if (y < cy - 25 || y < -2) y += 60;
        let x = p[o] - dt * 4, z = p[o + 2];
        if (x - cx < -40) x += 80; if (x - cx > 40) x -= 80; if (z - cz < -40) z += 80; if (z - cz > 40) z -= 80;
        if (y > cy + 35) y -= 60;
        p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = x + 0.12; p[o + 4] = y + 1.1; p[o + 5] = z;
      }
      // place relative to camera: rainPos stored in world coords; initial fill near origin → recentre once
      (this.rain.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      if (!this.rainInit) { this.rainInit = true; for (let k = 0; k < p.length / 6; k++) { const o = k * 6; p[o] += cx; p[o + 2] += cz; p[o + 1] += cy - 10; } }
    }
    // procedural PMREM environment: refresh on its own schedule (sky + neon bounce + skyline + ground)
    this.probe.tick(dt, this);
    WET.uWet.value = this.wet; WET.uRain.value = this.rainAmt;
    // lamp light assignment
    this.lampT -= dt;
    if (this.lampT <= 0) {
      this.lampT = 0.3;
      const night = this.night;
      const cand: { d: number; x: number; z: number }[] = [];
      if (night > 0.04 || this.cover > 0.8) for (const l of world.lamps) { const dx = l.x - focus.x, dz = l.z - focus.z, d = dx * dx + dz * dz; if (d < 60 * 60) cand.push({ d, x: l.x, z: l.z }); }
      cand.sort((a, b) => a.d - b.d);
      this.lampLights.forEach((pl, k) => {
        const c = cand[k];
        if (!c) { pl.intensity = 0; return; }
        pl.position.set(c.x, 7, c.z); pl.intensity = 28 * Math.max(night, 0.2) ; pl.visible = true;
      });
    }
  }
  rainInit = false;

  refreshEnv() { this.probe.refresh(this); }

  /** tight, texel-stable shadow frustum around the player; bias tuned per shadow type to avoid acne without peter-panning */
  applyShadowQuality(level: QualityLevel, software = false) {
    const q = { ...QUALITY[level] }, sh = this.sun.shadow, R = q.shadowRange;
    if (software) q.shadowMap = Math.min(q.shadowMap, 2048); // CPU rasterisers: keep the shadow RT small
    this.level = level; sh.camera.left = -R; sh.camera.right = R; sh.camera.top = R; sh.camera.bottom = -R; sh.camera.near = 20; sh.camera.far = 700; sh.camera.updateProjectionMatrix();
    sh.mapSize.set(q.shadowMap, q.shadowMap);
    sh.radius = q.shadowRadius; sh.blurSamples = q.shadowType === "vsm" ? 16 : 8;
    const texel = (2 * R) / q.shadowMap;
    sh.bias = q.shadowType === "vsm" ? -0.00008 : -0.00025;
    sh.normalBias = Math.max(0.06, texel * (q.shadowType === "vsm" ? 2.0 : 3.2));
    this.probe.setLevel(level);
  }

  setQuality(draw: number) { this.drawDist = draw; }
  clampHelper(v: number) { return clamp(v, 0, 1); }
}
