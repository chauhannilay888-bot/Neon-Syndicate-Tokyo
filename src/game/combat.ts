import * as THREE from "three";
import { WEAPON_BY_ID, type WeaponDef } from "./config";
import { Ped, Vehicle } from "./entities";
import { clamp, rand, wrapPi } from "./util";

export interface Projectile { kind: "grenade" | "rocket"; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; fuse: number; owner: Ped | null; mesh: THREE.Mesh; trail: number }
export interface Pickup { x: number; y: number; z: number; kind: string; amount: number; id?: string; mesh: THREE.Object3D; t: number; ttl: number }
export interface Hit { t: number; type: "none" | "world" | "ped" | "vehicle"; ped?: Ped; vehicle?: Vehicle; head?: boolean; lethal?: boolean }

const tmpV = new THREE.Vector3();

export function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cy: number, cz: number, r: number): number {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca < 0) return -1;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  if (d2 > r * r) return -1;
  return tca - Math.sqrt(r * r - d2);
}

export function hitscan(g: any, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, shooter: Ped | null, ignoreVeh: Vehicle | null = null): Hit {
  const hit: Hit = { t: range, type: "none" };
  const ts = g.world.rayStatic(ox, oy, oz, dx, dy, dz, range);
  if (ts < range) { hit.t = ts; hit.type = "world"; }
  for (const p of g.peds as Ped[]) {
    if (p === shooter || p.dead || p.vehicle) continue;
    const px = p.x - ox, pz = p.z - oz;
    const along = px * dx + pz * dz;
    if (along < -1 || along > hit.t + 1) continue;
    if (Math.abs(px * dz - pz * dx) > 1.2) continue;
    const crouch = p.crouch ? 0.65 : 1;
    const th = raySphere(ox, oy, oz, dx, dy, dz, p.x, p.y + 1.62 * crouch, p.z, 0.2);
    if (th >= 0 && th < hit.t) { hit.t = th; hit.type = "ped"; hit.ped = p; hit.head = true; hit.lethal = true; continue; }
    const tc = raySphere(ox, oy, oz, dx, dy, dz, p.x, p.y + 1.15 * crouch, p.z, 0.36);
    if (tc >= 0 && tc < hit.t) { hit.t = tc; hit.type = "ped"; hit.ped = p; hit.head = false; hit.lethal = true; continue; }
    const tl = raySphere(ox, oy, oz, dx, dy, dz, p.x, p.y + 0.55 * crouch, p.z, 0.32);
    if (tl >= 0 && tl < hit.t) { hit.t = tl; hit.type = "ped"; hit.ped = p; hit.head = false; hit.lethal = false; }
  }
  for (const v of g.vehicles as Vehicle[]) {
    if (v === ignoreVeh || v.group.visible === false) continue;
    const px = v.x - ox, pz = v.z - oz;
    if (Math.abs(px) > range + 8 || Math.abs(pz) > range + 8) continue;
    const along = px * dx + pz * dz;
    if (along < -8 || along > hit.t + 8) continue;
    if (Math.abs(px * dz - pz * dx) > v.def.l) continue;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const rx = ox - v.x, rz = oz - v.z;
    const lox = rx * c - rz * s, loz = rx * s + rz * c, loy = oy - v.y;
    const ldx = dx * c - dz * s, ldz = dx * s + dz * c;
    const hw = v.def.w / 2, hl = v.def.l / 2, hh = v.def.h + 0.2;
    let t0 = 0, t1 = hit.t;
    const o = [lox, loy, loz], d = [ldx, dy, ldz], mn = [-hw, 0.1, -hl], mx = [hw, hh, hl];
    let ok = true;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-9) { if (o[k] < mn[k] || o[k] > mx[k]) { ok = false; break; } }
      else { let ta = (mn[k] - o[k]) / d[k], tb = (mx[k] - o[k]) / d[k]; if (ta > tb) { const q = ta; ta = tb; tb = q; } if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) { ok = false; break; } }
    }
    if (ok && t0 < hit.t) { hit.t = t0; hit.type = "vehicle"; hit.vehicle = v; hit.ped = undefined; }
  }
  return hit;
}

/** Fire the ped's current gun. dir must be normalized. */
export function fireGun(g: any, p: Ped, origin: THREE.Vector3, dir: THREE.Vector3, def: WeaponDef, spreadMul = 1) {
  const isPlayer = p === g.player;
  const muzzle = tmpV;
  if (p.human.gun) p.human.muzzleWorld(muzzle); else muzzle.copy(origin);
  if (muzzle.distanceTo(origin) > 4) muzzle.copy(origin);
  // through the scope the shot leaves from the eye, so it lands exactly on the reticle
  const scoped = isPlayer && g.scoped;
  if (scoped) muzzle.copy(g.camera.position);
  const mx = muzzle.x, my = muzzle.y, mz = muzzle.z;
  if (def.type === "launcher") { launchRocket(g, p, new THREE.Vector3(mx, my, mz), dir); g.audio.play("rpg", loudness(g, p.x, p.z), g.panFor(p.x, p.z)); g.noise(p.x, p.z, 120, p); return; }
  g.audio.play(def.snd, loudness(g, p.x, p.z), g.panFor(p.x, p.z));
  g.noise(p.x, p.z, def.id === "pistol" ? 55 : 90, p);
  // muzzle flash
  if (!scoped) g.fx.fire.spawn(mx, my, mz, 0, 0, 0, 0.05, 0.5, 0.2, [1, 0.8, 0.4, 0.9], [1, 0.4, 0.1, 0], 0, 0);
  if (g.env.night > 0.2 || true) { g.flashLight(mx, my, mz, 1.0); }
  const pellets = def.pellets;
  const focus = isPlayer && g.abilityActive && g.player.charId === "mika" ? 0.2 : 1;
  const aimMul = isPlayer ? (g.aiming ? 0.6 : 1.5) * (p.crouch ? 0.8 : 1) * (g.player.speedNow > 5 ? 1.8 : 1) : 1;
  for (let k = 0; k < pellets; k++) {
    const sp = scoped || (isPlayer && g.aiming && pellets === 1) ? 0 : def.spread * spreadMul * aimMul * focus;
    const d = new THREE.Vector3(dir.x + rand(-sp, sp), dir.y + rand(-sp, sp), dir.z + rand(-sp, sp)).normalize();
    const h = hitscan(g, mx, my, mz, d.x, d.y, d.z, def.range, p, p.vehicle);
    const ex = mx + d.x * h.t, ey = my + d.y * h.t, ez = mz + d.z * h.t;
    if (!scoped) g.fx.tracers.add(mx, my, mz, ex, ey, ez);
    if (h.type === "ped" && h.ped) {
      const lethal = !!(h as any).lethal || !!h.head;
      let dmg = def.dmg * (lethal ? 4 : 0.4);
      // the three playable characters take ordinary damage: no one-shot kills
      const tough = h.ped.kind === "player" || h.ped.kind === "char";
      if (def.pellets > 1) dmg *= clamp(1 - h.t / def.range, 0.2, 1);
      if (lethal) dmg = Math.max(dmg, 180);
      if (tough) dmg = def.dmg * (h.head ? 0.9 : lethal ? 0.6 : 0.35) * (def.pellets > 1 ? clamp(1 - h.t / def.range, 0.2, 1) : 1);
      damagePed(g, h.ped, dmg, p, !!h.head);
      spawnBlood(g, ex, ey, ez, d.x * 2, 1, d.z * 2, lethal ? 16 : 5);
      if (isPlayer) g.hitMarker = lethal ? 2 : 1;
    } else if (h.type === "vehicle" && h.vehicle) {
      const v = h.vehicle;
      v.damage(def.dmg * (def.pellets > 1 ? 0.6 : 1.2) * (def.id === "sniper" ? 2 : 1), p);
      if (v.driver && Math.random() < 0.08 && v.driver !== p) damagePed(g, v.driver, def.dmg * 0.8, p, false);
      sparks(g, ex, ey, ez, 6);
      g.audio.play("ricochet", loudness(g, ex, ez) * 0.7, g.panFor(ex, ez));
      if (v.ai === "traffic" || v.ai === "parked") { v.panic = 6; if (v.ai === "parked") v.ai = "traffic"; }
      if (isPlayer && v.ai === "police") g.reportCrime(2, "shot at police car");
      if (isPlayer) g.hitMarker = 1;
      if (v.hp < v.maxHp * 0.25 && Math.random() < 0.01) v.hp = 0;
    } else if (h.type === "world") {
      sparks(g, ex, ey, ez, 4);
      g.fx.smoke.spawn(ex, ey, ez, 0, 0.5, 0, 0.6, 0.2, 0.8, [0.7, 0.7, 0.7, 0.35], [0.7, 0.7, 0.7, 0], -0.3, 1);
      if (Math.random() < 0.3) g.audio.play("ricochet", loudness(g, ex, ez) * 0.5, g.panFor(ex, ez));
    }
    // Special effects for specific weapon types
    if (def.id === "teargas") {
      tearGas(g, ex, ez, def.range);
    } else if (def.id === "flare") {
      // Signal flare - just visual, no damage
      g.fx.fire.spawn(ex, ey + 2, ez, 0, 0, 0, 2, 2, 1, [1, 0.5, 0, 1], [1, 0.3, 0, 0], 0, 2);
      g.audio.play("mission", 0.3, g.panFor(ex, ez));
    } else if (def.id === "flaregun") {
      g.fx.fire.spawn(ex, ey + 2, ez, 0, 0, 0, 3, 3, 1, [1, 0.3, 0, 1], [1, 0.1, 0, 0], 0, 3);
      g.fx.smoke.spawn(ex, ey, ez, 0, 0, 0, 1, 0.5, 0.5, [1, 0.3, 0.1, 1], [1, 0.1, 0.1, 0], 0, 1);
      g.audio.play("explosion", loudness(g, ex, ez) * 0.5, g.panFor(ex, ez));
      // Set fire on impact
      g.noise(ex, ez, 40, p);
    } else if (def.id === "taser") {
      // Stun gun: non-lethal, high recoil, temporary slow
      if (h.type === "ped" && h.ped && !h.ped.dead) {
        h.ped.stun = Math.min(2, h.ped.stun + 1.5);
        h.ped.accuracy = Math.max(0.1, h.ped.accuracy - 0.3);
        if (isPlayer) g.hitMarker = 1;
      }
      if (h.type === "vehicle" && h.vehicle) {
        h.vehicle.input.throttle *= 0.3;
        h.vehicle.input.brake = 1;
        if (isPlayer) g.hitMarker = 1;
      }
    }
  }
  if (isPlayer) { g.camKick += def.recoil * 2.2; g.camShake += def.recoil * 1.5; }
}
export function sparks(g: any, x: number, y: number, z: number, n: number) {
  for (let i = 0; i < n; i++) g.fx.fire.spawn(x, y, z, rand(-4, 4), rand(0, 4), rand(-4, 4), rand(0.15, 0.4), 0.12, 0.03, [1, 0.85, 0.4, 1], [1, 0.3, 0.1, 0], 12, 1);
}
export function loudness(g: any, x: number, z: number) {
  const d = Math.hypot(x - g.camera.position.x, z - g.camera.position.z);
  return clamp(1.2 / (1 + d / 28), 0, 1) * (d > 260 ? 0 : 1);
}

// Tear Gas effect: blinds and disorients all nearby peds/vehicles
export function tearGas(g: any, x: number, z: number, radius: number = 30) {
  // Affect peds
  for (const p of g.peds as Ped[]) {
    if (p.dead) continue;
    const dd = Math.hypot(p.x - x, p.z - z);
    if (dd > radius) continue;
    const f = 1 - dd / radius;  // Full effect at center, falloff at edge
    // Blind: reduce aim accuracy
    if (p.kind !== "player" && p.accuracy !== undefined) {
      p.accuracy = Math.max(0.1, p.accuracy - f * 0.4);
    }
    // Disorient: make peds stumble/cower
    if (p.state !== "flee" && p.state !== "cower" && Math.random() < f * 0.3) {
      p.state = "cower";
      p.fear = 10;
      p.threatX = x;
      p.threatZ = z;
    }
    // Vehicle passengers also affected
    if (p.vehicle) {
      const v = p.vehicle;
      if (v.ai === "traffic" || v.ai === "parked") {
        v.panic = Math.min(8, v.panic + Math.floor(f * 4));
      }
    }
  }
  // Affect vehicles (disable AI briefly)
  for (const v of g.vehicles as Vehicle[]) {
    if (v.dead) continue;
    const dd = Math.hypot(v.x - x, v.z - z);
    if (dd > radius) continue;
    const f = 1 - dd / radius;
    if (v.ai === "traffic" || v.ai === "parked") {
      v.panic = Math.min(8, v.panic + Math.floor(f * 5));
      // Slow down vehicles in the gas
      v.input.throttle *= 0.5;
      v.input.brake = 1;
    }
    if (v.kind === "police" || v.kind === "swat") {
      // Police in gas become less effective
      v.sirenOn = false;
    }
  }
}


function spawnBlood(g: any, x: number, y: number, z: number, dirX = 0, dirY = 0.5, dirZ = 0, amount = 8) {
  const fx = g.fx?.smoke;
  if (!fx) return;
  for (let i = 0; i < amount; i++) {
    const s = rand(0.04, 0.12);
    fx.spawn(
      x + rand(-0.15, 0.15), y + rand(-0.1, 0.2), z + rand(-0.15, 0.15),
      dirX * rand(0.5, 2) + rand(-1.5, 1.5),
      dirY * rand(0.3, 1.5) + rand(0.5, 2.5),
      dirZ * rand(0.5, 2) + rand(-1.5, 1.5),
      rand(0.4, 0.9), s, s * 0.3,
      [0.7 + rand(0, 0.2), 0.05, 0.05, 0.9],
      [0.4, 0.02, 0.02, 0],
      -8, 0.6, 1, rand(-4, 4)
    );
  }
  g.audio?.play("hit", 0.6, g.panFor?.(x, z) ?? 0);
}

export function damagePed(g: any, p: Ped, amt: number, src: Ped | null, head = false) {
  if (p.dead || p.invulnerable) return;
  if (p === g.player) {
    if (g.abilityActive && p.charId === "goro") amt *= 0.25;
    g.damageFlash = Math.min(1, g.damageFlash + amt / 60);
    g.camShake += 0.3;
    if (g.player.vehicle) amt *= 0.6;
  }
  if (p.armor > 0) { const a = Math.min(p.armor, amt * 0.7); p.armor -= a; amt -= a; }
  p.hp -= amt;
  p.lastHitBy = src; p.flinch = 0.25;
  // blood spray
  const dirX = src ? (p.x - src.x) * 0.1 : 0, dirZ = src ? (p.z - src.z) * 0.1 : 0;
  spawnBlood(g, p.x, p.y + 1.2, p.z, dirX, 0.8, dirZ, head ? 14 : 6);
  if (src === g.player || (src && src.kind === "player")) {
    if (p.kind === "civ") g.reportCrime(1, "assault", p);
    else if (p.kind === "cop" || p.kind === "swat") g.reportCrime(3, "assault on officer", p);
  }
  if (p.hp <= 0) { killPed(g, p, src, head); return; }
  if (p !== g.player) {
    if (p.kind === "civ") { if (p.aggressive && src && Math.random() < 0.5) { p.state = "fight"; p.target = src; p.stateT = 0; } else { p.state = "flee"; p.fear = 8; p.stateT = 0; } p.threatX = src?.x ?? p.x; p.threatZ = src?.z ?? p.z; }
    if (src && (p.kind === "cop" || p.kind === "swat" || p.kind === "gang")) { p.target = src; p.hostile = true; }
  }
  if (p.vehicle && p.vehicle.ai === "traffic" && src) { p.vehicle.panic = 6; }
}

export function killPed(g: any, p: Ped, src: Ped | null, head = false) {
  if (p.dead) return;
  p.dead = true; p.hp = 0; p.state = "dead"; p.deadT = 0;
  if (p.vehicle) { const v = p.vehicle; if (v.driver === p) v.driver = null; v.passengers = v.passengers.filter((q) => q !== p); p.vehicle = null; p.y = v.y; p.group.visible = true; }
  // strong ragdoll impulse so body falls and tumbles instead of freezing
  const push = head ? 4 : 2.5;
  p.ragVx = rand(-push, push) + (src ? (p.x - src.x) * 0.15 : 0);
  p.ragVz = rand(-push, push) + (src ? (p.z - src.z) * 0.15 : 0);
  p.ragVy = rand(1.5, 3.5);
  p.fallen = 0;
  g.stats.kills++;
  if (src === g.player) g.player.charKills = (g.player.charKills || 0) + 1;
  if (p.kind === "civ") { if (src === g.player) { g.stats.civKills++; g.reportCrime(2, "murder", p); g.addAbility(0.06); } dropCash(g, p.x, p.z, Math.floor(rand(30, 400))); }
  if (p.kind === "cop" || p.kind === "swat") { if (src === g.player) { g.stats.copKills++; g.reportCrime(p.kind === "swat" ? 4 : 3, "cop killer", p); g.addAbility(0.1); } dropCash(g, p.x, p.z, Math.floor(rand(50, 200))); if (Math.random() < 0.5) dropPickup(g, p.x + 0.5, p.z, "weapon", 40, p.kind === "swat" ? "rifle" : "pistol"); }
  if (p.kind === "gang" || p.kind === "target") { dropCash(g, p.x, p.z, Math.floor(rand(80, 500))); if (Math.random() < 0.4) dropPickup(g, p.x + 0.5, p.z, "weapon", 30, "smg"); if (src === g.player) g.addAbility(head ? 0.12 : 0.07); }
  if (head && src === g.player) g.notify("Headshot!", "good");
  g.onPedKilled?.(p, src);
  if (p === g.player) g.onPlayerDeath();
  g.audio.play("scream", loudness(g, p.x, p.z) * 0.8, g.panFor(p.x, p.z));
  spawnBlood(g, p.x, p.y + 1.0, p.z, p.ragVx * 0.3, 1.5, p.ragVz * 0.3, head ? 22 : 12);
}

export function dropCash(g: any, x: number, z: number, amount: number) { dropPickup(g, x, z, "cash", amount); }
export function dropPickup(g: any, x: number, z: number, kind: string, amount: number, id?: string) {
  const geo = kind === "cash" ? new THREE.BoxGeometry(0.34, 0.06, 0.2) : kind === "health" ? new THREE.BoxGeometry(0.3, 0.3, 0.3) : kind === "armor" ? new THREE.BoxGeometry(0.4, 0.4, 0.15) : new THREE.BoxGeometry(0.5, 0.12, 0.2);
  const col = kind === "cash" ? 0x66ff88 : kind === "health" ? 0xff5566 : kind === "armor" ? 0x6aa0ff : kind === "package" ? 0xffd24a : 0xffaa33;
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(1.4) }));
  const y = g.world.groundAt(x, z, 2) + 0.7;
  mesh.position.set(x, y, z);
  g.scene.add(mesh);
  g.pickups.push({ x, y, z, kind, amount, id, mesh, t: Math.random() * 6, ttl: kind === "package" ? 1e9 : 300 } as Pickup);
}
export function updatePickups(g: any, dt: number) {
  const pl = g.player;
  for (let i = g.pickups.length - 1; i >= 0; i--) {
    const k = g.pickups[i] as Pickup;
    k.t += dt; k.ttl -= dt;
    k.mesh.rotation.y += dt * 2; k.mesh.position.y = k.y + Math.sin(k.t * 3) * 0.1;
    const d = Math.hypot(pl.x - k.x, pl.z - k.z);
    let take = false;
    if (!pl.dead && d < 1.7 && !pl.vehicle) take = true;
    if (pl.vehicle && d < 3.2 && k.kind === "cash") take = true;
    if (take) {
      if (k.kind === "cash") { g.addCash(k.amount); g.audio.play("cash"); }
      else if (k.kind === "health") { pl.hp = Math.min(pl.maxHp, pl.hp + k.amount); g.audio.play("pickup"); g.notify("+Health", "good"); }
      else if (k.kind === "armor") { pl.armor = Math.min(100, pl.armor + k.amount); g.audio.play("pickup"); g.notify("+Armor", "good"); }
      else if (k.kind === "weapon") { pl.giveWeapon(k.id!, k.amount); g.audio.play("pickup"); g.notify("Picked up " + WEAPON_BY_ID[k.id!].name, "good"); }
      else if (k.kind === "package") { g.onPackage?.(k); }
      g.scene.remove(k.mesh); g.pickups.splice(i, 1);
    } else if (k.ttl <= 0) { g.scene.remove(k.mesh); g.pickups.splice(i, 1); }
  }
}

// ---------- projectiles ----------
export function throwGrenade(g: any, p: Ped, dir: THREE.Vector3) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshLambertMaterial({ color: 0x3a5a2a }));
  g.scene.add(mesh);
  const pr: Projectile = { kind: "grenade", x: p.x + dir.x * 0.5, y: p.y + 1.5, z: p.z + dir.z * 0.5, vx: dir.x * 16, vy: dir.y * 16 + 5, vz: dir.z * 16, t: 0, fuse: 2.6, owner: p, mesh, trail: 0 };
  g.projectiles.push(pr);
  g.audio.play("throw");
  p.throwT = 0;
}
export function launchRocket(g: any, p: Ped, pos: THREE.Vector3, dir: THREE.Vector3) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.7, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.4, 1.0) }));
  mesh.rotation.x = Math.PI / 2; const grp = new THREE.Group(); grp.add(mesh); g.scene.add(grp);
  const q = Math.atan2(dir.x, dir.z);
  grp.rotation.y = q;
  g.projectiles.push({ kind: "rocket", x: pos.x, y: pos.y, z: pos.z, vx: dir.x * 60, vy: dir.y * 60, vz: dir.z * 60, t: 0, fuse: 8, owner: p, mesh: grp as any, trail: 0 } as Projectile);
  if (p === g.player) { g.camKick += 0.1; g.camShake += 0.4; }
}
export function updateProjectiles(g: any, dt: number) {
  for (let i = g.projectiles.length - 1; i >= 0; i--) {
    const p = g.projectiles[i] as Projectile;
    p.t += dt;
    const ox = p.x, oy = p.y, oz = p.z;
    if (p.kind === "grenade") {
      p.vy -= 20 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const gy = g.world.groundAt(p.x, p.z, p.y + 0.5, true, 0.3);
      if (p.y < gy + 0.1) { p.y = gy + 0.1; p.vy = -p.vy * 0.35; p.vx *= 0.6; p.vz *= 0.6; if (Math.abs(p.vy) < 0.8) p.vy = 0; }
      const res = { nx: 0, nz: 0, pen: 0 }; const q = { x: p.x, z: p.z };
      if (g.world.collideCircle(q, 0.12, p.y, 0.2, res)) { p.x = q.x; p.z = q.z; const vn = p.vx * res.nx + p.vz * res.nz; p.vx -= 1.6 * vn * res.nx; p.vz -= 1.6 * vn * res.nz; }
      if (p.t >= p.fuse) { explode(g, p.x, p.y, p.z, 11, 220, p.owner); g.scene.remove(p.mesh); g.projectiles.splice(i, 1); continue; }
    } else {
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.trail -= dt;
      g.fx.smoke.spawn(ox, oy, oz, rand(-0.3, 0.3), rand(-0.3, 0.3), rand(-0.3, 0.3), 1.4, 0.4, 1.6, [0.9, 0.9, 0.9, 0.5], [0.5, 0.5, 0.5, 0], 0, 1);
      g.fx.fire.spawn(ox, oy, oz, 0, 0, 0, 0.18, 0.4, 0.1, [1, 0.7, 0.3, 0.9], [1, 0.3, 0.1, 0], 0, 0);
      let boom = p.t > p.fuse;
      const d = Math.hypot(p.vx, p.vy, p.vz) * dt;
      const t = g.world.rayStatic(ox, oy, oz, p.vx / 60, p.vy / 60, p.vz / 60, d + 0.2);
      if (t < d + 0.2) boom = true;
      if (p.y < g.world.groundAt(p.x, p.z, p.y + 1, true, 1) + 0.1) boom = true;
      if (!boom) for (const v of g.vehicles as Vehicle[]) if (v !== p.owner?.vehicle && Math.hypot(v.x - p.x, v.z - p.z) < v.def.l * 0.55 && p.y < v.y + v.def.h + 1 && p.y > v.y - 0.5) { boom = true; break; }
      if (!boom) for (const q of g.peds as Ped[]) if (q !== p.owner && !q.dead && !q.vehicle && Math.hypot(q.x - p.x, q.z - p.z) < 0.8 && Math.abs(q.y + 1 - p.y) < 1.2) { boom = true; break; }
      if (boom) { explode(g, p.x, p.y, p.z, 12, 400, p.owner); g.scene.remove(p.mesh); g.projectiles.splice(i, 1); continue; }
    }
    p.mesh.position.set(p.x, p.y, p.z);
    if (p.kind === "rocket") p.mesh.rotation.y = Math.atan2(p.vx, p.vz);
  }
}

export function explode(g: any, x: number, y: number, z: number, radius: number, dmg: number, owner: Ped | null) {
  // visuals
  for (let i = 0; i < 26; i++) g.fx.fire.spawn(x + rand(-1, 1), y + rand(0, 1), z + rand(-1, 1), rand(-1, 1) * radius * 0.6, rand(0.5, 1) * radius * 0.7, rand(-1, 1) * radius * 0.6, rand(0.5, 1.1), 3.5 + radius * 0.3, 1, [1, 0.75, 0.3, 1], [1, 0.2, 0.05, 0], 2, 1.5, 6);
  for (let i = 0; i < 24; i++) g.fx.smoke.spawn(x + rand(-1.5, 1.5), y + rand(0, 2), z + rand(-1.5, 1.5), rand(-2, 2), rand(1.5, 5), rand(-2, 2), rand(1.8, 3.4), 3 + radius * 0.25, 9 + radius * 0.5, [0.18, 0.17, 0.16, 0.7], [0.3, 0.3, 0.3, 0], -0.5, 0.8);
  for (let i = 0; i < 20; i++) g.fx.fire.spawn(x, y + 0.5, z, rand(-1, 1) * 14, rand(2, 1) * 9, rand(-1, 1) * 14, rand(0.4, 0.9), 0.35, 0.05, [1, 0.8, 0.3, 1], [1, 0.3, 0.05, 0], 14, 0.4, 5);
  g.fx.fire.spawn(x, y + 1, z, 0, 0, 0, 0.22, radius * 1.4, radius * 3.6, [1, 0.85, 0.55, 0.95], [1, 0.45, 0.15, 0], 0, 0, 0, 0);
  g.fx.smoke.spawn(x, y + 0.3, z, 0, 0, 0, 0.7, radius * 0.6, radius * 3.2, [0.85, 0.8, 0.75, 0.55], [0.7, 0.7, 0.7, 0], 0, 0, 7, 0);
  g.flashLight(x, y + 2, z, 6);
  g.audio.play("explosion", loudness(g, x, z) * 1.2, g.panFor(x, z));
  const dCam = Math.hypot(x - g.camera.position.x, z - g.camera.position.z);
  g.camShake += clamp(1.4 - dCam / 60, 0, 1.4);
  g.noise(x, z, 160, owner);
  if (owner === g.player) g.reportCrime(3, "explosion");
  // scorch
  g.fx.skid.add(x, g.world.groundAt(x, z, y), z, rand(0, 3), 4);
  // damage
  for (const p of g.peds as Ped[]) {
    if (p.dead && p.fallen > 0.9) continue;
    const dd = Math.hypot(p.x - x, p.z - z, (p.y + 1 - y) * 0.6);
    if (dd > radius) continue;
    const f = 1 - dd / radius;
    const nx = (p.x - x) / (dd || 1), nz = (p.z - z) / (dd || 1);
    p.ragVx = nx * f * 18; p.ragVz = nz * f * 18; p.ragVy = 6 + f * 8; p.stun = 2.5;
    if (!p.dead) damagePed(g, p, dmg * f * (p === g.player && owner === g.player ? 0.35 : 1), owner);
    else { p.ragVy = 4; }
    p.y = Math.max(p.y, g.world.groundAt(p.x, p.z, p.y + 1) + 0.05);
  }
  for (const v of g.vehicles as Vehicle[]) {
    const dd = Math.hypot(v.x - x, v.z - z);
    if (dd > radius + v.def.l * 0.5) continue;
    const f = clamp(1 - dd / (radius + v.def.l * 0.5), 0, 1);
    v.damage(dmg * f * 2.0, owner);
    const nx = (v.x - x) / (dd || 1), nz = (v.z - z) / (dd || 1);
    const m = 1500 / (v.def.mass + 500);
    v.vx += nx * f * 14 * m; v.vz += nz * f * 14 * m; v.spin += (Math.random() - 0.5) * f * 4;
    if (v.def.kind !== "heli" && v.grounded && f > 0.4) { v.vy = 5 * f * m; v.grounded = false; v.airT = 0; }
    if (v.driver && f > 0.5 && v.driver !== g.player) damagePed(g, v.driver, dmg * f, owner);
    if (v.driver === g.player) damagePed(g, g.player, dmg * f * 0.3, owner);
    if (v.ai === "traffic" || v.ai === "parked") { v.panic = 8; if (v.ai === "parked") v.ai = "traffic"; }
  }
}

// ---------- melee ----------
export function startMelee(g: any, p: Ped) {
  if (p.meleeT >= 0) return;
  p.meleeT = 0; p.meleeHit = false;
  g.audio.play(p.def.id === "katana" ? "slash" : "punch", 0.5, g.panFor(p.x, p.z));
}
export function updateMelee(g: any, p: Ped, dt: number) {
  if (p.meleeT < 0) return;
  const def = p.def;
  p.meleeT += dt * def.rate * 0.9;
  if (!p.meleeHit && p.meleeT > 0.4) {
    p.meleeHit = true;
    let best: Ped | null = null, bd = def.range + 0.5;
    for (const q of g.peds as Ped[]) {
      if (q === p || q.vehicle || (q.dead && q.fallen > 0.9)) continue;
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
      if (d > bd) continue;
      const ang = Math.abs(wrapPi(Math.atan2(dx, dz) - p.yaw));
      if (ang > 1.0) continue;
      bd = d; best = q;
    }
    if (best) {
      let dmg = def.dmg * (p === g.player && g.abilityActive && p.charId === "goro" ? 3 : 1);
      if (p === g.player && p.charId === "goro") dmg *= 1.3;
      damagePed(g, best, dmg, p);
      const dx = best.x - p.x, dz = best.z - p.z, d = Math.hypot(dx, dz) || 1;
      best.ragVx = (dx / d) * 5; best.ragVz = (dz / d) * 5; if (!best.dead && dmg > 30) { best.stun = 1.2; best.ragVy = 2.5; }
      g.audio.play(def.id === "katana" ? "hit" : "punch", loudness(g, best.x, best.z), g.panFor(best.x, best.z));
      g.fx.fire.spawn(best.x, best.y + 1.2, best.z, 0, 0, 0, 0.12, 0.5, 0.2, [1, 1, 1, 0.8], [1, 1, 1, 0], 0, 0);
      if (p === g.player) { g.hitMarker = 1; g.camShake += 0.15; }
    }
    // hit vehicle windows for fun
  }
  if (p.meleeT >= 1) p.meleeT = -1;
}
