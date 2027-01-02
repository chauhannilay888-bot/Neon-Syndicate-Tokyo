import * as THREE from "three";
import { VEHICLES, WATER_Y, WEAPON_BY_ID, type VehicleDef } from "./config";
import { Human, buildVehicle, tailBright, tailDim, wreckMat, bodyMat, type Outfit, type VehicleModel } from "./models";
import type { World } from "./world";
import { clamp, damp, wrapPi, rand, TAU } from "./util";

export interface Input { throttle: number; brake: number; steer: number; handbrake: boolean; up: number; yawIn: number; boost: boolean; reverse?: boolean }
let idCounter = 1;
const res = { nx: 0, nz: 0, pen: 0 };

export class Vehicle {
  id = idCounter++;
  def: VehicleDef;
  model: VehicleModel;
  group: THREE.Group;
  x = 0; y = 0; z = 0; yaw = 0; vx = 0; vz = 0; vy = 0; spin = 0; pitch = 0; roll = 0; steerAngle = 0; speed = 0; slip = 0;
  hp: number; maxHp: number;
  dead = false; burnT = 0; exploded = false; wreck = false; submerged = 0; waterT = 0;
  driver: Ped | null = null; passengers: Ped[] = [];
  input: Input = { throttle: 0, brake: 0, steer: 0, handbrake: false, up: 0, yawIn: 0, boost: false };
  ai: "none" | "traffic" | "police" | "racer" | "mission" | "parked" | "highway" | "swat" | "ambient-heli" = "none";
  isPlayer = false;
  color: string;
  onHighway = false;
  airT = 0; wasAir = false; launchedFromRamp = -1; lastRamp = -1;
  /** riding the loop: angle round it and speed along it */
  loop: { i: number; th: number; v: number } | null = null; airRoll = 0; rollRate = 0;
  lightsOn = false; sirenOn = false; sirenT = Math.random() * 3;
  wheelSpin = 0;
  radius: number;
  circles: number[] = [];
  mass: number;
  grounded = true; vyGround = 0;
  rotorSpin = 0;
  // ai fields
  wps: { x: number; z: number }[] = [];
  nodePrev: any = null; nodeNext: any = null; nodeCur: any = null;
  target: { x: number; z: number } | null = null;
  stuckT = 0; reverseT = 0; lane = 0; cruise = 14; ownerChar: string | null = null; personal = false;
  honkT = 0; jamT = 0; bypassT = 0; blockerId = 0; abandoned = false; panic = 0; hpLast: number; damagedBy: Ped | null = null; despawnT = 0; plate = "";
  path: any[] = []; pathI = 0; pathT = 0; heliAlt = 40; rammed = 0; nearMissT = 0; passengerSeats: THREE.Vector3[] = [];
  taxiFare = false; tag = ""; locked = false; engineOn = true; stateT = 0;

  constructor(defId: string, x: number, z: number, yaw: number, color?: string) {
    this.def = VEHICLES[defId];
    this.color = color || this.def.colors[Math.floor(Math.random() * this.def.colors.length)];
    this.model = buildVehicle(this.def, this.color);
    this.group = this.model.group;
    this.x = x; this.z = z; this.yaw = yaw;
    this.hp = this.maxHp = this.def.hp; this.hpLast = this.hp;
    this.mass = this.def.mass;
    const { w, l } = this.def;
    const n = this.def.kind === "heli" ? 1 : Math.max(2, Math.round(l / w));
    const r = this.def.kind === "heli" ? 2.2 : (w / 2) * 0.96;
    this.radius = r;
    for (let k = 0; k < n; k++) this.circles.push(n === 1 ? 0 : -((l - w) / 2) + (k * (l - w)) / (n - 1));
    this.plate = String.fromCharCode(65 + Math.floor(Math.random() * 26)) + String(Math.floor(Math.random() * 9000 + 1000));
    this.group.traverse((o) => { o.matrixAutoUpdate = true; });
    this.syncTransform();
  }
  get kind() { return this.def.kind; }
  get fwdX() { return Math.sin(this.yaw); }
  get fwdZ() { return Math.cos(this.yaw); }
  get totalSpeed() { return Math.hypot(this.vx, this.vz); }
  worldPoint(lx: number, lz: number, out: { x: number; z: number }) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    out.x = this.x + lx * c + lz * s; out.z = this.z - lx * s + lz * c; return out;
  }
  syncTransform() {
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.set(0, this.yaw, 0);
    this.model.lean.rotation.set(-this.pitch, 0, this.roll);
  }
  get isOccupied() { return !!this.driver; }

  damage(amount: number, src: Ped | null = null) {
    if (this.dead && this.wreck) return;
    this.hp -= amount;
    if (src) this.damagedBy = src;
    if (this.hp <= 0 && !this.dead) { this.dead = true; this.burnT = 0.001; }
  }

  /** Main physics step. g is the game object for world access */
  step(dt: number, world: World, g: any) {
    const d = this.def;
    const inp = this.input;
    if (this.wreck || (this.dead && this.kind !== "heli")) { inp.throttle = 0; inp.brake = 0; inp.steer = 0; }
    if (this.kind === "heli") return this.stepHeli(dt, world, g);
    if (this.loop) return this.loopStep(dt, world, g);
    const prevX = this.x;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let vf = this.vx * s + this.vz * c, vl = this.vx * c - this.vz * s;
    const boost = this.isPlayer && g.abilityActive && g.player?.charId === "ren" ? 1.15 : 1;
    const maxSpeed = d.maxSpeed * boost * (inp.boost && this.isPlayer ? 1.1 : 1);
    const inWater = this.y <= WATER_Y + 0.3 && this.grounded;
    // ----- boats -----
    if (this.kind === "boat") {
      const back = !!inp.reverse && !!this.driver;
      const fwd = inp.throttle - (back ? inp.brake * 0.6 : 0);
      if (!back && inp.brake > 0) vf *= Math.exp(-2 * inp.brake * dt);
      let a = fwd * d.accel * (1 - clamp(Math.abs(vf) / maxSpeed, 0, 1));
      a -= vf * 0.35;
      vf += a * dt;
      vl *= Math.exp(-d.grip * dt);
      const yawRate = clamp(vf * 0.18, -1.1, 1.1) * inp.steer * (Math.abs(vf) > 1 ? 1 : 0);
      this.yaw += (yawRate + this.spin) * dt; this.spin *= Math.exp(-4 * dt);
      const s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
      this.vx = s2 * vf + c2 * vl; this.vz = c2 * vf - s2 * vl;
      const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
      if (world.isSolid(nx, nz) && world.groundAt(nx, nz, this.y) > WATER_Y + 0.5) { this.vx *= -0.3; this.vz *= -0.3; vf *= -0.3; if (Math.abs(vf) > 4) this.damage(Math.abs(vf) * 8); }
      else { this.x = nx; this.z = nz; }
      this.y = WATER_Y + 0.25 + Math.sin(g.time * 2 + this.id) * 0.06;
      this.pitch = damp(this.pitch, clamp(vf / 60, 0, 0.18), 3, dt); this.roll = damp(this.roll, -inp.steer * clamp(vf / 40, 0, 0.3), 3, dt);
      this.speed = vf;
      this.grounded = true;
      this.worldCollide(world, g, dt, vf);
    // vehicle-vehicle separation to prevent overlapping
    if (g && g.vehicles) {
      for (const o of g.vehicles as Vehicle[]) {
        if (o === this || o.kind === "heli") continue;
        const dx = this.x - o.x, dz = this.z - o.z;
        const d2 = dx * dx + dz * dz;
        const minD = (this.def.l + o.def.l) * 0.35;
        if (d2 < minD * minD && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const push = (minD - d) * 0.4;
          this.x += (dx / d) * push; this.z += (dz / d) * push;
          this.vx *= 0.95; this.vz *= 0.95;
        }
      }
    }
      return;
    }
    // ----- ground vehicles -----
    const bike = this.kind === "bike";
    const wb = d.l * 0.62;
    let a = 0;
    const th = this.dead ? 0 : inp.throttle, br = inp.brake;
    if (th > 0) a += th * d.accel * (vf < 0 ? 2.2 : 1 - Math.pow(clamp(vf / maxSpeed, 0, 1), 1.6)) * (inp.boost && this.isPlayer ? 1.25 : 1);
    // brakes only stop a vehicle; rolling backwards needs a driver who has chosen reverse
    const back = !!inp.reverse && !!this.driver;
    if (br > 0) {
      if (vf > 0.6) a -= br * d.brake;
      else if (back) a -= br * d.accel * 0.8 * (1 - clamp(-vf / (maxSpeed * 0.28), 0, 1));
      else if (vf < -0.6) a += br * d.brake;
      else if (th === 0) vf = 0;
    }
    if (inp.handbrake) a -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, d.brake * 0.6);
    a -= vf * 0.025 + Math.sign(vf) * 0.25;
    if (inWater) a -= vf * 0.9;
    if (br > 0 && !back && th === 0 && vf === 0) a = 0;
    const nvf = vf + a * dt;
    if (th === 0 && br === 0 && Math.sign(nvf) !== Math.sign(vf) && Math.abs(vf) < 1.2) vf = 0; else vf = nvf;
    // steering
    const spdN = clamp(Math.abs(vf) / (maxSpeed * 0.85), 0, 1);
    const ability = this.isPlayer && g.abilityActive && g.player?.charId === "ren";
    const maxSteer = d.steer * (1 - spdN * 0.78) * (ability ? 1.2 : 1);
    this.steerAngle = damp(this.steerAngle, inp.steer * maxSteer, 9, dt);
    let yawRate = (vf * Math.tan(this.steerAngle)) / wb;
    yawRate = clamp(yawRate, -2.4, 2.4);
    if (Math.abs(vf) < 0.4) yawRate = 0;
    this.yaw += (yawRate + this.spin) * dt;
    this.spin *= Math.exp(-3.5 * dt);
    // lateral grip
    let grip = d.grip * (inp.handbrake ? 0.16 : 1) * (1 - 0.25 * spdN) * (g.env && g.env.wet > 0.4 ? 1 - 0.25 * g.env.wet : 1) * (ability ? 1.3 : 1);
    if (this.kind === "bike") grip *= 1.3;
    this.slip = Math.abs(vl);
    vl *= Math.exp(-grip * dt);
    const s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
    this.vx = s2 * vf + c2 * vl; this.vz = c2 * vf - s2 * vl;
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.speed = vf;
    this.wheelSpin += vf * dt / 0.33;
    // vertical
    const hl = d.l * 0.38;
    const px = this.x + s2 * hl, pz = this.z + c2 * hl, bx = this.x - s2 * hl, bz = this.z - c2 * hl;
    const allowHw = this.onHighway;
    const gF = world.groundAt(px, pz, this.y, allowHw, 0.7), gB = world.groundAt(bx, bz, this.y, allowHw, 0.7), gC = world.groundAt(this.x, this.z, this.y, allowHw, 0.7);
    const gnd = Math.max(gC, (gF + gB) / 2 > gC - 0.5 ? (gF + gB) / 2 : gC);
    if (this.grounded) {
      const dy = gnd - this.y;
      if (dy < -0.3 && gnd > WATER_Y + 0.5) { // ground dropped away: leave ramp
        this.grounded = false; this.vy = clamp(this.vyGround, 0, 18); this.airT = 0;
      } else {
        const ny = gnd;
        this.vyGround = damp(this.vyGround, (ny - this.y) / Math.max(dt, 1e-3), 12, dt);
        this.y = ny;
        const ptarget = Math.atan2(gF - gB, hl * 2);
        this.pitch = damp(this.pitch, clamp(ptarget, -0.5, 0.5), 10, dt);
      }
    }
    if (!this.grounded) {
      this.vy -= 24 * dt; this.y += this.vy * dt; this.airT += dt;
      this.pitch = damp(this.pitch, clamp(-this.vy * 0.025, -0.4, 0.4), 2, dt);
      if (this.y <= gnd) {
        this.y = gnd; this.grounded = true;
        const impact = -this.vy;
        if (impact > 7) { this.damage((impact - 7) * 28); g.onVehicleLand?.(this, impact); }
        else if (impact > 2) g.onVehicleLand?.(this, impact);
        this.vy = 0;
      }
    }
    // water
    if (this.y <= WATER_Y + 0.35 && this.grounded && gnd <= WATER_Y + 0.01) {
      this.waterT += dt; this.y = WATER_Y - Math.min(2.2, this.waterT * 0.5);
      this.vx *= Math.exp(-1.5 * dt); this.vz *= Math.exp(-1.5 * dt);
      if (this.waterT > 3.5 && !this.dead) { this.hp = 0; this.dead = true; this.wreck = true; this.burnT = 0; g.onVehicleDrown?.(this); }
    }
    this.roll = damp(this.roll, clamp(-vl * 0.03 - this.steerAngle * vf * 0.012, -0.3, 0.3), 6, dt);
    if (bike) this.roll = clamp(this.roll * 1.8 + this.steerAngle * vf * 0.03, -0.6, 0.6);
    this.worldCollide(world, g, dt, vf);
    this.tryLoop(world, prevX);
    // stunts
    if (this.isPlayer && !this.grounded && this.launchedFromRamp < 0 && this.airT < 0.15) {
      const near = world.stuntRamps.find((r) => Math.hypot(r.cx - this.x, r.cz - this.z) < 22);
      if (near) {
        this.launchedFromRamp = near.id;
        // corkscrew kicker: one full barrel roll, timed to finish as the wheels come down
        if (near.spin && this.vy > 4 && this.vx > 12) this.rollRate = (Math.PI * 2) / (((this.vy + Math.sqrt(this.vy * this.vy + 48 * this.y)) / 24) * 0.9);
      }
    }
    if (this.grounded) { this.rollRate = 0; this.airRoll = 0; }
    else if (this.rollRate) this.airRoll = Math.min(Math.PI * 2, this.airRoll + this.rollRate * dt);
  }

  /** drive into a loop fast enough and gravity decides the rest */
  private tryLoop(world: World, px: number) {
    if (!this.grounded || this.kind === "boat" || this.kind === "heli" || this.y > 0.5 || this.speed < 8 || Math.sin(this.yaw) < 0.94) return;
    const i = world.loops.findIndex((l) => px <= l.x && this.x > l.x && Math.abs(this.z - l.z) < 2);
    if (i >= 0) { this.loop = { i, th: 0, v: this.speed }; this.z = world.loops[i].z; }
  }

  private loopStep(dt: number, world: World, g: any) {
    const L = this.loop!, l = world.loops[L.i], G = 24;
    const drive = this.driver && this.input.throttle > 0 ? 5 : 0;
    L.v += (drive * Math.sign(L.v || 1) - G * Math.sin(L.th)) * dt;
    L.th += (L.v / l.r) * dt;
    const s = Math.sin(L.th), c = Math.cos(L.th);
    this.x = l.x + l.r * s; this.y = l.r * (1 - c); this.z = l.z + l.shift * clamp(L.th / (Math.PI * 2), 0, 1);
    this.yaw = Math.PI / 2; this.pitch = L.th; this.roll = 0; this.steerAngle = 0; this.spin = 0;
    this.vx = c * L.v; this.vz = 0; this.vy = s * L.v; this.speed = L.v; this.slip = 0;
    this.wheelSpin += L.v * dt / 0.33;
    if (L.th >= Math.PI * 2) { // made it round
      this.loop = null; this.y = 0; this.vy = 0; this.pitch = 0; this.x = l.x + 0.1;
      if (this.isPlayer) g.missions.act.onStunt(l.id, (Math.PI * 2 * l.r) / Math.max(L.v, 1), this);
    } else if (L.th <= 0) { // rolled back down
      this.loop = null; this.y = 0; this.vy = 0; this.pitch = 0; this.z = l.z;
    } else if (c < 0 && (L.v * L.v) / l.r + G * c < 0) { // too slow up top: fall off
      this.loop = null; this.grounded = false; this.airT = 0; this.pitch = 0;
    }
  }

  worldCollide(world: World, g: any, dt: number, vf: number) {
    const { l } = this.def;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const hgt = this.def.h;
    const p = { x: 0, z: 0 };
    const bike = this.kind === "bike";
    for (const off of this.circles) {
      p.x = this.x + s * off; p.z = this.z + c * off;
      const ox = p.x, oz = p.z;
      if (world.collideCircle(p, this.radius, this.y, hgt, res)) {
        this.x += p.x - ox; this.z += p.z - oz;
        const vn = this.vx * res.nx + this.vz * res.nz;
        if (vn < 0) {
          const e = 0.28;
          this.vx -= (1 + e) * vn * res.nx; this.vz -= (1 + e) * vn * res.nz;
          const imp = -vn;
          const nl = res.nx * c - res.nz * s;
          this.spin += off * nl * imp * 0.1 / Math.max(1, l * 0.3);
          // scrape friction
          this.vx *= 0.985; this.vz *= 0.985;
          if (imp > 2.5) {
            this.damage((imp - 2.5) * (bike ? 18 : 16));
            g.onVehicleCrash?.(this, imp, p.x - res.nx * this.radius, this.y + 0.7, p.z - res.nz * this.radius);
            if (bike && imp > 9 && this.driver) g.ejectDriver?.(this, imp);
          }
        }
      }
    }
    // Enhanced map bounds with better clamping
    const worldSize = 1100;  // From config: N * P = 20 * 110
    const lim = this.kind === "boat" ? 1400 : worldSize;
    const lz = this.kind === "boat" ? 1380 : worldSize;
    // Smoother boundary correction with velocity damping
    const west = this.z > -260 && this.z < 160 ? 1360 : lim; // the stunt park lies past the western road
    if (this.x < -west) { this.x = -west; this.vx = -Math.abs(this.vx) * 0.5; this.vz *= 0.8; }
    if (this.x > lim) { this.x = lim; this.vx = Math.abs(this.vx) * 0.5; this.vz *= 0.8; }
    if (this.z < -worldSize) { this.z = -worldSize; this.vz = -Math.abs(this.vz) * 0.5; this.vx *= 0.8; }
    if (this.z > lz) { this.z = lz; this.vz = Math.abs(this.vz) * 0.5; this.vx *= 0.8; }
    void vf; void dt;
  }

  stepHeli(dt: number, world: World, g: any) {
    const d = this.def, inp = this.input;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const gnd = world.groundAt(this.x, this.z, this.y + 5, true, 8);
    const alive = !this.dead;
    const engine = alive && this.engineOn && (this.driver || this.ai === "police" || this.ai === "ambient-heli");
    this.rotorSpin = damp(this.rotorSpin, engine ? 28 : 0, 1.2, dt);
    if (engine) {
      const target = inp.throttle * d.maxSpeed;
      let vf = this.vx * s + this.vz * c, vl = this.vx * c - this.vz * s;
      vf = damp(vf, target - inp.brake * d.maxSpeed * 0.5, 0.8, dt); vl = damp(vl, 0, 1.5, dt);
      this.vx = s * vf + c * vl; this.vz = c * vf - s * vl;
      this.yaw += inp.steer * 1.2 * dt + inp.yawIn;
      this.vy = damp(this.vy, inp.up * 12, 1.6, dt);
      this.pitch = damp(this.pitch, clamp(vf / 140, -0.35, 0.4), 3, dt);
      this.roll = damp(this.roll, clamp(-inp.steer * 0.35, -0.4, 0.4), 3, dt);
    } else {
      this.vx = damp(this.vx, 0, 0.5, dt); this.vz = damp(this.vz, 0, 0.5, dt); this.vy -= 18 * dt;
      this.roll += dt * 0.6; this.yaw += dt * 1.8;
    }
    this.x += this.vx * dt; this.z += this.vz * dt; this.y += this.vy * dt;
    this.speed = this.vx * s + this.vz * c;
    // wall collision at heli height
    const p = { x: this.x, z: this.z }, ox = p.x, oz = p.z;
    if (world.collideCircle(p, 2.6, this.y - 1, 3, res)) { this.x += p.x - ox; this.z += p.z - oz; this.vx *= 0.5; this.vz *= 0.5; this.damage(40 * dt * 10); }
    if (this.y < gnd + 0.15) {
      if (this.vy < -9) { this.damage((-this.vy - 9) * 60); }
      this.y = gnd + 0.15; this.vy = Math.max(0, this.vy);
      if (!alive) { this.wreck = true; this.vx *= 0.9; this.vz *= 0.9; }
    }
    if (this.y > 260) { this.y = 260; this.vy = Math.min(0, this.vy); }
    this.x = clamp(this.x, -1500, 1500); this.z = clamp(this.z, -1200, 1450);
    this.grounded = this.y < gnd + 0.3;
  }

  updateVisual(dt: number, env: { night: number }, time: number) {
    const m = this.model;
    // barrel rolls turn about the middle of the body, not the wheels
    const mid = this.def.h * 0.5, a = this.airRoll;
    m.lean.position.set(mid * Math.sin(a), mid * (1 - Math.cos(a)), 0);
    m.lean.rotation.set(-this.pitch, 0, this.roll + a);
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.y = this.yaw;
    if (m.steer.length && this.kind !== "heli") for (const st of m.steer) st.rotation.y = this.steerAngle * 0.9;
    for (const w of m.wheels) w.rotation.x = this.wheelSpin;
    if (m.rotor) { m.rotor.rotation.y += this.rotorSpin * dt; }
    if (m.tailRotor) { m.tailRotor.rotation.x += this.rotorSpin * dt * 1.5; }
    const lightsOn = (env.night > 0.25 || this.ai === "police") && !this.wreck && this.hp > 0 && this.engineOn;
    if (m.head) m.head.visible = lightsOn;
    for (const b of m.beams) { (b.material as THREE.MeshBasicMaterial).opacity = lightsOn && this.kind !== "boat" ? 0.28 * env.night : 0; b.visible = lightsOn && env.night > 0.3; }
    if (m.tail) { m.tail.material = this.input.brake > 0.1 && this.speed > -0.5 ? tailBright : tailDim; }
    if (m.siren) {
      const on = this.sirenOn && !this.dead;
      const ph = Math.floor(time * 6) % 2;
      m.siren.red.visible = on && ph === 0; m.siren.blue.visible = on && ph === 1;
      if (!on) { m.siren.red.visible = false; m.siren.blue.visible = false; }
    }
    const wrecked = this.wreck || (this.dead && this.kind !== "heli");
    if (wrecked) { if (m.body.material !== wreckMat) m.body.material = wreckMat; } else if (m.body.material !== bodyMat) m.body.material = bodyMat;
    if (m.glass) m.glass.visible = !wrecked;
    if (m.blob) m.blob.visible = this.grounded && this.y > -1;
  }
}

// ---------------- PEDS ----------------
export type PedKind = "civ" | "cop" | "swat" | "gang" | "player" | "char" | "medic" | "target";
export interface WeaponSlot { id: string; mag: number; res: number }

export class Ped {
  id = idCounter++;
  human: Human;
  group: THREE.Group;
  kind: PedKind;
  x = 0; y = 0; z = 0; yaw = 0; vx = 0; vz = 0; vy = 0;
  hp = 100; maxHp = 100; armor = 0;
  dead = false; deadT = 0; fallen = 0;
  state = "walk"; stateT = 0;
  vehicle: Vehicle | null = null; seat = 0;
  weapons: WeaponSlot[] = [];
  cur = 0;
  aiming = false; aimYaw = 0; aimPitch = 0;
  fireCd = 0; reloadT = 0; meleeT = -1; meleeHit = false; throwT = -1;
  crouch = false; swim = false; rollT = 0; rollDir = 0;
  path: { x: number; z: number; cross?: boolean }[] = []; pathI = 0;
  curNode: number = -1; prevNode = -1; goalNode = -1;
  target: Ped | null = null;
  speedMul = 1; walkSpeed = 1.5;
  charId = "";
  aggressive = false; fear = 0; hostile = false; accuracy = 0.5; reaction = 0; witness = false;
  radius = 0.36;
  grounded = true; jumpBuffer = 0;
  lastHitBy: Ped | null = null; flinch = 0;
  idleT = 0; waitT = 0; phoneT = 0; cashDrop = 0; scream = 0;
  outfitKey = ""; name = ""; mission = false; objective = false; shootT = 0; alertT = 0; chaseNodeT = 0;
  ragVx = 0; ragVz = 0; ragVy = 0; carjackT = 0; blip: string | null = null; invulnerable = false; busted = 0;
  heliAlt = 0; stun = 0; tag = ""; threatX = 0; threatZ = 0; speedNow = 0; charKills = 0; talking = false; sit = false; goTo: { x: number; z: number; speed: number } | null = null; hidden = false; crossWait = 0; lastCopSee = 0;

  constructor(outfit: Outfit, kind: PedKind) {
    this.human = new Human(outfit);
    this.group = this.human.root;
    this.kind = kind;
    this.walkSpeed = rand(1.2, 1.7);
    this.human.setShadows(true);
  }
  get weapon() { return this.weapons[this.cur] || null; }
  get def() { return this.weapon ? WEAPON_BY_ID[this.weapon.id] : WEAPON_BY_ID.fist; }
  get alive() { return !this.dead; }
  giveWeapon(id: string, ammo = 0) {
    const w = WEAPON_BY_ID[id];
    let s = this.weapons.find((x) => x.id === id);
    if (!s) { s = { id, mag: Math.min(w.mag, ammo || w.mag), res: Math.max(0, (ammo || w.reserve) - w.mag) }; if (w.type === "thrown") { s.mag = 0; s.res = ammo || w.reserve; } this.weapons.push(s); this.weapons.sort((a, b) => WEAPON_BY_ID[a.id].slot - WEAPON_BY_ID[b.id].slot); }
    else { s.res += ammo || w.reserve; }
    return s;
  }
  selectWeapon(id: string) { const i = this.weapons.findIndex((w) => w.id === id); if (i >= 0) { this.cur = i; this.reloadT = 0; this.human.setGun(id); } }
  syncGun() { this.human.setGun(this.weapon?.id ?? null); }
  syncTransform() {
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.y = this.yaw;
  }
}
export { TAU, wrapPi };
