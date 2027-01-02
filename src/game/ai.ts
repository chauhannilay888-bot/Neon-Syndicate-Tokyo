import * as THREE from "three";
import { P, R, TRAFFIC_MIX, districtAtXZ, DISTRICTS } from "./config";
import { Ped, Vehicle } from "./entities";
import type { Outfit } from "./models";
import type { NavNode } from "./world";
import { clamp, pick, rand, wrapPi, damp } from "./util";
import { damagePed, fireGun, loudness } from "./combat";

const SKINS = ["#f0c8a8", "#e0b48f", "#d6a67f", "#c89670", "#f4d2b8"];
const HAIRS = ["#16161a", "#222", "#3a2a1a", "#5a3a22", "#7a5a3a", "#8a8a90", "#c8a040", "#8a2be2", "#e0407a"];
const TOPS = ["#e9e9ee", "#2a3a5c", "#a83232", "#2f6a4a", "#d8b040", "#6a4a8a", "#303036", "#e87aa0", "#4a8ac8", "#e8a060"];
const BOTTOMS = ["#1f2a3c", "#2a2a30", "#4a4036", "#5a6a7a", "#6a2a2a", "#2a3a2a"];

export function makeCivOutfit(x: number, z: number): Outfit {
  const d = districtAtXZ(x, z);
  const female = Math.random() < 0.5;
  const base = { skin: pick(SKINS), hair: pick(HAIRS), female, build: female ? rand(0.85, 0.95) : rand(0.95, 1.1), hairStyle: Math.floor(rand(0, 4)) };
  const r = Math.random();
  const biz = d === "marunouchi" || d === "shiodome" || d === "shinjuku" || d === "roppongi" || d === "ginza";
  if (biz && r < 0.55) return { ...base, style: "suit", top: pick(["#1c2230", "#2a2e38", "#3a3a40", "#20303a"]), bottom: pick(["#1c2230", "#2a2e38", "#3a3a40"]), jacket: pick(["#1c2230", "#2a2e38", "#3a3a40", "#20303a"]), hair: pick(["#16161a", "#222"]) };
  if ((d === "shibuya" || d === "harajuku" || d === "akiba") && r < 0.4) return { ...base, style: "school", top: "#f2f2f4", bottom: "#1c2a5a", jacket: null };
  if ((d === "asakusa") && r < 0.3) return { ...base, style: "kimono", top: pick(["#c8281e", "#2a4a8a", "#7a3a8a", "#2a7a5a", "#d8a030"]), bottom: "#222", accent: pick(["#d8b040", "#f2f2f2"]), female: true, hairStyle: 2 };
  if ((d === "asakusa" || d === "ueno" || d === "odaiba") && r < 0.55) return { ...base, style: "tourist", top: pick(TOPS), bottom: pick(BOTTOMS), accent: pick(["#c04a2a", "#2a6ac0", "#2a9a50"]), hat: Math.random() < 0.4 ? pick(["#e8d8a0", "#c04a2a"]) : null };
  if ((d === "port" || d === "tsukiji") && r < 0.6) return { ...base, style: "worker", top: "#e8e8e8", bottom: "#2a3550", female: false };
  if (d === "akiba" && r < 0.7) return { ...base, style: "casual", top: pick(["#303036", "#e87aa0", "#4a8ac8"]), bottom: pick(BOTTOMS), jacket: null, hairStyle: 3 };
  return { ...base, style: "casual", top: pick(TOPS), bottom: pick(BOTTOMS), jacket: Math.random() < 0.3 ? pick(["#303036", "#4a4036", "#2a3a5c"]) : null };
}
export function makeCopOutfit(swat = false): Outfit {
  return { style: swat ? "swat" : "cop", skin: pick(SKINS), hair: "#16161a", top: "#1d2c4d", bottom: "#1d2c4d", build: 1.05 };
}
export function makeGangOutfit(): Outfit {
  return { style: "gang", skin: pick(SKINS), hair: pick(["#16161a", "#e0407a", "#c8a040", "#222"]), top: pick(["#101012", "#7a1020", "#1a2a5a"]), bottom: "#111", jacket: pick(["#7a1020", "#1a1a20", "#aa8a20"]), build: 1.1, hairStyle: Math.floor(rand(0, 4)) };
}

// ------------------------------------------------------------------ PEDS
export function spawnPed(g: any, x: number, z: number, outfit?: Outfit, kind: Ped["kind"] = "civ"): Ped {
  const p = new Ped(outfit || makeCivOutfit(x, z), kind);
  p.x = x; p.z = z; p.y = g.world.groundAt(x, z, 3);
  p.yaw = rand(0, Math.PI * 2);
  p.hp = p.maxHp = kind === "civ" ? 60 : kind === "swat" ? 180 : kind === "cop" ? 110 : 120;
  p.aggressive = kind === "civ" && Math.random() < 0.08;
  g.scene.add(p.group);
  g.peds.push(p);
  p.syncTransform();
  return p;
}
export function removePed(g: any, p: Ped) {
  g.scene.remove(p.group);
  p.human.dispose();
  const i = g.peds.indexOf(p); if (i >= 0) g.peds.splice(i, 1);
  if (p.vehicle) { if (p.vehicle.driver === p) p.vehicle.driver = null; p.vehicle.passengers = p.vehicle.passengers.filter((q) => q !== p); }
}

function nearVehicleMoving(g: any, x: number, z: number, r: number): boolean {
  for (const v of g.vehicles as Vehicle[]) {
    if (Math.abs(v.x - x) > r || Math.abs(v.z - z) > r) continue;
    if (v.totalSpeed > 2.5 && Math.hypot(v.x - x, v.z - z) < r + v.def.l * 0.4) return true;
  }
  return false;
}

export function updatePeds(g: any, dt: number) {
  const pl = g.player, W = g.world;
  const qMul = g.settings.quality === "low" ? 0.45 : g.settings.quality === "medium" ? 0.75 : 1;
  const maxPeds = Math.floor(200 * g.settings.peds * qMul);  // Increased from 140 to 200
  // spawn
  g.pedSpawnT -= dt;
  const civCount = g.peds.filter((p: Ped) => p.kind === "civ" && !p.vehicle).length;
  if (g.pedSpawnT <= 0 && civCount < maxPeds) {
    g.pedSpawnT = 0.08;  // More frequent spawns from 0.12 to 0.08
    for (let tries = 0; tries < 6; tries++) {
      // bias to nodes near player
      const n = W.pedNodes[Math.floor(Math.random() * W.pedNodes.length)];
      const d = Math.hypot(n.x - pl.x, n.z - pl.z);
      if (d < 28 || d > 150) continue;
      if (d < 70 && g.inView(n.x, 1, n.z)) continue;
      const sc = W.scrambleNode && Math.hypot(n.x - W.scrambleNode.x, n.z - W.scrambleNode.z) < 60;
      if (!sc && Math.random() < 0.0 ) continue;
      const p = spawnPed(g, n.x + rand(-1, 1), n.z + rand(-1, 1));
      p.curNode = n.id; p.prevNode = -1; p.state = Math.random() < 0.18 ? "idle" : "walk";
      p.waitT = rand(2, 10);
      break;
    }
    // dense crowd around the scramble crossing
    const sn = W.scrambleNode;
    if (sn && Math.hypot(sn.x - pl.x, sn.z - pl.z) < 160) {
      const near = g.peds.filter((p: Ped) => Math.hypot(p.x - sn.x, p.z - sn.z) < 45 && p.kind === "civ").length;
      if (near < 30) {  // Increased from 22 to 30 for denser crowd
        const cn = W.nearestPedNode(sn.x + rand(-14, 14), sn.z + rand(-14, 14));
        if (!g.inView(cn.x, 1, cn.z) || Math.hypot(cn.x - pl.x, cn.z - pl.z) > 50) { const p = spawnPed(g, cn.x, cn.z); p.curNode = cn.id; p.state = "walk"; }
      }
    }
  }
  for (let i = g.peds.length - 1; i >= 0; i--) {
    const p: Ped = g.peds[i];
    const dx = p.x - pl.x, dz = p.z - pl.z, d = Math.hypot(dx, dz);
    // seated people leave only together with their vehicle
    if (p.vehicle) { p.group.visible = d < 45 && !p.hidden; continue; }
    // despawn
    if (p !== pl && !p.mission && !p.objective && p.kind === "civ" && (d > 190 || (p.dead && p.deadT > 12))) { removePed(g, p); continue; }
    if ((p.kind === "cop" || p.kind === "swat" || p.kind === "gang") && p !== pl && !p.mission && (d > 360 || (p.dead && p.deadT > 15))) { removePed(g, p); continue; }
    p.group.visible = true;
    if (p === pl) {
      // the player's own body: ragdoll when dead/stunned, otherwise pose + sync every frame (keeps model locked to the camera target)
      if (p.dead || p.stun > 0) deadOrStunned(g, p, dt);
      p.group.visible = true;
      animatePed(g, p, dt, 0);
      continue;
    }
    if (p.kind === "char") { const t = p.goTo; if (p.sit) { p.vx = p.vz = p.vy = 0; } else if (t && Math.hypot(t.x - p.x, t.z - p.z) > 0.25) pedPhysics(g, p, dt, t.x, t.z, t.speed); else { p.goTo = null; pedPhysics(g, p, dt); } animatePed(g, p, dt, d); continue; }
    if (p.dead || p.stun > 0) {
      deadOrStunned(g, p, dt);
      animatePed(g, p, dt, d); // apply fall pose so bodies don't freeze upright
      continue;
    }
    if (dodgeTraffic(g, p, dt)) { /* stepping out of the way */ }
    else if (p.kind === "civ") civAI(g, p, dt);
    else if (p.kind === "cop" || p.kind === "swat") copFootAI(g, p, dt);
    else if (p.kind === "gang" || p.kind === "target") gangAI(g, p, dt);
    if (!p.dead) pedPhysics(g, p, dt);
    animatePed(g, p, dt, d);
  }
}

/** step sideways out of the path of an approaching vehicle */
function dodgeTraffic(g: any, p: Ped, dt: number): boolean {
  for (const v of g.vehicles as Vehicle[]) {
    const dx = p.x - v.x, dz = p.z - v.z;
    if (Math.abs(dx) > 22 || Math.abs(dz) > 22 || v.kind === "heli" || Math.abs(p.y - v.y) > 2) continue;
    const sp = v.totalSpeed; if (sp < 2.5) continue;
    const fx = v.vx / sp, fz = v.vz / sp, along = dx * fx + dz * fz, lat = dx * fz - dz * fx;
    if (along < 0 || along > sp * 1.4 + 3 || Math.abs(lat) > v.def.w / 2 + 0.9) continue;
    const side = lat >= 0 ? 1 : -1;
    pedPhysics(g, p, dt, p.x + fz * side * 3, p.z - fx * side * 3, 6);
    return true;
  }
  return false;
}

function deadOrStunned(g: any, p: Ped, dt: number) {
  const W = g.world;
  if (p.dead) p.deadT += dt;
  if (p.stun > 0) p.stun -= dt;
  p.fallen = Math.min(1, p.fallen + dt * 8);
  p.x += p.ragVx * dt; p.z += p.ragVz * dt; p.y += p.ragVy * dt;
  p.ragVy -= 22 * dt;
  const gy = W.groundAt(p.x, p.z, p.y + 1);
  if (p.y < gy) { p.y = gy; p.ragVy = 0; p.ragVx *= Math.exp(-6 * dt); p.ragVz *= Math.exp(-6 * dt); }
  const q = { x: p.x, z: p.z }, res = { nx: 0, nz: 0, pen: 0 };
  if (W.collideCircle(q, 0.4, p.y, 0.5, res)) { p.x = q.x; p.z = q.z; p.ragVx *= -0.2; p.ragVz *= -0.2; }
  if (!p.dead && p.stun <= 0) { p.fallen = 0; if (p.kind !== "player") { p.state = "flee"; p.fear = 6; p.threatX = p.x - p.ragVx; p.threatZ = p.z - p.ragVz; } }
  p.syncTransform();
}

function animatePed(g: any, p: Ped, dt: number, dist: number) {
  dist *= g.zoomK ?? 1; // a scope brings distant people close
  if (dist > 120 && !p.dead) return;
  const sp = Math.hypot(p.vx, p.vz);
  const aimingGun = p.aiming && !!p.weapon && p.def.type !== "melee";
  p.human.pose(dt, {
    speed: sp, aim: aimingGun, aimPitch: p.aimPitch, seated: p.sit, driving: false, dead: p.dead, swim: p.swim, crouch: p.crouch, melee: p.meleeT, twoHand: p.def.twoHand,
    hasGun: !!p.weapon && p.def.type !== "melee", lie: p.dead || p.stun > 0 ? 1 : 0, roll: p.rollT > 0 ? p.rollT : 0, cower: p.state === "cower", phone: p.state === "idle" && p.phoneT > 0, throwT: p.throwT,
    air: p.vy !== 0 && !p.dead,
    mood: p.dead ? "neutral" : p.talking ? "talk" : p.state === "flee" ? "surprise" : p.hostile ? "angry" : p.objective && p.state === "idle" ? "talk" : p.state === "idle" && p.waitT > 0 && p.id % 3 === 0 ? "talk" : p.kind === "civ" && p.id % 5 === 0 ? "happy" : "neutral",
  });
  if (p.throwT >= 0) { p.throwT += dt * 2.2; if (p.throwT > 1) p.throwT = -1; }
  p.syncTransform();
}

/** generic walking physics for AI peds */
export function pedPhysics(g: any, p: Ped, dt: number, tx?: number, tz?: number, speed = 0) {
  const W = g.world;
  if (tx !== undefined) {
    const dx = tx - p.x, dz = tz! - p.z, d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const k = Math.min(1, dt * 8);
      p.vx += ((dx / d) * speed - p.vx) * k; p.vz += ((dz / d) * speed - p.vz) * k;
      p.yaw += wrapPi(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10);
    }
  } else { p.vx *= Math.exp(-8 * dt); p.vz *= Math.exp(-8 * dt); }
  p.x += p.vx * dt; p.z += p.vz * dt;
  const q = { x: p.x, z: p.z }, res = { nx: 0, nz: 0, pen: 0 };
  W.collideCircle(q, p.radius, p.y, 1.75, res); p.x = q.x; p.z = q.z;
  // vehicles push
  for (const v of g.vehicles as Vehicle[]) {
    if (Math.abs(v.x - p.x) > v.def.l || Math.abs(v.z - p.z) > v.def.l) continue;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const lx = (p.x - v.x) * c - (p.z - v.z) * s, lz = (p.x - v.x) * s + (p.z - v.z) * c;
    const hw = v.def.w / 2 + p.radius, hl = v.def.l / 2 + p.radius;
    if (Math.abs(lx) < hw && Math.abs(lz) < hl && p.y < v.y + v.def.h) {
      const sp = v.totalSpeed;
      if (sp > 3 && !p.dead && v.driver !== p && v.hp > 0) {
        // hit by car
        const fx = v.vx / (sp || 1), fz = v.vz / (sp || 1);
        p.ragVx = fx * sp * 0.9 + rand(-1, 1); p.ragVz = fz * sp * 0.9 + rand(-1, 1); p.ragVy = 3 + sp * 0.25; p.stun = 2.5 + sp * 0.1;
        damagePed(g, p, sp * 7, v.driver, false);
        g.audio.play("crash", loudness(g, p.x, p.z) * 0.6, g.panFor(p.x, p.z));
        if (v.driver === g.player) { g.reportCrime(1, "hit and run", p); g.addAbility(0.02); }
        v.damage(sp * 0.8);
        if (v.ai === "traffic") v.panic = 3;
      } else {
        const px = hw - Math.abs(lx), pz = hl - Math.abs(lz);
        if (px < pz) { const sgn = Math.sign(lx) || 1; const wx = sgn * px * c, wz = -sgn * px * s; p.x += wx; p.z += wz; }
        else { const sgn = Math.sign(lz) || 1; p.x += sgn * pz * s; p.z += sgn * pz * c; }
      }
    }
  }
  // ped-ped separation (prevent clipping) with smoother push
  for (const o of g.peds as Ped[]) {
    if (o === p || o.vehicle || o.dead) continue;
    const dx = p.x - o.x, dz = p.z - o.z;
    const d2 = dx * dx + dz * dz;
    const minD = (p.radius + o.radius) * 1.2;  // Increased buffer from 1.1 to 1.2
    if (d2 < minD * minD && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      const push = (minD - d) * 0.8;  // Stronger push from 0.6 to 0.8
      // Smooth push with velocity damping to prevent oscillation
      p.x += (dx / d) * push * 0.7; p.z += (dz / d) * push * 0.7;
      p.vx *= 0.95; p.vz *= 0.95;
    }
  }
  // vertical
  const gy = W.groundAt(p.x, p.z, p.y, true, 0.65);
  if (gy <= -2.3 && !p.swim) { p.swim = true; }
  if (p.swim) {
    if (gy > -2.0) p.swim = false;
    p.y = damp(p.y, -2.4 - 0.55, 8, dt);
    if (p.state !== "dead") { p.hp -= dt * 6; if (p.hp <= 0) { p.hp = 1; p.dead = false; damagePed(g, p, 5, null); } }
  } else if (p.y > gy + 0.02 || p.vy > 0) {
    p.vy -= 22 * dt; p.y += p.vy * dt;
    if (p.y <= gy) { if (p.vy < -13) damagePed(g, p, (-p.vy - 13) * 9, null); p.y = gy; p.vy = 0; }
  } else { p.y = gy; p.vy = 0; }
  p.speedNow = Math.hypot(p.vx, p.vz);
}

function civAI(g: any, p: Ped, dt: number) {
  const W = g.world, pl = g.player;
  p.stateT += dt;
  // react to nearby danger: fast nearby cars? player weapon drawn?
  if (p.state === "flee" || p.state === "cower") {
    p.fear -= dt;
    if (p.state === "cower") { pedPhysics(g, p, dt); if (p.fear <= 0) p.state = "flee", p.fear = 3; return; }
    let ax = p.x - p.threatX, az = p.z - p.threatZ; let l = Math.hypot(ax, az) || 1;
    // follow sidewalk graph away: just run in direction, sliding along walls
    const tx = p.x + (ax / l) * 10 + Math.sin(p.stateT * 1.7 + p.id) * 3, tz = p.z + (az / l) * 10 + Math.cos(p.stateT * 1.3 + p.id) * 3;
    pedPhysics(g, p, dt, tx, tz, 5.6);
    p.crouch = false;
    if (Math.random() < dt * 0.3) g.audio.play("scream", loudness(g, p.x, p.z) * 0.5, g.panFor(p.x, p.z));
    if (p.fear <= 0) { p.state = "walk"; p.curNode = W.nearestPedNode(p.x, p.z).id; p.prevNode = -1; }
    return;
  }
  if (p.state === "fight") {
    const t = p.target;
    if (!t || t.dead) { p.state = "flee"; p.fear = 5; return; }
    const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
    p.yaw = Math.atan2(dx, dz);
    if (d > 1.5) pedPhysics(g, p, dt, t.x, t.z, 4); else { pedPhysics(g, p, dt); if (p.meleeT < 0 && Math.random() < dt * 1.6) { p.meleeT = 0; p.meleeHit = false; p.cur = -1; } }
    if (p.meleeT >= 0) { p.meleeT += dt * 2; if (!p.meleeHit && p.meleeT > 0.4) { p.meleeHit = true; if (d < 2.2) { damagePed(g, t, 8, p); g.audio.play("punch", loudness(g, p.x, p.z), g.panFor(p.x, p.z)); } } if (p.meleeT >= 1) p.meleeT = -1; }
    return;
  }
  // scared by player's visible gun / vehicle speed: handled via g.noise → flee. Idle
  if (p.state === "idle") {
    p.idleT += dt; pedPhysics(g, p, dt);
    if (p.phoneT <= 0 && Math.random() < dt * 0.1) p.phoneT = rand(3, 8);
    if (p.phoneT > 0) p.phoneT -= dt;
    if (p.idleT > p.waitT) { p.idleT = 0; p.state = "walk"; p.curNode = W.nearestPedNode(p.x, p.z).id; p.prevNode = -1; }
    return;
  }
  // walk along graph
  if (p.curNode < 0) p.curNode = W.nearestPedNode(p.x, p.z).id;
  if (p.goalNode < 0 || p.path.length === 0) {
    const cur = W.pedNodes[p.curNode];
    const opts: number[] = [];
    for (let i = 0; i < cur.links.length; i++) if (cur.links[i] !== p.prevNode) opts.push(i);
    const li = opts.length ? pick(opts) : Math.floor(Math.random() * cur.links.length);
    const nn = W.pedNodes[cur.links[li]];
    p.goalNode = nn.id; p.path = [{ x: nn.x + rand(-0.8, 0.8), z: nn.z + rand(-0.8, 0.8), cross: cur.cross[li] }]; p.pathI = 0;
    p.crossWait = 0;
  }
  const wp = p.path[0];
  if (wp.cross && p.crossWait >= 0) {
    // wait for gap / signal
    const mx = (p.x + wp.x) / 2, mz = (p.z + wp.z) / 2;
    const busy = nearVehicleMoving(g, mx, mz, 17);
    const n = W.nearestNode(mx, mz);
    const horizontal = Math.abs(wp.x - p.x) > Math.abs(wp.z - p.z); // crossing a N-S road when moving along x
    const traffic = W.signal(n, horizontal ? 0 : 1, g.time);
    const ok = !busy && (!n.signal || traffic === 2 || p.crossWait > 14);
    if (!ok) { p.crossWait += dt; pedPhysics(g, p, dt); p.state = "walk"; return; }
    p.crossWait = -1;
  }
  const dd = Math.hypot(wp.x - p.x, wp.z - p.z);
  pedPhysics(g, p, dt, wp.x, wp.z, p.walkSpeed * (wp.cross ? 1.35 : 1));
  if (dd < 0.9) {
    p.prevNode = p.curNode; p.curNode = p.goalNode; p.goalNode = -1; p.path = [];
    if (Math.random() < 0.04) { p.state = "idle"; p.waitT = rand(3, 12); p.idleT = 0; }
  }
}

function gangAI(g: any, p: Ped, dt: number) {
  const t: Ped | null = p.target && !p.target.dead ? p.target : (p.hostile ? g.player : null);
  p.stateT += dt;
  if (!p.hostile && !t) { pedPhysics(g, p, dt); return; }
  if (!t || t.dead) { pedPhysics(g, p, dt); return; }
  const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
  p.yaw += wrapPi(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 8);
  if (!p.weapon) { p.giveWeapon("smg", 200); p.cur = 0; p.syncGun(); }
  const los = d < 70 && g.world.rayStatic(p.x, p.y + 1.4, p.z, dx / d, 0, dz / d, d) >= d - 0.5;
  const keep = p.tag === "melee" ? 1.4 : 14;
  p.aiming = los && d < 60;
  if (d > keep + 2 || !los) pedPhysics(g, p, dt, t.x, t.z, 4.8); else if (d < keep - 4) pedPhysics(g, p, dt, p.x - dx / d * 3, p.z - dz / d * 3, 3); else pedPhysics(g, p, dt);
  shootAt(g, p, t, dt, los);
}

export function shootAt(g: any, p: Ped, t: Ped, dt: number, los: boolean) {
  p.fireCd -= dt;
  const def = p.def;
  if (!p.weapon || def.type === "melee") return;
  if (p.reloadT > 0) { p.reloadT -= dt; if (p.reloadT <= 0) { p.weapon.mag = def.mag; } return; }
  if (!los) return;
  const d = Math.hypot(t.x - p.x, t.z - p.z);
  if (d > def.range) return;
  if (p.fireCd > 0 || p.reaction > 0) { p.reaction -= dt; return; }
  if (p.weapon.mag <= 0) { p.reloadT = def.reload; return; }
  p.weapon.mag--; p.fireCd = (1 / def.rate) * (def.auto ? 1.6 : 2.4) + rand(0, 0.5);
  const o = new THREE.Vector3(p.x, p.y + 1.45, p.z);
  const tg = new THREE.Vector3(t.x, t.y + (t.vehicle ? 1 : 1.2), t.z);
  const dir = tg.sub(o).normalize();
  const acc = (1 - p.accuracy) * 2.2;
  fireGun(g, p, o, dir, def, 0.5 + acc * (d / 30));
  if (p.weapon.mag === 0) p.weapon.res = 999;
}

// ------------------------------------------------------------------ POLICE ON FOOT
function copFootAI(g: any, p: Ped, dt: number) {
  const pl = g.player;
  if (g.wanted === 0) { // stand down: wander off
    pedPhysics(g, p, dt, p.x + Math.sin(p.id) * 5, p.z + Math.cos(p.id) * 5, 1.2); return;
  }
  p.aiming = false;
  const t = pl.vehicle ? pl.vehicle : pl;
  const tx = t.x, tz = t.z;
  const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
  p.stateT += dt;
  if (!p.weapon) { p.giveWeapon(p.kind === "swat" ? "rifle" : "pistol", 400); p.cur = 0; p.syncGun(); p.accuracy = p.kind === "swat" ? 0.65 : 0.4 + g.wanted * 0.04; }
  const los = d < 75 && g.world.rayStatic(p.x, p.y + 1.4, p.z, dx / (d || 1), 0, dz / (d || 1), d) >= d - 0.8;
  if (los) { g.copSees = true; g.lastKnown.x = pl.x; g.lastKnown.z = pl.z; }
  if (los && d < 45 && !pl.dead) {
    p.yaw += wrapPi(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10);
    p.aiming = true;
    const stopD = p.kind === "swat" ? 18 : 12;
    if (d > stopD) pedPhysics(g, p, dt, tx, tz, 5); else pedPhysics(g, p, dt);
    p.aimPitch = 0;
    shootAt(g, p, pl.vehicle ? (pl.vehicle.driver as Ped) : pl, dt, true);
    // arrest
    if (d < 2.6 && !pl.vehicle && g.wanted <= 2 && pl.speedNow < 2) { g.bustT += dt; } 
  } else {
    // route along sidewalk graph toward last known position
    p.chaseNodeT -= dt;
    if (p.chaseNodeT <= 0 || p.path.length === 0) {
      p.chaseNodeT = 1.6;
      const a = g.world.nearestPedNode(p.x, p.z), b = g.world.nearestPedNode(g.lastKnown.x, g.lastKnown.z);
      const path = g.world.findPedPath(a, b);
      p.path = path.map((n: any) => ({ x: n.x, z: n.z })); p.pathI = 0;
      if (path.length > 1 && Math.hypot(path[0].x - p.x, path[0].z - p.z) < 3) p.path.shift();
    }
    const wp = p.path[0];
    if (wp) { if (Math.hypot(wp.x - p.x, wp.z - p.z) < 1.6) p.path.shift(); pedPhysics(g, p, dt, wp.x, wp.z, 6); }
    else pedPhysics(g, p, dt, g.lastKnown.x, g.lastKnown.z, 6);
  }
  if (!pl.vehicle && g.bustT > 0 && d > 3) g.bustT = Math.max(0, g.bustT - dt);
}

// ------------------------------------------------------------------ TRAFFIC
const STOP_D = R / 2 + 6.5;
function dirOf(a: NavNode, b: NavNode) { const l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }; }

function addTurn(v: Vehicle, P0: NavNode, N0: NavNode, M: NavNode) {
  const dIn = dirOf(P0, N0), dOut = dirOf(N0, M);
  const lIn = { x: dIn.z, z: -dIn.x }, lOut = { x: dOut.z, z: -dOut.x };
  const L = R / 4;
  const axis = Math.abs(dIn.x) > 0.5 ? 1 : 0;
  const E = { x: N0.x + lIn.x * L - dIn.x * (R / 2 + 2), z: N0.z + lIn.z * L - dIn.z * (R / 2 + 2), node: N0, kind: "E", axis };
  const X = { x: N0.x + lOut.x * L + dOut.x * (R / 2 + 2), z: N0.z + lOut.z * L + dOut.z * (R / 2 + 2), node: N0, kind: "X", axis };
  const dot = dIn.x * dOut.x + dIn.z * dOut.z;
  (v.wps as any[]).push(E);
  if (dot > 0.9) { /* straight */ }
  else if (dot < -0.9) {
    (v.wps as any[]).push({ x: N0.x + dIn.x * 9 + lIn.x * 2, z: N0.z + dIn.z * 9 + lIn.z * 2, kind: "m" }, { x: N0.x + dIn.x * 9 - lIn.x * 6, z: N0.z + dIn.z * 9 - lIn.z * 6, kind: "m" });
  } else {
    const C = { x: N0.x + lIn.x * L + lOut.x * L, z: N0.z + lIn.z * L + lOut.z * L };
    for (const t of [0.25, 0.5, 0.75]) {
      const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      (v.wps as any[]).push({ x: a * E.x + b * C.x + c * X.x, z: a * E.z + b * C.z + c * X.z, kind: "m" });
    }
  }
  (v.wps as any[]).push(X);
}
function extendPath(g: any, v: Vehicle) {
  let guard = 0;
  while (v.wps.length < 5 && guard++ < 4) {
    const N0 = v.nodeNext as NavNode, P0 = v.nodePrev as NavNode;
    if (!N0) return;
    const opts = N0.nb.filter((n) => n && n !== P0) as NavNode[];
    const M = opts.length ? pick(opts) : P0;
    if (!M) return;
    // prefer going straight a bit more
    const straight = opts.find((n) => Math.abs(dirOf(N0, n).x - dirOf(P0, N0).x) < 0.1 && Math.abs(dirOf(N0, n).z - dirOf(P0, N0).z) < 0.1);
    const choice = straight && Math.random() < 0.55 ? straight : M;
    addTurn(v, P0, N0, choice);
    v.nodePrev = N0; v.nodeNext = choice;
  }
}

export function weightedVehicle(): string {
  let tot = 0; for (const [, w] of TRAFFIC_MIX) tot += w;
  let r = Math.random() * tot; for (const [id, w] of TRAFFIC_MIX) { r -= w; if (r <= 0) return id; }
  return "sedan";
}

export function spawnVehicle(g: any, id: string, x: number, z: number, yaw: number, color?: string): Vehicle {
  const v = new Vehicle(id, x, z, yaw, color);
  v.y = g.world.groundAt(x, z, 3);
  g.scene.add(v.group);
  g.vehicles.push(v);
  v.updateVisual(0, g.env, g.time);
  return v;
}
export function removeVehicle(g: any, v: Vehicle) {
  g.scene.remove(v.group);
  const i = g.vehicles.indexOf(v); if (i >= 0) g.vehicles.splice(i, 1);
  if (v.driver && v.driver !== g.player) removePed(g, v.driver);
  for (const q of v.passengers) if (q !== g.player) removePed(g, q);
}

export function spawnTrafficCar(g: any, ring = [100, 280]): Vehicle | null {
  const W = g.world, pl = g.player;
  for (let tries = 0; tries < 10; tries++) {
    const n = W.nodeList[Math.floor(Math.random() * W.nodeList.length)];
    const d = Math.hypot(n.x - pl.x, n.z - pl.z);
    if (d < ring[0] || d > ring[1]) continue;
    const opts = n.nb.filter(Boolean) as NavNode[];
    if (!opts.length) continue;
    const B = pick(opts);
    const dir = dirOf(n, B), len = Math.hypot(B.x - n.x, B.z - n.z);
    const t = rand(R / 2 + 14, len - R / 2 - 20);
    const left = { x: dir.z, z: -dir.x };
    const x = n.x + dir.x * t + left.x * R / 4, z = n.z + dir.z * t + left.z * R / 4;
    if (d < 160 && g.inView(x, 1, z)) continue;
    // free space check
    let blocked = false;
    for (const o of g.vehicles as Vehicle[]) if (Math.hypot(o.x - x, o.z - z) < 11) { blocked = true; break; }
    if (blocked) continue;
    const id = weightedVehicle();
    const v = spawnVehicle(g, id, x, z, Math.atan2(dir.x, dir.z));
    v.ai = "traffic"; v.nodePrev = n; v.nodeNext = B; v.cruise = rand(9, 15) * (id === "bus" || id === "truck" ? 0.8 : id === "sport" ? 1.25 : 1);
    v.vx = dir.x * v.cruise; v.vz = dir.z * v.cruise; v.speed = v.cruise;
    v.lightsOn = false;
    extendPath(g, v);
    const drv = spawnPed(g, x, z, makeCivOutfit(x, z), "civ");
    drv.vehicle = v; v.driver = drv; drv.state = "driving"; drv.group.visible = false;
    // attach driver mesh to the vehicle group
    v.model.lean.add(drv.group); drv.group.position.copy(v.model.seat); drv.group.rotation.set(0, 0, 0);
    drv.hp = 60;
    return v;
  }
  return null;
}

export function spawnParkedCar(g: any): Vehicle | null {
  const W = g.world, pl = g.player;
  for (let tries = 0; tries < 8; tries++) {
    const n = W.nodeList[Math.floor(Math.random() * W.nodeList.length)];
    const d = Math.hypot(n.x - pl.x, n.z - pl.z);
    if (d < 50 || d > 200) continue;
    const opts = n.nb.filter(Boolean) as NavNode[];
    if (!opts.length) continue;
    const B = pick(opts);
    if (n.i === 10 && n.k >= 16 && n.k <= 18) continue;
    const dir = dirOf(n, B), len = Math.hypot(B.x - n.x, B.z - n.z);
    const t = rand(R / 2 + 25, len - R / 2 - 25);
    const side = Math.random() < 0.5 ? 1 : -1;
    const left = { x: dir.z, z: -dir.x };
    const x = n.x + dir.x * t + left.x * 8.4 * side, z = n.z + dir.z * t + left.z * 8.4 * side;
    if (g.inView(x, 1, z)) continue;
    if (Math.hypot(x - pl.x, z - pl.z) < 40) continue;
    let blocked = false;
    for (const o of g.vehicles as Vehicle[]) if (Math.hypot(o.x - x, o.z - z) < 7) { blocked = true; break; }
    if (blocked) continue;
    const id = pick(["kei", "kei", "sedan", "sedan", "suv", "van", "scooter", "scooter", "sport", "taxi", "truck"]);
    const v = spawnVehicle(g, id, x, z, Math.atan2(dir.x, dir.z) + (side > 0 ? 0 : Math.PI));
    v.ai = "parked"; v.engineOn = false;
    return v;
  }
  return null;
}

export function updateTraffic(g: any, dt: number) {
  const pl = g.player;
  const qMul = g.settings.quality === "low" ? 0.45 : g.settings.quality === "medium" ? 0.7 : 1;
  const maxCars = Math.floor(120 * g.settings.traffic * qMul);  // Increased from 75 to 120
  const maxParked = Math.floor(40 * g.settings.traffic);  // Increased from 26 to 40
  g.carSpawnT -= dt;
  if (g.carSpawnT <= 0) {
    g.carSpawnT = 0.18;  // More frequent from 0.25 to 0.18
    const moving = g.vehicles.filter((v: Vehicle) => v.ai === "traffic").length;
    const parked = g.vehicles.filter((v: Vehicle) => v.ai === "parked").length;
    if (moving < maxCars) spawnTrafficCar(g);
    else if (parked < maxParked) spawnParkedCar(g);
    // highway traffic
    if (pl.y > 5 && Math.random() < 0.8) spawnHighwayCar(g);  // More frequent from 0.6 to 0.8
  }
  for (let i = g.vehicles.length - 1; i >= 0; i--) {
    const v: Vehicle = g.vehicles[i];
    const d = Math.hypot(v.x - pl.x, v.z - pl.z);
    const keep = v.isPlayer || v.personal || v.tag === "mission" || v === pl.vehicle || v.ownerChar;
    if (!keep) {
      if ((v.ai === "traffic" || v.ai === "highway" || v.ai === "parked") && d > (v.ai === "parked" ? 260 : 330) && !g.inView(v.x, 1, v.z)) { removeVehicle(g, v); continue; }
      if (v.ai === "none" && !v.driver && d > 300 && !g.inView(v.x, 1, v.z)) { removeVehicle(g, v); continue; }
      if (v.wreck && d > 120 && !g.inView(v.x, 1, v.z)) { v.despawnT += dt; if (v.despawnT > 12) { removeVehicle(g, v); continue; } }
      if (v.ai === "police" && g.wanted === 0 && d > 160 && !g.inView(v.x, 1, v.z)) { removeVehicle(g, v); continue; }
    }
    // a driverless car is abandoned: it stops where it is and is cleared once nobody is looking
    if ((v.ai === "traffic" || v.ai === "highway") && !v.driver && v !== pl.vehicle) { v.ai = "none"; v.abandoned = true; }
    // drivers get out of a burning or badly wrecked car and run
    if ((v.ai === "traffic" || v.ai === "highway") && v.driver && v.driver !== pl && v.kind !== "heli" && (v.dead || v.hp < v.maxHp * 0.2)) bail(g, v);
    if (!keep) {
      const seen = g.inView(v.x, 1, v.z);
      if (v.abandoned && !v.driver && d > 120 && !seen) { removeVehicle(g, v); continue; }
      if (v.ai === "traffic" && v.jamT > 0 && v.stuckT > 18 && d > 45 && !seen) { removeVehicle(g, v); continue; }
      if (v.ai === "highway" && v.stuckT > 6 && d > 60 && !seen) { removeVehicle(g, v); continue; }
    }
    if (v.ai === "traffic" && v.driver && !v.dead) driveTraffic(g, v, dt);
    else if (v.ai === "highway" && v.driver && !v.dead) driveHighway(g, v, dt);
    else if (v.ai === "mission" && v.driver && !v.dead) g.missions.driveVehicle(v, dt);
    else if (v.ai !== "police" && v.ai !== "mission" && v.ai !== "racer" && !v.isPlayer && v.ai !== "swat") { v.input.throttle = 0; v.input.reverse = false; v.input.brake = v.ai === "parked" ? 1 : 0.5; v.input.steer = 0; if (v.dead && v.ai === "traffic") v.input.brake = 0; }
  }
}

function bail(g: any, v: Vehicle) {
  const p = v.driver!;
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  v.driver = null; v.ai = "none"; v.abandoned = true; v.input.throttle = 0; v.input.brake = 1; v.input.reverse = false;
  p.vehicle = null; p.x = v.x + c * (v.def.w / 2 + 0.9); p.z = v.z - s * (v.def.w / 2 + 0.9); p.y = v.y;
  v.model.lean.remove(p.group); g.scene.add(p.group); p.group.visible = true;
  p.state = "flee"; p.fear = 8; p.threatX = v.x; p.threatZ = v.z;
}

function spawnHighwayCar(g: any) {
  const pl = g.player; const hw = g.world.highway;
  if (g.vehicles.filter((v: Vehicle) => v.ai === "highway").length > 16) return;
  const dirSign = Math.random() < 0.5 ? 1 : -1;
  const x = clamp(pl.x + dirSign * -1 * rand(120, 260), hw.x0 + 300, hw.x1 - 300);
  const lane = pick([1.8, 4.8]);
  const z = dirSign > 0 ? -lane : lane;
  for (const o of g.vehicles as Vehicle[]) if (Math.hypot(o.x - x, o.z - z) < 20) return;
  const id = pick(["sedan", "sedan", "kei", "sport", "van", "taxi", "suv", "truck"]);
  const v = spawnVehicle(g, id, x, z, dirSign > 0 ? Math.PI / 2 : -Math.PI / 2);
  v.y = hw.h; v.onHighway = true; v.ai = "highway"; v.lane = z; v.cruise = rand(20, 30);
  v.vx = dirSign * v.cruise; v.vz = 0;
  const drv = spawnPed(g, x, z, makeCivOutfit(x, z), "civ"); drv.vehicle = v; v.driver = drv; drv.state = "driving"; drv.group.visible = false;
  v.model.lean.add(drv.group); drv.group.position.copy(v.model.seat);
}
function driveHighway(g: any, v: Vehicle, dt: number) {
  const dirSign = Math.sin(v.yaw) > 0 ? 1 : -1;
  const lookX = v.x + dirSign * 18;
  const ez = v.lane - v.z;
  const targetYaw = dirSign > 0 ? Math.PI / 2 : -Math.PI / 2;
  const steerWant = clamp(wrapPi(targetYaw - v.yaw) * 2 - dirSign * ez * 0.25, -1, 1);
  v.input.steer = steerWant;
  let target = v.cruise;
  for (const o of g.vehicles as Vehicle[]) {
    if (o === v || !o.onHighway) continue;
    const dx = (o.x - v.x) * dirSign;
    if (dx > 0 && dx < 30 && Math.abs(o.z - v.z) < 2.4) target = Math.min(target, Math.max(0, o.speed * 0.9 - (30 - dx) * 0.4));
  }
  const pl = g.player.vehicle;
  if (pl && pl.onHighway) { const dx = (pl.x - v.x) * dirSign; if (dx > 0 && dx < 28 && Math.abs(pl.z - v.z) < 2.4) target = Math.min(target, Math.max(0, pl.speed * 0.8 - (28 - dx) * 0.5)); }
  if (v.panic > 0) { v.panic -= dt; target = Math.min(target * 1.3, v.cruise * 1.3); }
  v.stuckT = v.speed < 0.5 ? v.stuckT + dt : 0;
  const sp = v.speed;
  v.input.throttle = sp < target ? clamp((target - sp) * 0.5, 0, 1) : 0; v.input.brake = sp > target + 1 ? clamp((sp - target) * 0.3, 0, 1) : 0;
  void lookX;
}

function driveTraffic(g: any, v: Vehicle, dt: number) {
  if (v.wps.length < 4) extendPath(g, v);
  const wp: any = v.wps[0];
  if (!wp) { v.input.throttle = 0; v.input.brake = 1; return; }
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  let dx = wp.x - v.x, dz = wp.z - v.z, d = Math.hypot(dx, dz);
  if (d < 6.5 && v.wps.length > 1) { v.wps.shift(); }
  const wp2: any = v.wps[0];
  dx = wp2.x - v.x; dz = wp2.z - v.z;
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  const ang = Math.atan2(lx, lz);
  v.input.steer = clamp(ang * 2.0, -1, 1);
  let target = v.cruise * (1 - 0.55 * Math.min(1, Math.abs(ang) * 1.3));
  // lights
  let lightNode: any = null, lAxis = 0, redWait = false;
  for (const w of v.wps as any[]) { if (w.kind === "E") { lightNode = w.node; lAxis = w.axis; break; } }
  if (lightNode && lightNode.signal) {
    const along = (lightNode.x - v.x) * s + (lightNode.z - v.z) * c;
    const dStop = along - STOP_D;
    const st = g.world.signal(lightNode, lAxis, g.time);
    if (st !== 0 && dStop > -3 && dStop < 70) {
      redWait = true;
      const vmax = Math.sqrt(2 * 7 * Math.max(0, dStop));
      if (st === 2 || (st === 1 && v.speed * v.speed > 2 * 7 * Math.max(0, dStop) * 0.7)) {
        target = Math.min(target, dStop < 1.2 ? 0 : vmax * 0.8);
        if (dStop < 4 && v.speed > 1) target = 0;
      }
    }
  }
  // obstacles ahead - widened safety gap to prevent multi-car pileups
  let nearest = 99, blocker: Vehicle | null = null, giveWay = 99;
  if (v.bypassT > 0) v.bypassT -= dt;
  for (const o of g.vehicles as Vehicle[]) {
    if (o === v || (v.bypassT > 0 && o.id === v.blockerId)) continue;
    const ox = o.x - v.x, oz = o.z - v.z;
    if (Math.abs(ox) > 35 || Math.abs(oz) > 35) continue;  // Widened from 28 to 35
    const fwd = ox * s + oz * c, lat = ox * c - oz * s;
    if (fwd > 0 && fwd < 30 && Math.abs(lat) < (v.def.w + o.def.w) / 2 + 0.5 + Math.abs(ang) * 2.0) {
      const gap = fwd - (v.def.l + o.def.l) / 2 - 2;
      if (gap < nearest) { nearest = gap; blocker = o; }
    }
    // crossing paths (junctions): look 1.6 s ahead and let the other car through
    if (fwd > 0 && fwd < 24 && o.totalSpeed > 1.5) {
      const mine = Math.max(v.speed, 3), minD = (v.def.w + o.def.w) / 2 + 0.9;
      for (let t = 0.4; t <= 1.6; t += 0.4) {
        if (Math.hypot(ox + (o.vx - s * mine) * t, oz + (o.vz - c * mine) * t) < minD) {
          const theySeeMe = -(ox * Math.sin(o.yaw) + oz * Math.cos(o.yaw)) > 0;
          if (!theySeeMe || v.id > o.id) giveWay = Math.min(giveWay, fwd);
          break;
        }
      }
    }
  }
  for (const p of g.peds as Ped[]) {
    if (p.vehicle || p.dead && p.fallen < 0.5) continue;
    const ox = p.x - v.x, oz = p.z - v.z;
    if (Math.abs(ox) > 25 || Math.abs(oz) > 25) continue;  // Widened from 20 to 25
    const fwd = ox * s + oz * c, lat = ox * c - oz * s;
    if (fwd > 0 && fwd < 20 && Math.abs(lat) < v.def.w / 2 + 2.0) nearest = Math.min(nearest, fwd - v.def.l / 2 - 1);
  }
  const pl = g.player;
  if (!pl.vehicle) { const ox = pl.x - v.x, oz = pl.z - v.z; const fwd = ox * s + oz * c, lat = ox * c - oz * s; if (fwd > 0 && fwd < 25 && Math.abs(lat) < v.def.w / 2 + 1.5) nearest = Math.min(nearest, fwd - v.def.l / 2 - 1); }
  if (nearest < 99) {
    // maintain safe following distance; full stop if very close
    const safe = 8.0;  // Widened from 6.5 to 8.0
    if (nearest < safe) target = 0;
    else target = Math.min(target, Math.max(0, (nearest - safe) * 1.4));
    if (nearest < 8 && v.speed < 2) { v.honkT += dt; if (v.honkT > 3 && Math.random() < dt * 0.5) { g.honk(v); } }
  } else v.honkT = 0;
  if (v.panic > 0) { v.panic -= dt; if (nearest > 12) target = Math.min(target * 1.4, v.cruise * 1.4); }
  if (giveWay < 99) target = Math.min(target, giveWay > 9 ? 2 : 0);
  // getting out of a jam: after waiting behind something that is not moving, steer round it
  const stopped = Math.abs(v.speed) < 0.6;
  if (stopped && !redWait) { v.jamT += dt; v.stuckT += dt; } else { v.jamT = Math.max(0, v.jamT - dt * 2); if (!stopped) v.stuckT = 0; }
  const dead = !!blocker && (!blocker.driver || blocker.wreck || blocker.dead);
  if (v.bypassT <= 0 && v.jamT > (dead ? 2.5 : 8)) {
    v.jamT = 0.01; v.bypassT = 5; v.blockerId = blocker ? blocker.id : 0;
    // too close to swing out: back up a little first, only if nothing is behind
    const clear = !(g.vehicles as Vehicle[]).some((o) => { if (o === v) return false; const ox = o.x - v.x, oz = o.z - v.z; const back = -(ox * s + oz * c); return back > 0 && back < v.def.l + 4 && Math.abs(ox * c - oz * s) < 2.5; });
    if (blocker && nearest < 2 && clear) v.reverseT = 0.9;
  }
  if (v.bypassT > 0) {
    const l = Math.hypot(dx, dz) || 1, fx = dx / l, fz = dz / l, off = v.def.w + 1.8;
    // traffic keeps left, so overtake on the right (-fz, fx)
    const ax = fx * 8 - fz * off, az = fz * 8 + fx * off;
    v.input.steer = clamp(Math.atan2(ax * c - az * s, ax * s + az * c) * 2, -1, 1);
    const inWay = nearest < 2;
    target = redWait && target < 1 ? 0 : inWay ? 0 : Math.max(Math.min(target, 5), 3.5);
  }
  if (v.reverseT > 0) { v.reverseT -= dt; v.input.throttle = 0; v.input.brake = 1; v.input.reverse = true; v.input.steer *= -1; return; }
  v.input.reverse = false;
  const sp = v.speed;
  if (sp < target) { v.input.throttle = clamp((target - sp) * 0.6, 0, 1); v.input.brake = 0; }
  else { v.input.throttle = 0; v.input.brake = clamp((sp - target) * 0.5, 0, 1); }
  if (target === 0 && sp < 0.5) { v.input.brake = 1; v.input.throttle = 0; }
}

// ------------------------------------------------------------------ POLICE
export function updatePolice(g: any, dt: number) {
  const pl = g.player; const W = g.world;
  const lvl = g.wanted;
  const wantCars = [0, 3, 5, 7, 9, 12][lvl], wantFoot = [0, 2, 4, 6, 8, 12][lvl], wantHeli = [0, 0, 1, 1, 2, 3][lvl], wantSwat = lvl >= 3 ? (lvl >= 5 ? 3 : 2) : 0;
  const cops = g.vehicles.filter((v: Vehicle) => v.ai === "police" && !v.dead);
  const swats = g.vehicles.filter((v: Vehicle) => v.ai === "swat" && !v.dead);
  const helis = cops.filter((v: Vehicle) => v.kind === "heli");
  const cars = cops.filter((v: Vehicle) => v.kind !== "heli");
  g.policeSpawnT -= dt;
  if (lvl > 0 && g.policeSpawnT <= 0) {
    g.policeSpawnT = 0.8;
    // officers already on foot count too, otherwise every emptied car is replaced and the crowd never stops growing
    const onFoot = g.peds.filter((p: Ped) => (p.kind === "cop" || p.kind === "swat") && !p.vehicle && !p.dead && Math.hypot(p.x - pl.x, p.z - pl.z) < 120).length;
    if (helis.length < wantHeli) spawnPoliceHeli(g);
    else if (onFoot >= wantFoot + 2) { /* enough officers on scene */ }
    else if (cars.length < wantCars) spawnPoliceCar(g, "police");
    else if (swats.length < wantSwat) spawnPoliceCar(g, "swat");
    const footCops = g.peds.filter((p: Ped) => (p.kind === "cop" || p.kind === "swat") && !p.vehicle && !p.dead);
    if (footCops.length < wantFoot && cars.length + swats.length > 0) {
      const v = pick([...cars, ...swats]) as Vehicle;
      if (v && Math.hypot(v.x - pl.x, v.z - pl.z) < 90 && v.totalSpeed < 8) copExit(g, v);
    }
  }
  // police car AI
  for (const v of g.vehicles as Vehicle[]) {
    if (v.ai !== "police" && v.ai !== "swat") continue;
    v.sirenOn = lvl > 0; v.lightsOn = true;
    if (v.kind === "heli") { heliAI(g, v, dt); continue; }
    if (v.dead) continue;
    if (lvl === 0) { // return to patrol
      v.ai = "traffic"; v.sirenOn = false; v.cruise = 11; if (!v.nodeNext) { const n = W.nearestNode(v.x, v.z); v.nodeNext = n; v.nodePrev = n.nb.find(Boolean); } v.wps = []; continue;
    }
    chaseDrive(g, v, dt);
  }
  // wanted state
  if (lvl > 0) {
    g.copSees = false;
    // cops in range with los
    for (const v of cops.concat(swats)) {
      const d = Math.hypot(v.x - pl.x, v.z - pl.z);
      if (d < 70) { if (v.kind === "heli" || W.rayStatic(v.x, v.y + 1.2, v.z, (pl.x - v.x) / d, ((pl.y + 1) - (v.y + 1.2)) / d, (pl.z - v.z) / d, d) >= d - 1) g.copSees = true; }
    }
    for (const p of g.peds as Ped[]) if ((p.kind === "cop" || p.kind === "swat") && !p.dead && !p.vehicle) { const d = Math.hypot(p.x - pl.x, p.z - pl.z); if (d < 55) { if (W.rayStatic(p.x, p.y + 1.4, p.z, (pl.x - p.x) / d, 0, (pl.z - p.z) / d, d) >= d - 1) g.copSees = true; } }
    if (g.copSees) { 
      g.evadeT = 0; 
      g.lastKnown.x = pl.x; 
      g.lastKnown.z = pl.z; 
      g.searching = false; 
    } else { 
      g.evadeT += dt; 
      g.searching = true; 
    }
    const need = 14 + lvl * 5;
    if (g.evadeT > need && !g.copSees) { 
      g.setWanted(lvl - 1); 
      g.evadeT = 0; 
      if (g.wanted === 0) g.notify("Wanted level lost", "good"); 
    }
  } else { g.searching = false; g.evadeT = 0; }
  // busted check
  if (g.bustT > 2.2 && !pl.dead && !pl.vehicle) g.onBusted();
  // cops in cars that are stuck near player get out
  let onScene = g.peds.filter((p: Ped) => (p.kind === "cop" || p.kind === "swat") && !p.vehicle && !p.dead && Math.hypot(p.x - pl.x, p.z - pl.z) < 120).length;
  for (const v of cars.concat(swats)) {
    if (onScene >= wantFoot + 2) break;
    const d = Math.hypot(v.x - pl.x, v.z - pl.z);
    if (v.driver && d < 28 && !pl.vehicle && v.totalSpeed < 5 && lvl > 0) { onScene += 1 + v.passengers.length; copExit(g, v); }
  }
}

function spawnPoliceCar(g: any, id: "police" | "swat") {
  const W = g.world, pl = g.player;
  const tgt = g.searching ? g.lastKnown : { x: pl.x, z: pl.z };
  for (let tries = 0; tries < 14; tries++) {
    const n = W.nodeList[Math.floor(Math.random() * W.nodeList.length)];
    const d = Math.hypot(n.x - tgt.x, n.z - tgt.z);
    if (d < 130 || d > 280) continue;
    if (n.i === 10 && n.k >= 16 && n.k <= 18) continue;
    const opts = n.nb.filter(Boolean) as NavNode[]; if (!opts.length) continue;
    const B = pick(opts); const dir = dirOf(n, B);
    const left = { x: dir.z, z: -dir.x };
    const x = n.x + dir.x * 30 + left.x * R / 4, z = n.z + dir.z * 30 + left.z * R / 4;
    if (g.inView(x, 1, z) && d < 200) continue;
    if (Math.hypot(x - pl.x, z - pl.z) < 80) continue;
    for (const o of g.vehicles as Vehicle[]) if (Math.hypot(o.x - x, o.z - z) < 10) { tries++; }
    const v = spawnVehicle(g, id, x, z, Math.atan2(dir.x, dir.z));
    v.ai = id === "swat" ? "swat" : "police"; v.nodeNext = B; v.nodePrev = n; v.cruise = 30; v.sirenOn = true; v.lightsOn = true;
    const drv = spawnPed(g, x, z, makeCopOutfit(id === "swat"), id === "swat" ? "swat" : "cop"); drv.vehicle = v; v.driver = drv; drv.state = "driving"; drv.group.visible = false; drv.hp = drv.maxHp = id === "swat" ? 180 : 110;
    v.model.lean.add(drv.group); drv.group.position.copy(v.model.seat);
    if (id === "swat") { const c2 = spawnPed(g, x, z, makeCopOutfit(true), "swat"); c2.vehicle = v; v.passengers.push(c2); c2.group.visible = false; v.model.lean.add(c2.group); c2.group.position.set(0.4, v.model.seat.y, v.model.seat.z - 0.9); }
    else { const c2 = spawnPed(g, x, z, makeCopOutfit(false), "cop"); c2.vehicle = v; v.passengers.push(c2); c2.group.visible = false; v.model.lean.add(c2.group); c2.group.position.set(0.4, v.model.seat.y, v.model.seat.z); }
    v.wps = [];
    g.audio.play("beep");
    return v;
  }
  return null;
}
function spawnPoliceHeli(g: any) {
  const pl = g.player;
  const a = rand(0, Math.PI * 2);
  const x = pl.x + Math.cos(a) * 280, z = pl.z + Math.sin(a) * 280;
  const v = spawnVehicle(g, "pheli", x, z, a + Math.PI);
  v.ai = "police"; v.y = 60; v.heliAlt = rand(34, 48); v.sirenOn = true; v.engineOn = true;
  const drv = spawnPed(g, x, z, makeCopOutfit(true), "swat"); drv.vehicle = v; v.driver = drv; drv.group.visible = false; drv.state = "driving";
  v.model.lean.add(drv.group); drv.group.position.copy(v.model.seat);
  return v;
}
function copExit(g: any, v: Vehicle) {
  const list = [v.driver, ...v.passengers].filter(Boolean) as Ped[];
  if (!list.length) return;
  list.forEach((p, i) => {
    if (p.dead) return;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const side = i % 2 === 0 ? 1 : -1;
    p.vehicle = null; p.x = v.x + c * side * (v.def.w / 2 + 1.0); p.z = v.z - s * side * (v.def.w / 2 + 1.0); p.y = v.y;
    v.model.lean.remove(p.group); g.scene.add(p.group); p.group.visible = true; p.state = "chase"; p.hostile = true;
    p.curNode = -1; p.path = []; p.accuracy = 0.35 + g.wanted * 0.07;
  });
  v.driver = null; v.passengers = []; v.abandoned = true;
  v.input.throttle = 0; v.input.brake = 1; v.sirenOn = g.wanted > 0;
  v.ai = "none";
  if (Math.random() < 0.0) v.ai = "police";
}

export function chaseDrive(g: any, v: Vehicle, dt: number) {
  const pl = g.player; const W = g.world;
  if (!v.driver) { v.input.throttle = 0; v.input.brake = 1; return; }
  const tgt = pl.vehicle ? pl.vehicle : pl;
  const knownX = g.searching ? g.lastKnown.x : tgt.x, knownZ = g.searching ? g.lastKnown.z : tgt.z;
  const dx = knownX - v.x, dz = knownZ - v.z, d = Math.hypot(dx, dz);
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  let tx = knownX, tz = knownZ;
  const los = d < 60 && W.rayStatic(v.x, v.y + 1.2, v.z, dx / (d || 1), 0, dz / (d || 1), d) >= d - 1;
  if (!los || d > 60 || tgt.y > 4) {
    v.pathT -= dt;
    if (v.pathT <= 0 || v.path.length === 0) {
      v.pathT = 1.5;
      const a = W.nearestNode(v.x, v.z), b = W.nearestNode(knownX, knownZ);
      let path = W.findPath(a, b);
      if (path.length > 1) {
        // skip first node if it's behind us
        const f = path[0], dd = (f.x - v.x) * s + (f.z - v.z) * c;
        if (dd < 3 && path.length > 1) path = path.slice(1);
      }
      v.path = path.map((n: any) => ({ x: n.x, z: n.z })); 
    }
    // follow nodes with offset toward the road centre; loose steering
    while (v.path.length > 1 && Math.hypot(v.path[0].x - v.x, v.path[0].z - v.z) < 15) v.path.shift();
    if (v.path[0]) { tx = v.path[0].x; tz = v.path[0].z; }
    if (v.path.length === 1 && Math.hypot(v.path[0].x - v.x, v.path[0].z - v.z) < 15) { tx = knownX; tz = knownZ; }
  }
  const ex = tx - v.x, ez = tz - v.z;
  const lx = ex * c - ez * s, lz = ex * s + ez * c;
  const ang = Math.atan2(lx, lz);
  v.input.steer = clamp(ang * 2.4, -1, 1);
  let target = v.def.maxSpeed * (v.ai === "swat" ? 0.62 : 0.78) * (1 - 0.6 * Math.min(1, Math.abs(ang)));
  if (los && d < 14 && pl.vehicle) target = Math.max(target, 18);
  if (!pl.vehicle && d < 30) target = Math.min(target, Math.max(0, (d - 10) * 0.8)); // pull up short of a suspect on foot instead of ramming them
  if (d < 12 && !pl.vehicle) target = 3;
  if (d < 6 && pl.vehicle && pl.vehicle.speed < 3) target = 0;
  // avoid other vehicles slightly
  for (const o of g.vehicles as Vehicle[]) {
    if (o === v) continue;
    const ox = o.x - v.x, oz = o.z - v.z; if (Math.abs(ox) > 14 || Math.abs(oz) > 14) continue;
    const fwd = ox * s + oz * c, lat = ox * c - oz * s;
    if (fwd > 0 && fwd < 10 && Math.abs(lat) < 2.4 && o !== pl.vehicle) { target = Math.min(target, Math.max(4, (fwd - 4) * 1.5)); v.input.steer = clamp(v.input.steer - Math.sign(lat || 1) * 0.5, -1, 1); }
  }
  const sp = v.speed;
  if (v.reverseT > 0) { v.reverseT -= dt; v.input.throttle = 0; v.input.brake = 1; v.input.reverse = true; v.input.steer *= -1; return; }
  v.input.reverse = false;
  if (Math.abs(sp) < 1 && target > 3) { v.stuckT += dt; if (v.stuckT > 2.2) { v.reverseT = 1.4; v.stuckT = 0; } } else v.stuckT = 0;
  if (sp < target) { v.input.throttle = clamp((target - sp) * 0.5, 0, 1); v.input.brake = 0; } else { v.input.throttle = 0; v.input.brake = clamp((sp - target) * 0.35, 0, 1); }
  v.sirenOn = true;
}

function heliAI(g: any, v: Vehicle, dt: number) {
  const pl = g.player;
  if (v.dead) return;
  const ang = g.time * 0.25 + v.id;
  const tx = (g.searching ? g.lastKnown.x : pl.x) + Math.cos(ang) * 32, tz = (g.searching ? g.lastKnown.z : pl.z) + Math.sin(ang) * 32;
  const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz);
  const want = Math.atan2(dx, dz);
  v.input.steer = clamp(wrapPi(want - v.yaw) * 1.5, -1, 1);
  v.yaw += clamp(wrapPi(want - v.yaw), -1, 1) * dt * 0.8 * 0;
  v.input.throttle = clamp(d / 60, 0.05, 1) * (Math.abs(wrapPi(want - v.yaw)) < 0.8 ? 1 : 0.2);
  v.input.up = clamp((pl.y + v.heliAlt + 20 - v.y) * 0.15, -1, 1);
  v.engineOn = true;
  // shoot at player at 4+
  if (g.wanted >= 4 && d < 90) {
    v.stateT = (v.stateT || 0) + dt;
    if (v.stateT > 0.35) {
      v.stateT = 0;
      const o = new THREE.Vector3(v.x, v.y, v.z); const t = new THREE.Vector3(pl.x + rand(-2, 2), pl.y + 1.2, pl.z + rand(-2, 2));
      const dir = t.sub(o).normalize();
      fireGun(g, v.driver!, o, dir, { ...({} as any), id: "smg", dmg: 8, rate: 8, spread: 0.05, range: 120, pellets: 1, recoil: 0, snd: "smg", type: "gun", auto: true, twoHand: true, mag: 30 } as any, 1);
    }
  }
}
(Vehicle.prototype as any).stateT = 0;

export function aimPolice() { /* placeholder to keep tree-shaking predictable */ }
export { DISTRICTS, P };
