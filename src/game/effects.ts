import * as THREE from "three";

import { makeParticleAtlas } from "./pbr";

const PV = `
attribute vec3 offset; attribute vec4 acolor; attribute vec3 adata;
varying vec2 vUv; varying vec4 vCol;
void main(){
  float s = adata.x; float c = cos(adata.y), sn = sin(adata.y);
  vec2 p = vec2(position.x * c - position.y * sn, position.x * sn + position.y * c) * s;
  vec4 mv = modelViewMatrix * vec4(offset, 1.0);
  mv.xy += p;
  gl_Position = projectionMatrix * mv;
  float tile = adata.z;
  vUv = (position.xy + 0.5 + vec2(mod(tile, 4.0), floor(tile / 4.0))) / vec2(4.0, 2.0);
  vCol = acolor;
  if (s <= 0.0001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const PF = `
uniform sampler2D atlas; varying vec2 vUv; varying vec4 vCol;
void main(){
  vec4 t = texture2D(atlas, vUv);
  float a = t.a * vCol.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol.rgb, a);
}`;

/** GPU-instanced billboard particle system (textured, spinning, sized/coloured over life). */
export class Particles {
  points: THREE.Mesh;
  max: number;
  offset: Float32Array; col: Float32Array; data: Float32Array;
  vel: Float32Array; life: Float32Array; maxLife: Float32Array; s0: Float32Array; s1: Float32Array; c0: Float32Array; c1: Float32Array; grav: Float32Array; drag: Float32Array; spin: Float32Array; rot: Float32Array; tile: Float32Array;
  head = 0;
  mat: THREE.ShaderMaterial;
  defTile: number;
  alive = 0;
  constructor(max: number, additive: boolean, defTile = additive ? 0 : 1) {
    this.max = max; this.defTile = defTile;
    this.offset = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.data = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.maxLife = new Float32Array(max).fill(1);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max); this.c0 = new Float32Array(max * 4); this.c1 = new Float32Array(max * 4);
    this.grav = new Float32Array(max); this.drag = new Float32Array(max); this.spin = new Float32Array(max); this.rot = new Float32Array(max); this.tile = new Float32Array(max);
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute("position", base.getAttribute("position")); g.setAttribute("uv", base.getAttribute("uv"));
    g.setAttribute("offset", new THREE.InstancedBufferAttribute(this.offset, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("acolor", new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("adata", new THREE.InstancedBufferAttribute(this.data, 3).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = max;
    this.mat = new THREE.ShaderMaterial({ vertexShader: PV, fragmentShader: PF, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { atlas: { value: getAtlas() }, uScale: { value: 600 } } });
    this.points = new THREE.Mesh(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
    for (let i = 0; i < max; i++) this.offset[i * 3 + 1] = -9999;
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, c0: number[], c1: number[], grav = 0, drag = 0, tile = -1, spin = 0) {
    const i = this.head; this.head = (this.head + 1) % this.max;
    this.offset[i * 3] = x; this.offset[i * 3 + 1] = y; this.offset[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.s0[i] = s0; this.s1[i] = s1;
    for (let k = 0; k < 4; k++) { this.c0[i * 4 + k] = c0[k]; this.c1[i * 4 + k] = c1[k]; }
    this.grav[i] = grav; this.drag[i] = drag; this.tile[i] = tile < 0 ? this.defTile : tile;
    this.rot[i] = Math.random() * 6.283; this.spin[i] = spin || (Math.random() - 0.5) * 0.8;
    this.data[i * 3 + 2] = this.tile[i];
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.data[i * 3] !== 0) { this.data[i * 3] = 0; this.offset[i * 3 + 1] = -9999; } continue; }
      this.life[i] -= dt;
      const t = 1 - Math.max(0, this.life[i]) / this.maxLife[i];
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt; this.vel[i * 3 + 2] *= dr;
      this.offset[i * 3] += this.vel[i * 3] * dt; this.offset[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.offset[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.rot[i] += this.spin[i] * dt;
      this.data[i * 3] = this.s0[i] + (this.s1[i] - this.s0[i]) * t; this.data[i * 3 + 1] = this.rot[i];
      for (let k = 0; k < 4; k++) this.col[i * 4 + k] = this.c0[i * 4 + k] + (this.c1[i * 4 + k] - this.c0[i * 4 + k]) * t;
      this.col[i * 4 + 3] *= Math.min(1, t * 9);
    }
    const g = this.points.geometry;
    (g.attributes.offset as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.acolor as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.adata as THREE.BufferAttribute).needsUpdate = true;
  }
}
let atlasTex: THREE.Texture | null = null;
function getAtlas() { return atlasTex || (atlasTex = makeParticleAtlas()); }

export class Tracers {
  lines: THREE.LineSegments;
  pos: Float32Array; col: Float32Array; life: Float32Array; max = 80; head = 0;
  constructor() {
    this.pos = new Float32Array(this.max * 6); this.col = new Float32Array(this.max * 6); this.life = new Float32Array(this.max);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.lines.frustumCulled = false;
    this.pos.fill(-9999);
  }
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, life = 0.07) {
    const i = this.head; this.head = (this.head + 1) % this.max;
    // short streak near the end of the path
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1;
    const streak = Math.min(len, 22);
    this.pos.set([bx - (dx / len) * streak, by - (dy / len) * streak, bz - (dz / len) * streak, bx, by, bz], i * 6);
    this.life[i] = life;
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] > 0) { this.life[i] -= dt; const a = Math.max(0, this.life[i] / 0.07); this.col.set([1.0 * a, 0.85 * a, 0.5 * a, 1.8 * a, 1.5 * a, 1.0 * a], i * 6); }
      else { this.col.fill(0, i * 6, i * 6 + 6); }
    }
    const g = this.lines.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}

export class SkidMarks {
  mesh: THREE.InstancedMesh; max = 700; head = 0; count = 0;
  dummy = new THREE.Object3D();
  constructor() {
    const g = new THREE.PlaneGeometry(0.3, 1.2); g.rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), this.max);
    this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.mesh.renderOrder = 1;
  }
  add(x: number, y: number, z: number, yaw: number, len = 1) {
    const d = this.dummy; d.position.set(x, y + 0.04, z); d.rotation.set(0, yaw, 0); d.scale.set(1, 1, len); d.updateMatrix();
    this.mesh.setMatrixAt(this.head, d.matrix);
    this.head = (this.head + 1) % this.max; this.count = Math.min(this.max, this.count + 1);
    this.mesh.count = this.count; this.mesh.instanceMatrix.needsUpdate = true;
  }
}
