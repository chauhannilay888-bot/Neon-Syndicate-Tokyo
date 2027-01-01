import * as THREE from "three";
import { CHARACTERS, WEAPON_BY_ID, lineX, lineZ, P, R } from "./config";
import { Ped, Vehicle } from "./entities";
import { dropPickup } from "./combat";
import { makeGangOutfit, makeCivOutfit, spawnPed, spawnVehicle, removePed, removeVehicle, chaseDrive } from "./ai";
import { shootAt } from "./ai";
import { clamp, mulberry32, rand, fmtMoney, wrapPi } from "./util";
import { Mesher, hexRGB } from "./mesher";

type G = any;
export interface Step { text: string; sub?: string; start?: (m: Run) => void; update: (m: Run, dt: number) => "done" | "fail" | string | void; noSwitch?: boolean }
export interface Run { def: MissionDef; g: G; idx: number; steps: Step[]; t: number; peds: Ped[]; vehs: Vehicle[]; data: any; timer: number | null; markers: { x: number; z: number; color: number; r?: number }[]; failText: string; stepT: number }
export interface MissionDef { id: string; name: string; char: string; desc: string; reward: number; requires: string[]; start: () => { x: number; z: number }; build: (g: G, m: Run) => Step[]; intro: string; story?: boolean; mood?: string; unlock?: string[] }

const CC: Record<string, number> = { ren: 0xff8a1f, goro: 0x2d8cff, mika: 0xc84bff };
const TAKAHASHI = "#e8c64a";

export class MissionSystem {
  g: G; defs: MissionDef[] = []; done = new Set<string>(); run: Run | null = null; act: Activities; suppressCrime = false;
  failT = 0; passT = 0; startPending: MissionDef | null = null;
  constructor(g: G) { this.g = g; this.buildDefs(); this.act = new Activities(g); }
  reset() { this.done.clear(); this.endRun(false); this.act.reset(); }
  total() { return this.defs.length; }
  completedCount() { return this.done.size; }
  serialize() { return { done: [...this.done], act: this.act.serialize() }; }
  load(d: any) { this.done = new Set(d?.done || []); this.act.load(d?.act); }
  blockSwitch() { return !!this.run && !!this.run.steps[this.run.idx]?.noSwitch; }
  name() { return this.run ? this.run.def.name : this.act.title(); }
  objective() { if (this.run) return this.run.steps[this.run.idx]?.text ?? ""; return this.act.objective(); }
  objectiveSub() { if (this.run) return this.run.steps[this.run.idx]?.sub ?? ""; return this.act.objectiveSub(); }
  timer() { return this.run ? this.run.timer : this.act.timer(); }

  available(d: MissionDef) { return !this.done.has(d.id) && d.requires.every((r) => this.done.has(r)); }
  markers() {
    const out: { x: number; z: number; color: number; r?: number }[] = [];
    if (this.run) { out.push(...this.run.markers); }
    else {
      for (const d of this.defs) if (this.available(d)) { const s = d.start(); out.push({ x: s.x, z: s.z, color: CC[d.char], r: 1.4 }); }
      out.push(...this.act.markers());
    }
    return out;
  }
  /** story jobs win when a side job starts at almost the same spot */
  ordered() { return [...this.defs].sort((a, b) => Number(!!b.story) - Number(!!a.story)); }
  prompt() {
    if (this.run) return this.run.def.id === "x" ? "" : this.runPrompt();
    const p = this.g.player;
    for (const d of this.ordered()) if (this.available(d)) { const s = d.start(); if (Math.hypot(s.x - p.x, s.z - p.z) < 3.4) return `[E] Start job: ${d.name}` + (p.charId !== d.char ? ` (as ${CHARACTERS.find((c) => c.id === d.char)!.short})` : ""); }
    return this.act.prompt();
  }
  runPrompt() { return this.run!.data.prompt || ""; }
  tryInteract(): boolean {
    const p = this.g.player;
    if (this.run) { return !!this.run.data.interact?.(); }
    for (const d of this.ordered()) if (this.available(d)) { const s = d.start(); if (Math.hypot(s.x - p.x, s.z - p.z) < 3.4) { this.begin(d); return true; } }
    return this.act.interact();
  }
  begin(d: MissionDef) {
    const g = this.g;
    g.audio.play("mission");
    g.audio.setVolumes(g.settings.master, g.settings.music, g.settings.sfx);
    g.fadeTo(1, () => {
      if (g.player.charId !== d.char) g.switchChar(d.char, true);
      g.setWanted(0);
      this.suppressCrime = false;
      const run: Run = { def: d, g, idx: 0, steps: [], t: 0, peds: [], vehs: [], data: {}, timer: null, markers: [], failText: "", stepT: 0 };
      this.run = run; run.steps = d.build(g, run);
      if (d.story) g.story.showCard(`${g.story.act() >= 1 ? "ACT " + ["", "I", "II", "III", "IV", "V"][g.story.act()] : "STORY"} · ${CHARACTERS.find((c) => c.id === d.char)!.name}`, d.name, d.intro, 5);
      else g.showBanner(d.name, d.intro, "mission", 4.5);
      this.enterStep();
      g.fadeTo(0);
    });
  }
  enterStep() { const r = this.run!; r.stepT = 0; r.data.prompt = ""; r.data.interact = null; r.markers = []; r.steps[r.idx]?.start?.(r); }
  update(rdt: number, dt: number) {
    this.act.update(rdt, dt);
    const r = this.run;
    if (this.failT > 0) { this.failT -= rdt; if (this.failT <= 0) this.endRun(false); return; }
    if (this.passT > 0) { this.passT -= rdt; if (this.passT <= 0) this.endRun(true); return; }
    if (!r) return;
    r.t += dt; r.stepT += dt;
    if (r.timer !== null) { r.timer -= dt; if (r.timer <= 0) { r.timer = null; r.data.onTimer?.(); } }
    const st = r.steps[r.idx];
    if (!st) return;
    const res = st.update(r, dt);
    if (res === "done") { r.idx++; if (r.idx >= r.steps.length) this.pass(); else this.enterStep(); }
    else if (res === "fail") this.fail("Mission failed");
    else if (res) this.fail(res);
    else {
      // Default: continue the step, don't advance or fail
    }
    if (r.data.checkFail && !this.failT && !this.passT) { const f = r.data.checkFail(); if (f) this.fail(f); }
  }
  pass() {
    const r = this.run!, g = this.g;
    this.passT = 3.2; this.suppressCrime = false;
    g.addCash(r.def.reward); g.audio.play("mission"); this.done.add(r.def.id); g.stats.missions++;
    g.showBanner("MISSION PASSED", `${r.def.name}  ·  ${fmtMoney(r.def.reward)}`, "pass", 4);
    g.ability = Math.min(1, g.ability + 0.4);
    r.markers = [];
    g.story.clearOptional();
    if (r.def.story) { g.story.unlock(r.def.unlock || []); g.save(); g.notify("Progress saved", "info"); }
    if (this.done.size === this.defs.length) { g.say("Madame Kuroi", "The Syndicate owes you everything. Tokyo is yours, now.", TAKAHASHI, 6); }
  }
  fail(txt: string) {
    if (this.failT > 0 || this.passT > 0) return;
    this.failT = 3; this.g.audio.play("fail"); this.g.showBanner("MISSION FAILED", txt, "fail", 3.2);
  }
  endRun(_passed: boolean) {
    const r = this.run, g = this.g;
    if (!r) return;
    for (const p of r.peds) { p.mission = false; p.objective = false; }
    for (const v of r.vehs) { v.tag = ""; if (v.ai === "mission") v.ai = "traffic"; if (!v.isPlayer && v.ai === "traffic" && !v.driver) v.ai = "none"; }
    this.run = null; this.suppressCrime = false; g.setWanted(0);
    if (r.def.story) g.story.missionEnd();
    r.data.cleanup?.();
  }
  onPlayerDeath() { if (this.run) this.fail("Wasted"); }
  onRespawn() { }
  onPedKilled(p: Ped, src: Ped | null) { this.run?.data.onKill?.(p, src); }
  onVehicleDestroyed(v: Vehicle) { this.run?.data.onVehDestroyed?.(v); }
  onEnterVehicle(v: Vehicle) { this.run?.data.onEnter?.(v); }
  onExitVehicle(v: Vehicle) { this.run?.data.onExit?.(v); }
  /** mission-controlled AI vehicles */
  driveVehicle(v: Vehicle, dt: number) {
    const g = this.g;
    if (v.tag === "chaser" || v.tag === "escort") {
      chaseDrive(g, v, dt); v.sirenOn = false;
      const pl = g.player.vehicle ? g.player.vehicle.driver : g.player;
      if (v.driver && pl) { const d = Math.hypot(pl.x - v.x, pl.z - v.z); if (d < 45 && d > 3) shootAt(g, v.driver, pl, dt, true); }
    } else if (v.tag === "shadow") { g.story.driveShadow(v, dt); }
    else if (v.tag === "runner") {
      const path: { x: number; z: number }[] = v.path as any;
      while (path.length > 1 && Math.hypot(path[0].x - v.x, path[0].z - v.z) < 14) path.shift();
      const wp = path[0]; if (!wp) { v.input.brake = 1; v.input.throttle = 0; return; }
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw); const lx = (wp.x - v.x) * c - (wp.z - v.z) * s, lz = (wp.x - v.x) * s + (wp.z - v.z) * c;
      v.input.steer = clamp(Math.atan2(lx, lz) * 2.2, -1, 1);
      const target = v.cruise * (1 - 0.5 * Math.min(1, Math.abs(v.input.steer)));
      v.input.throttle = v.speed < target ? 1 : 0; v.input.brake = v.speed > target + 3 ? 0.4 : 0;
      if (v.speed < 1 && v.stuckT++ > 90) { v.reverseT = 1; v.stuckT = 0; }
    }
  }

  // ------------------------------------------------------------------ helpers for building steps
  talk(lines: [string, string][], color = TAKAHASHI): Step {
    let i = 0, t = 0;
    return { text: "Listen", start: () => { i = 0; t = 0; const [w, tx] = lines[0]; this.g.say(w, tx, color, 4); }, update: (m, dt) => { t += dt; if (t > 4.2) { t = 0; i++; if (i >= lines.length) return "done"; const [w, tx] = lines[i]; this.g.say(w, tx, color, 4); } } };
  }
  goto(x: number, z: number, r: number, text: string, sub?: string, opts: { veh?: boolean; color?: number } = {}): Step {
    return { text, sub, start: (m) => { m.markers = [{ x, z, color: opts.color ?? 0xffee33, r: Math.max(1, r / 2.5) }]; this.g.waypoint = { x, z }; }, update: (m) => { m.markers = [{ x, z, color: opts.color ?? 0xffee33, r: Math.max(1, r / 2.5) }]; const p = this.g.player; if (Math.hypot(p.x - x, p.z - z) < r && (!opts.veh || p.vehicle)) { this.g.waypoint = null; return "done"; } } };
  }
  killAll(get: (m: Run) => Ped[], text: string, noSwitch = false): Step {
    return { text, noSwitch, start: (m) => { for (const p of get(m)) { p.objective = true; p.mission = true; } }, update: (m) => { const l = get(m); if (l.every((p) => p.dead)) return "done"; m.data.remain = l.filter((p) => !p.dead).length; (m as any).sub = ""; } };
  }
  wait(sec: number, text: string): Step { return { text, update: (m) => (m.stepT > sec ? "done" : undefined) }; }

  gang(m: Run, x: number, z: number, weapon: string | null, melee = false): Ped {
    const p = spawnPed(this.g, x, z, makeGangOutfit(), "gang");
    p.mission = true; p.hostile = false; p.accuracy = 0.45; p.hp = p.maxHp = 120; p.tag = melee ? "melee" : "";
    if (weapon) { p.giveWeapon(weapon, 300); p.cur = 0; p.syncGun(); }
    else { p.giveWeapon("fist"); p.cur = 0; }
    m.peds.push(p); return p;
  }
  place(i: number, j: number, side: "N" | "S" | "E" | "W", t: number) { const [x, z] = this.g.world.sw(i, j, side, t); return { x, z }; }
  roadPt(i: number, k: number, dx: number, dz: number) { return { x: lineX(i) + dx, z: lineZ(k) + dz }; }

  buildDefs() {
    const g = this.g, W = g.world, me = this;
    const kuroi = "Madame Kuroi";
    // ----------------------------------------------------------- 1. Neon Welcome (Ren)
    this.defs.push({
      id: "m1", name: "Neon Welcome", char: "ren", reward: 6000, requires: [], intro: "Reclaim the stolen Kaze GT.",
      desc: "Madame Kuroi needs a stolen sports car recovered from the Crimson Koi.", story: true, unlock: ["kuroi", "ev_call"],
      start: () => me.place(4, 12, "N", 0.55),
      build: (g, m) => {
        const car = me.roadPt(12, 8, 50, 5); const garage = me.roadPt(10, 3, 28, 5);
        return [
          g.story.meetKuroi(me.place(4, 12, "N", 0.55)),
          { text: "Get to the stolen Kaze GT in Ginza", sub: "Use a car, a bike, or your feet.", start: (r) => {
            const v = spawnVehicle(g, "sport", car.x, car.z, 0, "#d6a41e"); v.tag = "target"; v.ai = "none"; r.vehs.push(v); r.data.car = v; v.locked = false; g.waypoint = { x: car.x, z: car.z };
            for (let k = 0; k < 2; k++) me.gang(r, car.x + rand(-8, 8), car.z + rand(-8, 8), "pistol");
          }, update: (r) => { r.markers = [{ x: r.data.car.x, z: r.data.car.z, color: 0xffee33 }]; if (Math.hypot(g.player.x - r.data.car.x, g.player.z - r.data.car.z) < 30) { for (const p of r.peds) p.hostile = true; } if (g.player.vehicle === r.data.car) return "done"; if (r.data.car.dead) return "The car was destroyed"; } },
          { text: "Lose the Crimson Koi or deliver the car to the garage", sub: "Don't let the car get wrecked.", start: (r) => {
            g.waypoint = { x: garage.x, z: garage.z };
            for (let k = 0; k < 2; k++) { const a = rand(0, 6.28); const c = spawnVehicle(g, "sedan", car.x + Math.cos(a) * 30, car.z + Math.sin(a) * 30, 0, "#a01020"); c.ai = "mission"; c.tag = "chaser"; r.vehs.push(c); const d = me.gang(r, c.x, c.z, "smg"); d.vehicle = c; c.driver = d; d.group.visible = false; c.model.lean.add(d.group); d.group.position.copy(c.model.seat); d.state = "driving"; d.hostile = true; }
            me.suppressCrime = false;
            r.data.checkFail = () => (r.data.car.dead || r.data.car.hp <= 0 ? "The car was destroyed" : null);
          }, update: (r) => { r.markers = [{ x: garage.x, z: garage.z, color: 0xffee33, r: 1.6 }]; const car = r.data.car; if (g.player.vehicle === car && Math.hypot(car.x - garage.x, car.z - garage.z) < 9) return "done"; if (g.player.vehicle !== car && r.stepT > 3 && Math.hypot(g.player.x - car.x, g.player.z - car.z) > 40) return "You abandoned the car"; } },
          g.story.kuroiCall(garage),
        ];
      },
    });
    // ----------------------------------------------------------- 2. Debt Collection (Goro)
    this.defs.push({
      id: "m2", name: "Debt Collection", char: "goro", reward: 8000, requires: [], intro: "Collect what's owed in Kabukicho.",
      desc: "Persuade the debtors at the Golden Dragon Pachinko Parlor.",
      start: () => me.place(13, 3, "S", 0.65),
      build: (g, m) => {
        const door = me.place(3, 5, "W", 0.4);
        return [
          me.talk([[kuroi, "Goro, the Golden Dragon owes us three months. The owner has hired muscle."], [kuroi, "Remind them politely. Fists preferred, but I won't judge."]]),
          me.goto(door.x, door.z, 6, "Go to the Golden Dragon Pachinko Parlor in Shinjuku", "Press F to take your SUV from the lot."),
          { text: "Beat up the debtors' bouncers", noSwitch: true, start: (r) => { for (let k = 0; k < 4; k++) { const p = me.gang(r, door.x + rand(-6, 6), door.z + rand(2, 10), null, true); p.objective = true; p.hostile = true; p.hp = p.maxHp = 90; p.state = "gang"; } r.data.checkFail = null; }, update: (r) => { const left = r.peds.filter((p) => !p.dead).length; r.data.left = left; if (!left) return "done"; } },
          { text: "Reinforcements incoming! Defeat the gunmen", noSwitch: true, start: (r) => { for (let k = 0; k < 3; k++) { const p = me.gang(r, door.x + rand(-12, 12), door.z + rand(10, 20), "smg"); p.objective = true; p.hostile = true; } me.suppressCrime = true; }, update: (r) => { if (r.peds.every((p) => p.dead)) { dropPickup(g, door.x, door.z + 2, "cash", 15000); return "done"; } } },
          { text: "Grab the cash and leave", start: (r) => { r.markers = []; }, update: (r) => { if (!g.pickups.some((k: any) => k.kind === "cash" && k.amount === 15000)) return "done"; } },
          me.goto(lineX(13) + 30, lineZ(3) + 5, 10, "Return to the dojo in Asakusa", undefined, { color: 0x2d8cff }),
          me.talk([[kuroi, "Clean work. Mr. Mizuno, you're terrifying. I like that."]]),
        ];
      },
    });
    // ----------------------------------------------------------- 3. Perch (Mika)
    this.defs.push({
      id: "m3", name: "Perch", char: "mika", reward: 9000, requires: ["m1"], intro: "Thin out the Koi lieutenants from above.",
      desc: "Snipe six Crimson Koi lieutenants from a rooftop nest.",
      start: () => me.place(10, 2, "E", 0.25),
      build: (g, m) => {
        const cell = { x0: lineX(4) + R / 2, z0: lineZ(10) + R / 2 };
        const nx = cell.x0 + 45, nz = cell.z0 + 51;
        const NY = 75;
        return [
          me.talk([[kuroi, "Mika, six Koi lieutenants are meeting near Shibuya station. They'll leave in minutes."], ["Mika", "I've got the nest. Dropping in. Don't distract me."]]),
          { text: "Get into position", start: (r) => {
            // build a sniper nest tower
            const mm = new Mesher(); const gray = hexRGB("#8a8e95");
            mm.box(nx - 3.5, nx + 3.5, 0.15, NY, nz - 3.5, nz + 3.5, gray, { scale: 3 }); mm.box(nx - 5, nx + 5, NY, NY + 0.4, nz - 5, nz + 5, hexRGB("#555a60"), { scale: 3 });
            for (const [ax, az, bx, bz] of [[-5, -5, 5, -4.6], [-5, 4.6, 5, 5], [-5, -5, -4.6, 5], [4.6, -5, 5, 5]]) mm.box(nx + ax, nx + bx, NY + 0.4, NY + 1.3, nz + az, nz + bz, hexRGB("#c0c4ca"), { scale: 2 });
            const mesh = new THREE.Mesh(mm.build(), new THREE.MeshLambertMaterial({ vertexColors: true })); mesh.castShadow = true; g.scene.add(mesh); r.data.nestMesh = mesh;
            const c1 = W.addCollider(nx - 3.5, nx + 3.5, nz - 3.5, nz + 3.5, 0, NY + 0.4, true, "nest"); const c2 = W.addCollider(nx - 5, nx + 5, nz - 5, nz - 4.6, NY + 0.4, NY + 1.3, false); const c3 = W.addCollider(nx - 5, nx + 5, nz + 4.6, nz + 5, NY + 0.4, NY + 1.3, false); const c4 = W.addCollider(nx - 5, nx - 4.6, nz - 5, nz + 5, NY + 0.4, NY + 1.3, false); const c5 = W.addCollider(nx + 4.6, nx + 5, nz - 5, nz + 5, NY + 0.4, NY + 1.3, false);
            r.data.cols = [c1, c2, c3, c4, c5];
            r.data.cleanup = () => { g.scene.remove(mesh); for (const c of r.data.cols) { c.top = -999; c.base = -999; c.minX = c.maxX = 1e9; } };
            const p = g.player; p.x = nx; p.z = nz; p.y = NY + 0.4; p.vy = 0; p.giveWeapon("sniper", 60); p.selectWeapon("sniper"); p.giveWeapon("pistol", 100);
            g.camSnapNext = true; g.camYaw = Math.PI * 0.8; g.camPitch = 0.1;
            me.suppressCrime = true;
          }, update: (r) => (r.stepT > 2.5 ? "done" : undefined) },
          { text: "Eliminate the six Koi lieutenants", sub: "Hold RMB to aim. Mouse wheel / Q selects weapons.", noSwitch: true, start: (r) => {
            const base = W.sw(5, 10, "W", 0.1);
            for (let k = 0; k < 6; k++) { const z = base[1] + k * 12 + rand(-2, 2); const p = me.gang(r, base[0] + rand(-1, 1), z, "pistol"); p.name = "Lieutenant"; p.objective = true; p.state = "walkgang"; p.hostile = false; p.tag = "lt"; p.walkSpeed = 1.0; }
            r.timer = 150; r.data.onTimer = () => me.fail("They got away");
          }, update: (r, dt) => {
            for (const p of r.peds) if (!p.dead && p.tag === "lt") {
              // wander slowly along the sidewalk until shot at
              if (p.stateT === undefined) (p as any).stateT = 0;
              p.group.visible = true;
              const pl = g.player;
              if (Math.hypot(pl.x - p.x, pl.z - p.z) < 120 && g.hitMarker > 0) p.hostile = true;
            }
            const alive = r.peds.filter((p) => !p.dead).length;
            r.data.remain = alive;
            if (!alive) { r.timer = null; return "done"; }
            for (const p of r.peds) if (!p.dead && (p.lastHitBy || Math.hypot(g.player.x - p.x, g.player.z - p.z) < 5)) { p.state = "gang"; p.hostile = true; }
            void dt;
          } },
          { text: "Climb down — mission complete", update: (r) => { const p = g.player; p.x = lineX(10) + 24; p.z = lineZ(2) + 18; p.y = W.groundAt(p.x, p.z, 5); g.camSnapNext = true; return "done"; } },
          me.talk([[kuroi, "Six down. You never miss, Mika."], ["Mika", "Of course I don't."]]),
        ];
      },
    });
    // ----------------------------------------------------------- 4. Konbini Special (Ren)
    this.defs.push({
      id: "m4", name: "Konbini Special", char: "ren", reward: 7000, requires: ["m2"], intro: "A quick night-time till grab.",
      desc: "Rob the Mini-Lantern 24 in Ginza and lose the cops.",
      start: () => me.place(11, 9, "N", 0.2),
      build: (g, m) => {
        const store = W.places.find((p: any) => p.id === "kon6")!;
        return [
          me.talk([[kuroi, "Mini-Lantern 24 in Ginza launders for the Koi. Clean out the till. Quickly."]]),
          me.goto(store.x, store.z, 4, "Go to the Mini-Lantern 24 in Ginza"),
          { text: "Hold [E] at the register to empty the till", start: (r) => { r.data.hold = 0; r.data.prompt = "Hold [E] to empty the till"; me.suppressCrime = false; }, update: (r, dt) => {
            const p = g.player; r.markers = [{ x: store.x, z: store.z, color: 0xffee33 }];
            if (Math.hypot(p.x - store.x, p.z - store.z) > 5) { r.data.hold = Math.max(0, r.data.hold - dt); return; }
            if (g.down("KeyE")) { r.data.hold += dt; r.data.sub = Math.round(r.data.hold / 4 * 100) + "%"; if (r.data.hold > 4) { g.addCash(12000); g.audio.play("cash"); g.reportCrime(3, "robbery", null, true); g.notify("¥12,000 stolen", "good"); return "done"; } } else r.data.hold = Math.max(0, r.data.hold - dt * 2);
          } },
          { text: "Lose the cops", sub: "Break line of sight and hide.", start: (r) => { if (g.wanted < 2) g.setWanted(2); me.suppressCrime = false; }, update: (r) => { if (g.wanted === 0) return "done"; } },
          me.talk([[kuroi, "Not a single witness. Efficient as ever."]]),
        ];
      },
    });
    // ----------------------------------------------------------- 5. Bridge Run (Ren)
    this.defs.push({
      id: "m5", name: "Bridge Run", char: "ren", reward: 11000, requires: ["m1"], intro: "Stop the armored van before Odaiba.",
      desc: "Chase the Koi armored van across the Rainbow Bridge.",
      start: () => me.place(10, 15, "N", 0.42),
      build: (g, m) => {
        const spawn = { x: 5, z: lineZ(14) + 10 };
        return [
          me.talk([[kuroi, "The Koi are moving their weapons to Odaiba via the Rainbow Bridge. A black van."], [kuroi, "Stop it. Shoot the driver, blow it up, ram it — I don't care."]]),
          me.goto(lineX(10) + 5, lineZ(13) + 30, 14, "Get on the road to the bridge", "Take a fast car.", { veh: true }),
          { text: "Stop the armored van before it reaches Odaiba!", sub: "It's on the bridge ahead.", noSwitch: true, start: (r) => {
            const v = spawnVehicle(g, "van", spawn.x, spawn.z, 0, "#111114"); v.ai = "mission"; v.tag = "runner"; v.cruise = 27; v.hp = v.maxHp = 2200; r.vehs.push(v); r.data.van = v;
            v.path = [{ x: 5, z: lineZ(16) }, { x: 5, z: lineZ(17) }, { x: 5, z: lineZ(18) }, { x: lineX(10) + 40, z: lineZ(18) + 5 }, { x: lineX(12) + 40, z: lineZ(18) + 5 }] as any;
            const d = me.gang(r, v.x, v.z, "smg"); d.vehicle = v; v.driver = d; d.state = "driving"; d.group.visible = false; v.model.lean.add(d.group); d.group.position.copy(v.model.seat); d.hostile = true; v.tag = "runner"; v.stateT = 0;
            for (let k = 0; k < 2; k++) { const e = spawnVehicle(g, "suv", spawn.x - 8, spawn.z - 20 - k * 12, 0, "#a01020"); e.ai = "mission"; e.tag = "escort"; r.vehs.push(e); const dd = me.gang(r, e.x, e.z, "smg"); dd.vehicle = e; e.driver = dd; dd.state = "driving"; dd.group.visible = false; e.model.lean.add(dd.group); dd.group.position.copy(e.model.seat); dd.hostile = true; }
            v.tag = "runner"; g.waypoint = null;
            r.data.onVehDestroyed = (veh: Vehicle) => { if (veh === v) r.data.vanDead = true; };
          }, update: (r) => { const v = r.data.van; r.markers = [{ x: v.x, z: v.z, color: 0xff3030, r: 1.2 }]; if (v.dead || v.wreck || r.data.vanDead) { return "done"; } if (v.z > lineZ(18) - 5 && v.x < 40) return "The van reached Odaiba"; if (v.driver && v.driver.dead) return "done"; const pv = g.player.vehicle; if (!pv && r.stepT > 6) { const d = Math.hypot(g.player.x - v.x, g.player.z - v.z); if (d > 200) return "You lost the van"; } } },
          me.talk([[kuroi, "The shipment is scrap. Wonderful. Take the money and get off that bridge."]]),
        ];
      },
    });
    // ----------------------------------------------------------- 6. Neon Syndicate (finale)
    this.defs.push({
      id: "m6", name: "The Vault", char: "mika", reward: 40000, requires: ["m3", "m4", "m5"], intro: "The final job. Three people. One vault.",
      desc: "Mika hacks, Goro breaks, Ren drives. Then burn the boss's chopper.",
      start: () => me.place(11, 2, "N", 0.5),
      build: (g, m) => {
        const term = me.place(11, 1, "S", 0.5);
        const vault = me.place(12, 2, "W", 0.5);
        const garage = me.place(10, 3, "N", 0.5);
        const heliP = { x: lineX(10) + 40, z: lineZ(19) + 5 };
        return [
          me.talk([[kuroi, "The Koi's data vault under Akihabara holds the ledger that ends us — or them."], [kuroi, "Mika opens the door. Goro clears the floor. Ren, get the van and be ready."], ["Mika", "I've been waiting for this one."]]),
          { text: "Mika: hack the vault terminal", sub: "Hold [E] near the terminal while guards attack", noSwitch: true, start: (r) => {
            const p = g.player; p.x = term.x; p.z = term.z; p.y = W.groundAt(term.x, term.z, 5); g.camSnapNext = true;
            const goro = g.chars.find((c: Ped) => c.charId === "goro"), ren = g.chars.find((c: Ped) => c.charId === "ren");
            goro.x = vault.x; goro.z = vault.z; goro.y = W.groundAt(vault.x, vault.z, 5); ren.x = garage.x; ren.z = garage.z + 4; ren.y = W.groundAt(ren.x, ren.z, 5);
            const v = spawnVehicle(g, "van", garage.x + 6, garage.z + 6, 0, "#202428"); v.personal = true; v.ownerChar = "ren"; v.ai = "none"; r.data.van = v;
            r.data.hold = 0; r.data.prompt = "Hold [E] to hack"; r.data.wave = 0; me.suppressCrime = true;
            p.giveWeapon("smg", 300); p.giveWeapon("rifle", 300);
          }, update: (r, dt) => {
            const p = g.player; r.markers = [{ x: term.x, z: term.z, color: 0xc84bff }];
            if (Math.hypot(p.x - term.x, p.z - term.z) < 4 && g.down("KeyE")) { r.data.hold += dt; r.data.sub = Math.round(r.data.hold / 9 * 100) + "% hacked"; }
            r.data.wave -= dt;
            if (r.data.wave <= 0 && r.peds.filter((q) => !q.dead).length < 4 && r.data.hold < 9) { r.data.wave = 7; for (let k = 0; k < 2; k++) { const q = me.gang(r, term.x + rand(-25, 25), term.z + rand(15, 30), "smg"); q.hostile = true; q.state = "gang"; } }
            if (r.data.hold >= 9) return "done";
          } },
          { text: "Switch to Goro (hold TAB) and break into the vault", start: (r) => { r.markers = [{ x: vault.x, z: vault.z, color: 0x2d8cff }]; }, update: (r) => { for (const q of r.peds) if (!q.dead) { q.hp = 0; } if (g.player.charId === "goro") return "done"; } },
          { text: "Goro: clear the vault guards", noSwitch: true, start: (r) => { me.suppressCrime = true; const p = g.player; p.giveWeapon("shotgun", 60); p.hp = p.maxHp; for (let k = 0; k < 6; k++) { const q = me.gang(r, vault.x + rand(-14, 14), vault.z + rand(-14, 14), k % 2 ? "smg" : "pistol"); q.objective = true; q.hostile = true; q.state = "gang"; } }, update: (r) => { if (r.peds.every((q) => q.dead)) { dropPickup(g, vault.x, vault.z + 2, "cash", 30000); return "done"; } } },
          { text: "Grab the ledger money", update: () => (!g.pickups.some((k: any) => k.kind === "cash" && k.amount === 30000) ? "done" : undefined), start: (r) => { r.markers = []; } },
          { text: "Switch to Ren (hold TAB) — the getaway van is ready", start: (r) => { me.suppressCrime = false; g.setWanted(3); r.markers = [{ x: garage.x, z: garage.z, color: 0xff8a1f }]; }, update: (r) => { if (g.player.charId === "ren") return "done"; } },
          { text: "Ren: drive to Odaiba, the boss escapes by chopper!", sub: "Lose or ignore the cops. Get to the heliport.", noSwitch: true, start: (r) => { g.waypoint = { x: heliP.x, z: heliP.z }; }, update: (r) => { r.markers = [{ x: heliP.x, z: heliP.z, color: 0xffee33, r: 1.8 }]; if (Math.hypot(g.player.x - heliP.x, g.player.z - heliP.z) < 14) return "done"; } },
          { text: "Destroy the boss's helicopter!", sub: "A Thunder Launcher is in your hands.", noSwitch: true, start: (r) => {
            const p = g.player; p.giveWeapon("rpg", 12); p.selectWeapon("rpg"); g.setWanted(2);
            const h = spawnVehicle(g, "heli", heliP.x, heliP.z - 10, 0, "#101010"); h.y = W.groundAt(h.x, h.z, 5) + 2; h.tag = "target"; h.ai = "mission"; h.hp = h.maxHp = 1500; h.engineOn = true; r.vehs.push(h); r.data.heli = h;
            const d = me.gang(r, h.x, h.z, "smg"); d.vehicle = h; h.driver = d; d.group.visible = false; d.state = "driving";
            r.data.onVehDestroyed = (v: Vehicle) => { if (v === h) r.data.hd = true; };
            g.say("Inspector Tanabe", "You're too late, children! Tokyo belongs to the Koi!", "#ff6060", 4);
          }, update: (r, dt) => {
            const h: Vehicle = r.data.heli; r.markers = [{ x: h.x, z: h.z, color: 0xff3030, r: 1.2 }];
            if (!h.dead) { h.input.up = clamp((70 - h.y) * 0.1, -1, 1); h.input.throttle = 0.7; h.input.steer = Math.sin(r.t * 0.3) * 0.6; h.engineOn = true; }
            if (h.dead || h.wreck || r.data.hd) return "done";
            if (r.stepT > 150) return "The boss escaped";
            void dt;
          } },
          me.talk([[kuroi, "It's over. The Koi are finished, and the ledger is ours."], [kuroi, "Congratulations, Neon Syndicate. Welcome to the top of Tokyo."]]),
        ];
      },
    });
  }
}

// =============================================================================== ACTIVITIES
export class Activities {
  g: G; packages: { id: number; x: number; z: number; found: boolean; pickup?: any }[] = [];
  packagesFound = 0; stuntsDone = new Set<number>();
  taxi: { shift: boolean; state: "idle" | "pickup" | "dropoff"; fare?: Ped; dest?: { x: number; z: number }; t: number; earned: number; trips: number; v?: Vehicle | null; waitT: number; start?: { x: number; z: number } } = { shift: false, state: "idle", t: 0, earned: 0, trips: 0, waitT: 0 };
  race: { id: number; cp: number; t: number; cps: { x: number; z: number }[]; par: number; countdown: number; veh: Vehicle | null } | null = null;
  races: { id: number; name: string; start: { x: number; z: number }; cps: [number, number][]; par: number; reward: number }[] = [];
  raceDone = new Set<number>();
  constructor(g: G) {
    this.g = g;
    const rnd = mulberry32(777);
    const nodes = g.world.pedNodes;
    for (let i = 0; i < 30; i++) { const n = nodes[Math.floor(rnd() * nodes.length)]; this.packages.push({ id: i, x: n.x, z: n.z, found: false }); }
    const L = (i: number, k: number): [number, number] => [lineX(i), lineZ(k)];
    this.races = [
      { id: 0, name: "Shuto Dash", start: { x: lineX(2) + 5, z: lineZ(12) - 20 }, cps: [L(2, 9), L(4, 9), L(4, 6), L(6, 6), L(6, 9), L(8, 9), L(8, 12), L(5, 12)], par: 95, reward: 7000 },
      { id: 1, name: "Bay Sprint", start: { x: lineX(3) + 5, z: lineZ(15) - 20 }, cps: [L(5, 15), L(8, 15), L(11, 15), L(14, 15), L(14, 13), L(11, 13), L(8, 13), L(8, 10)], par: 85, reward: 9000 },
    ];
  }
  reset() { this.packages.forEach((p) => { p.found = false; if (p.pickup) { this.g.scene.remove(p.pickup.mesh); const i = this.g.pickups.indexOf(p.pickup); if (i >= 0) this.g.pickups.splice(i, 1); p.pickup = undefined; } }); this.packagesFound = 0; this.stuntsDone.clear(); this.raceDone.clear(); this.stopTaxi(); this.race = null; }
  serialize() { return { found: this.packages.filter((p) => p.found).map((p) => p.id), stunts: [...this.stuntsDone], races: [...this.raceDone] }; }
  load(d: any) { this.reset(); if (!d) return; for (const id of d.found || []) { const p = this.packages[id]; if (p) p.found = true; } this.packagesFound = (d.found || []).length; for (const s of d.stunts || []) this.stuntsDone.add(s); for (const r of d.races || []) this.raceDone.add(r); }
  title() { if (this.race) return "Race: " + this.races[this.race.id].name; if (this.taxi.shift) return "Taxi Shift"; return ""; }
  objective() {
    if (this.race) return this.race.countdown > 0 ? "Get ready…" : `Checkpoint ${this.race.cp + 1} / ${this.race.cps.length}`;
    if (this.taxi.shift) return this.taxi.state === "idle" ? "Waiting for a fare…" : this.taxi.state === "pickup" ? "Pick up the passenger" : "Take the passenger to their destination";
    return "";
  }
  objectiveSub() { if (this.taxi.shift) return `Earned ${fmtMoney(this.taxi.earned)} · ${this.taxi.trips} fares`; if (this.race) return `Par time ${this.races[this.race.id].par}s`; return ""; }
  timer() { return this.race && this.race.countdown <= 0 ? Math.max(0, this.races[this.race.id].par - this.race.t) : null; }
  raceHud() { return this.race ? { pos: 1, total: 1, cp: this.race.cp, cps: this.race.cps.length } : null; }
  markers() {
    const out: { x: number; z: number; color: number; r?: number }[] = [];
    if (this.race) { const c = this.race.cps[this.race.cp]; if (c) out.push({ x: c.x, z: c.z, color: 0xffee33, r: 2.2 }); const n = this.race.cps[this.race.cp + 1]; if (n) out.push({ x: n.x, z: n.z, color: 0xaaaaaa, r: 1.2 }); return out; }
    for (const r of this.races) if (!this.raceDone.has(r.id)) out.push({ x: r.start.x, z: r.start.z, color: 0x66ffcc, r: 1.5 });
    if (this.taxi.shift && this.taxi.state === "pickup" && this.taxi.fare) out.push({ x: this.taxi.fare.x, z: this.taxi.fare.z, color: 0xf0c020, r: 1.4 });
    if (this.taxi.shift && this.taxi.state === "dropoff" && this.taxi.dest) out.push({ x: this.taxi.dest.x, z: this.taxi.dest.z, color: 0xf0c020, r: 1.8 });
    return out;
  }
  prompt() { const p = this.g.player; if (this.race) return ""; for (const r of this.races) if (!this.raceDone.has(r.id) && Math.hypot(r.start.x - p.x, r.start.z - p.z) < 6) return `[E] Start race: ${r.name} (use a car)`; return ""; }
  interact() {
    const p = this.g.player;
    for (const r of this.races) if (!this.raceDone.has(r.id) && Math.hypot(r.start.x - p.x, r.start.z - p.z) < 6) {
      if (!p.vehicle) { this.g.notify("Get into a car first!", "bad"); return true; }
      this.race = { id: r.id, cp: 0, t: 0, cps: r.cps.map(([x, z]) => ({ x, z })), par: r.par, countdown: 3.9, veh: p.vehicle }; this.g.audio.play("mission"); this.g.waypoint = null; return true;
    }
    return false;
  }
  startTaxi() {
    const g = this.g, w = g.world; const pl = w.places.find((q: any) => q.id === "cab")!;
    const v = spawnVehicle(g, "taxi", pl.x + 6, pl.z + 6, 0); v.ai = "none"; v.personal = true; v.ownerChar = g.player.charId;
    this.taxi.shift = true; this.taxi.v = v; this.taxi.state = "idle"; this.taxi.t = 3; this.taxi.earned = 0; this.taxi.trips = 0;
    g.notify("Taxi shift started — get in the cab!", "info");
  }
  stopTaxi() { if (this.taxi.fare) { removePed(this.g, this.taxi.fare); } this.taxi = { shift: false, state: "idle", t: 0, earned: 0, trips: 0, waitT: 0 }; }
  taxiPrompt() { return ""; }
  onEnterTaxi(v: Vehicle) { if (this.taxi.shift && this.taxi.v === v) { this.taxi.t = 2; } }
  onExitTaxi(v: Vehicle) { if (this.taxi.shift && this.taxi.v === v && this.taxi.state !== "dropoff") { this.g.notify(`Shift over: ${fmtMoney(this.taxi.earned)} earned`, "info"); this.stopTaxi(); } }
  onStunt(id: number, airT: number, v: Vehicle) {
    const g = this.g;
    if (this.stuntsDone.has(id)) { g.notify(`Jump! ${airT.toFixed(1)}s air time`, "stunt"); return; }
    this.stuntsDone.add(id); g.stats.stunts++;
    const r = 1000 + Math.floor(airT * 400); g.addCash(r); g.audio.play("stunt"); g.addAbility(0.15);
    g.notify(`STUNT JUMP ${this.stuntsDone.size}/10 — ${airT.toFixed(1)}s · ${fmtMoney(r)}`, "stunt");
    void v;
  }
  collect(k: any) {
    const pk = this.packages[k.amount]; if (!pk || pk.found) return;
    pk.found = true; pk.pickup = undefined; this.packagesFound++; this.g.stats.packages++;
    const reward = 300 + (this.packagesFound % 10 === 0 ? 5000 : 0);
    this.g.addCash(reward); this.g.audio.play("stunt");
    this.g.notify(`Lucky Cat ${this.packagesFound}/30 — ${fmtMoney(reward)}`, "good");
    if (this.packagesFound === 30) this.g.notify("All 30 lucky cats! Fortune smiles on you.", "stunt");
  }
  update(rdt: number, dt: number) {
    const g = this.g, p = g.player;
    // lucky cats spawn when near
    for (const pk of this.packages) {
      if (pk.found) continue;
      const d = Math.hypot(pk.x - p.x, pk.z - p.z);
      if (d < 90 && !pk.pickup) { dropPickup(g, pk.x, pk.z, "package", pk.id); pk.pickup = g.pickups[g.pickups.length - 1]; pk.pickup.mesh.scale.set(1.4, 1.4, 1.4); }
      else if (d > 140 && pk.pickup) { g.scene.remove(pk.pickup.mesh); const i = g.pickups.indexOf(pk.pickup); if (i >= 0) g.pickups.splice(i, 1); pk.pickup = undefined; }
    }
    // race
    const rc = this.race;
    if (rc) {
      if (rc.countdown > 0) { const old = Math.ceil(rc.countdown); rc.countdown -= rdt; if (Math.ceil(rc.countdown) !== old && rc.countdown > 0) { g.audio.play("beep"); g.showBanner(String(Math.ceil(rc.countdown)), "", "mission", 0.9); } if (rc.countdown <= 0) { g.showBanner("GO!", "", "pass", 1); g.audio.play("mission"); } }
      else {
        rc.t += dt;
        const c = rc.cps[rc.cp];
        if (!p.vehicle) { this.endRace(false, "You left your vehicle"); }
        else if (Math.hypot(p.x - c.x, p.z - c.z) < 14) {
          if (p.vehicle && p.vehicle.totalSpeed > 8) return;  // Don't advance if too fast
          rc.cp++; g.audio.play("pickup");
          if (rc.cp >= rc.cps.length) this.endRace(rc.t <= rc.par, `Finished in ${rc.t.toFixed(1)}s`);
        } else if (rc.t > rc.par) this.endRace(false, "Out of time");
      }
    }
    // taxi
    const tx = this.taxi;
    if (tx.shift && p.vehicle === tx.v) {
      if (tx.state === "idle") { tx.t -= rdt; if (tx.t <= 0) this.newFare(); }
      else if (tx.state === "pickup" && tx.fare) {
        const v = tx.v!, d = Math.hypot(v.x - tx.fare.x, v.z - tx.fare.z);
        if (d < 8 && v.totalSpeed < 4) { tx.waitT += rdt; if (tx.waitT > 0.8) { removePed(g, tx.fare); tx.fare = undefined; tx.state = "dropoff"; tx.t = 0; g.audio.play("door"); g.say("Passenger", "Take me to the marker, please. Quickly!", "#f0c020", 3.5); } } else tx.waitT = 0;
        if (g.player.vehicle !== tx.v) tx.waitT = 0;
      } else if (tx.state === "dropoff" && tx.dest) {
        tx.t += dt; const v = tx.v!, d = Math.hypot(v.x - tx.dest.x, v.z - tx.dest.z);
        if (d < 10 && v.totalSpeed < 4) { const dist = Math.hypot(tx.dest.x - tx.start!.x, tx.dest.z - tx.start!.z); const fare = Math.floor(300 + dist * 0.9 + Math.max(0, 80 - tx.t) * 8); g.addCash(fare); tx.earned += fare; tx.trips++; g.notify(`Fare: ${fmtMoney(fare)}`, "good"); g.audio.play("cash"); tx.state = "idle"; tx.t = 3; tx.dest = undefined; }
      }
    }
  }
  newFare() {
    const g = this.g, w = g.world, tx = this.taxi;
    for (let tries = 0; tries < 20; tries++) {
      const n = w.pedNodes[Math.floor(Math.random() * w.pedNodes.length)];
      const d = Math.hypot(n.x - g.player.x, n.z - g.player.z);
      if (d < 200 || d > 500) continue;  // Expanded range for better spawn positions
      const fare = spawnPed(g, n.x, n.z, makeCivOutfit(n.x, n.z)); fare.mission = true; fare.state = "idle"; fare.waitT = 999; fare.objective = true;
      tx.fare = fare; tx.state = "pickup"; tx.start = { x: n.x, z: n.z };
      let dn = w.pedNodes[Math.floor(Math.random() * w.pedNodes.length)];
      for (let k = 0; k < 30; k++) { const c = w.pedNodes[Math.floor(Math.random() * w.pedNodes.length)]; const dd = Math.hypot(c.x - n.x, c.z - n.z); if (dd > 300 && dd < 800) { dn = c; break; } }
      tx.dest = { x: dn.x, z: dn.z }; tx.waitT = 0; g.waypoint = { x: n.x, z: n.z };
      g.notify("New fare! Pick up the passenger.", "info"); g.audio.play("beep");
      return;
    }
  }
  endRace(win: boolean, msg: string) {
    const g = this.g, rc = this.race!;
    const def = this.races[rc.id];
    if (win) { g.addCash(def.reward); this.raceDone.add(rc.id); g.showBanner("RACE WON", `${msg} · ${fmtMoney(def.reward)}`, "pass", 4); g.audio.play("mission"); g.addAbility(0.3); }
    else { g.showBanner("RACE OVER", msg, "fail", 3.5); g.audio.play("fail"); }
    this.race = null;
  }
}
void WEAPON_BY_ID; void P; void removeVehicle; void wrapPi; void Vehicle;
