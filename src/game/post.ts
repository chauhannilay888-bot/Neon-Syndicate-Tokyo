import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/**
 * DepthFXPass — one full-screen pass that uses the scene depth buffer to add:
 *   • screen-space ambient occlusion (contact shadows / depth cues)
 *   • raymarched volumetric fog (height falloff, animated 3D noise, sun in-scattering, neon-tinted night mist)
 *   • screen-space light shafts (god rays) from the sun
 */
const FX_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse; uniform sampler2D tDepth;
uniform mat4 projInv; uniform mat4 camWorld; uniform vec3 camPos;
uniform vec2 resolution; uniform float time;
uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunVis;
uniform vec3 fogColor; uniform float fogDensity; uniform float fogHeight; uniform float fogMaxDist;
uniform float night; uniform float rain; uniform vec2 sunScreen; uniform float rayStrength;
uniform float aoStrength; uniform float aoRadius; uniform float projScale; uniform float volSteps; uniform vec3 wind;
varying vec2 vUv;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash13(i), hash13(i+vec3(1,0,0)), f.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z);
}
vec3 viewPosAt(vec2 uv, out float rawDepth){
  rawDepth = texture2D(tDepth, uv).x;
  vec4 ndc = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 v = projInv * ndc; return v.xyz / v.w;
}
float henyey(float cosT, float g){ float g2 = g*g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0*g*cosT, 1.5)); }

void main(){
  vec4 base = texture2D(tDiffuse, vUv);
  vec3 col = base.rgb;
  float d0; vec3 P = viewPosAt(vUv, d0);
  bool sky = d0 > 0.99995;
  float jitter = hash12(gl_FragCoord.xy + fract(time) * 71.0);

  // ---------------- SSAO ----------------
  if (!sky && aoStrength > 0.001) {
    vec3 N = normalize(cross(dFdx(P), dFdy(P)));
    if (dot(N, P) > 0.0) N = -N;
    float rpx = clamp(aoRadius * projScale / max(0.5, -P.z), 3.0, 70.0);
    float occ = 0.0; float ang0 = jitter * 6.2831;
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float a = ang0 + fi * 2.39996;
      float r = (0.25 + 0.75 * fract(fi * 0.618 + jitter)) * rpx;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * r / resolution;
      float dd; vec3 S = viewPosAt(uv, dd);
      vec3 V = S - P; float len = length(V);
      float w = smoothstep(aoRadius * 1.6, 0.0, len);
      occ += max(0.0, dot(N, V) / max(len, 1e-3) - 0.18) * w;
    }
    float ao = clamp(1.0 - occ / 12.0 * 2.4 * aoStrength, 0.25, 1.0);
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
    ao = mix(ao, 1.0, smoothstep(0.9, 2.6, lum)); // never darken emissive neon
    col *= ao;
  }

  // ---------------- volumetric fog ----------------
  vec4 wp4 = camWorld * vec4(P, 1.0);
  vec3 wp = sky ? camPos + normalize((camWorld * vec4(normalize(P), 0.0)).xyz) * fogMaxDist : wp4.xyz;
  vec3 rd = wp - camPos; float dist = length(rd); rd /= max(dist, 1e-3);
  dist = min(dist, fogMaxDist);
  float cosS = dot(rd, sunDir);
  float phase = henyey(cosS, 0.62) * 1.9 + 0.12;
  float T = 1.0; vec3 scat = vec3(0.0);
  float stepsF = volSteps;
  int steps = int(stepsF);
  float dens0 = fogDensity * (1.0 + rain * 1.6);
  for (int i = 0; i < 28; i++) {
    if (i >= steps) break;
    float t0 = pow((float(i) + jitter) / stepsF, 1.7) * dist;
    float t1 = pow((float(i) + 1.0 + jitter) / stepsF, 1.7) * dist;
    float dt = max(t1 - t0, 0.01);
    vec3 p = camPos + rd * (0.5 * (t0 + t1));
    float h = max(p.y, 0.0);
    float shape = vnoise(p * 0.016 + wind * time) * 0.65 + vnoise(p * 0.05 - wind * time * 1.7) * 0.35;
    float dens = dens0 * exp(-h * fogHeight) * (0.35 + 1.35 * shape);
    float tr = exp(-dens * dt);
    // sun lights the fog more where the ray looks toward the sun and higher up (less city-canyon occlusion)
    float canyon = mix(0.35, 1.0, smoothstep(6.0, 70.0, p.y));
    vec3 L = fogColor * (0.55 + 0.45 * (1.0 - night)) + sunColor * phase * sunVis * canyon;
    // neon mist: slowly varying hot-pink / cyan glow concentrated near street level at night
    float nm = vnoise(p * 0.02 + vec3(0.0, time * 0.02, 0.0));
    vec3 neon = mix(vec3(1.0, 0.18, 0.55), vec3(0.1, 0.8, 1.0), nm) * night * exp(-h * 0.035) * 0.55;
    L += neon;
    scat += T * (1.0 - tr) * L;
    T *= tr;
  }
  col = col * T + scat;

  // ---------------- light shafts ----------------
  if (rayStrength > 0.001 && sunVis > 0.01) {
    vec2 dir = (sunScreen - vUv);
    float dl = length(dir);
    dir = dir / 20.0 * 0.85;
    vec2 suv = vUv + dir * jitter; float illum = 0.0; float decay = 1.0;
    for (int i = 0; i < 20; i++) {
      suv += dir;
      float s = texture2D(tDepth, suv).x;
      float inb = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
      illum += step(0.99995, s) * decay * inb;
      decay *= 0.935;
    }
    illum /= 20.0;
    float fall = smoothstep(1.6, 0.0, dl);
    col += sunColor * illum * rayStrength * sunVis * fall * (0.4 + 0.6 * smoothstep(0.0, 0.002, fogDensity));
  }
  gl_FragColor = vec4(col, base.a);
}`;

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export class DepthFXPass extends Pass {
  material: THREE.ShaderMaterial;
  fsQuad: FullScreenQuad;
  camera: THREE.PerspectiveCamera;
  constructor(camera: THREE.PerspectiveCamera) {
    super();
    this.camera = camera;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FX_FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tDiffuse: { value: null }, tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, camPos: { value: new THREE.Vector3() },
        resolution: { value: new THREE.Vector2(1, 1) }, time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 0.9, 0.7) }, sunVis: { value: 1 },
        fogColor: { value: new THREE.Color(0.5, 0.6, 0.7) }, fogDensity: { value: 0.006 }, fogHeight: { value: 0.028 }, fogMaxDist: { value: 1600 }, night: { value: 0 }, rain: { value: 0 },
        sunScreen: { value: new THREE.Vector2(0.5, 0.5) }, rayStrength: { value: 0.6 }, aoStrength: { value: 1 }, aoRadius: { value: 2.4 }, projScale: { value: 700 }, volSteps: { value: 20 }, wind: { value: new THREE.Vector3(0.8, 0.0, 0.4) },
      },
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  setSize(w: number, h: number) { this.material.uniforms.resolution.value.set(w, h); }
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.projInv.value.copy(this.camera.projectionMatrixInverse);
    u.camWorld.value.copy(this.camera.matrixWorld);
    u.camPos.value.setFromMatrixPosition(this.camera.matrixWorld);
    u.projScale.value = readBuffer.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}

/** Cinematic color grading in display space: split-toning, contrast, saturation, vignette, film grain, chromatic aberration. */
const GRADE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse; uniform float time; uniform vec2 resolution;
uniform vec3 shadowTint; uniform vec3 highlightTint; uniform float saturation; uniform float contrast; uniform float vignette; uniform float grain; uniform float chroma; uniform float lift; uniform float fade; uniform vec3 flashTint; uniform float sharpen;
varying vec2 vUv;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec2 c = vUv - 0.5; float r2 = dot(c, c);
  vec2 off = c * r2 * chroma;
  vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
  // contrast-adaptive unsharp mask: restores the micro-contrast that MSAA / fog / bloom soften (keeps the image crisp, not hazy)
  if (sharpen > 0.001) {
    vec2 px = 1.0 / resolution;
    vec3 nb = (texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb) * 0.25;
    vec3 hp = col - nb;
    col += clamp(hp, vec3(-0.06), vec3(0.06)) * sharpen * (1.0 - smoothstep(0.55, 1.0, dot(col, vec3(0.3333))));
  }
  // filmic S-curve contrast
  col = clamp(col, 0.0, 1.0);
  col = mix(col, col * col * (3.0 - 2.0 * col), contrast);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation);
  // split toning
  float sh = 1.0 - smoothstep(0.0, 0.55, l), hi = smoothstep(0.35, 1.0, l);
  col += shadowTint * sh * 0.22 + (highlightTint - 1.0) * hi * 0.35;
  col += lift;
  col += flashTint;
  // vignette
  col *= 1.0 - vignette * smoothstep(0.12, 0.62, r2);
  // grain
  float g = h21(vUv * resolution + fract(time) * 100.0) - 0.5;
  col += g * grain * (1.0 - l * 0.6);
  gl_FragColor = vec4(col * (1.0 - fade), 1.0);
}`;

export class GradePass extends Pass {
  material: THREE.ShaderMaterial;
  fsQuad: FullScreenQuad;
  constructor() {
    super();
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: GRADE_FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tDiffuse: { value: null }, time: { value: 0 }, resolution: { value: new THREE.Vector2(1, 1) },
        shadowTint: { value: new THREE.Vector3(0.0, 0.03, 0.06) }, highlightTint: { value: new THREE.Vector3(1.04, 1.0, 0.95) }, saturation: { value: 1.1 }, contrast: { value: 0.3 },
        vignette: { value: 0.22 }, grain: { value: 0.02 }, chroma: { value: 0.002 }, sharpen: { value: 0.3 }, lift: { value: 0 }, fade: { value: 0 }, flashTint: { value: new THREE.Vector3(0, 0, 0) },
      },
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  setSize(w: number, h: number) { this.material.uniforms.resolution.value.set(w, h); }
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}
