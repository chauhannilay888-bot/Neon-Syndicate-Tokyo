// Narrative manager: dialogue, cinematic director, choices, random events, progression and save state.
import * as THREE from "three";
import { settings, store } from "../store";
import { spawnPed, spawnVehicle, removePed, removeVehicle, chaseDrive } from "../ai";
import { makeCivOutfit } from "../ai";
import { CHARACTERS } from "../config";
import type { Ped, Vehicle } from "../entities";
import { ensureModel, isLoaded } from "../characters";
import { LINES, SPEAKERS, ARCHIVE, ACTS, ENDINGS, type EndingId } from "./data";
import { Voice, Music, type Mood } from "./audio";
import { buildApartment, buildProp, portrait, type Set3D, type Apartment } from "./sets";
import type { Step } from "../missions";
import { buildCampaign, actOf, type Optional } from "./campaign";

export type V3 = [number, number, number];
export interface Shot {
  from: V3; to?: V3; look: V3 | (() => V3); lookTo?: V3; dur?: number; say?: string[]; fov?: number;
  black?: boolean; indoor?: boolean; card?: [string, string, string]; on?: () => void; tick?: (t: number) => void;
}
export interface Scene { shots: Shot[]; mood?: Mood; onEnd?: () => void; skippable?: boolean }
interface Cine extends Scene { i: number; t: number; total: number; entered: boolean }
export interface StoryState { prologue: boolean; decisions: Record<string, string>; unlocked: string[]; cinematics: string[]; events: string[]; ending: EndingId | null; endings: EndingId[] }
const fresh = (): StoryState => ({ prologue: false, decisions: {}, unlocked: [], cinematics: [], events: [], ending: null, endings: [] });

export class Story {
  state = fresh();
  voice: Voice; music: Music;
  cine: Cine | null = null;
  actors: Ped[] = []; sets: Set3D[] = [];
  private queue: string[] = []; private line: string | null = null; private lineT = 0; private lineDur = 0; private portraitUrl = "";
  private after: (() => void) | null = null;
  private card: { kicker: string; title: string; sub: string; t: number } | null = null;
  private entryT = 0; private entry = "";
  private choiceCb: ((i: number) => void) | null = null;
  private eventT = 150;
  private live: { id: string; x: number; z: number; label: string; act: () => void; ttl: number; dispose: () => void } | null = null;
  private shadow: { v: Vehicle; d: Ped; ttl: number } | null = null;
  optional: (Optional & { set: Set3D }) | null = null;
  private lastUi = "";
  meetKuroi!: (p: { x: number; z: number }) => Step;
  kuroiCall!: (p: { x: number; z: number }) => Step;

  constructor(public g: any) {
    this.voice = new Voice(g.audio); this.music = new Music(g.audio);
    
    for (const s of Object.values(SPEAKERS)) if (s.model) void ensureModel(s.model);
  }

  /** called once the mission system exists */
  attach() { buildCampaign(this.g, this); }

  // ---------------------------------------------------------------- save state
  reset() { this.abort(); this.state = fresh(); this.eventT = 150; }
  serialize() { return this.state; }
  load(d: any) {
    this.abort(); this.state = { ...fresh(), ...(d || {}) };
    // saves from before the story: a finished first job implies the prologue was lived through
    if (!d && this.g.missions.done.has("m1")) { this.state.prologue = true; this.unlock(["ren", "kenji", "kuroi", "ev_message"], true); }
  }
  /** stop everything story-related (quit to title, new game, load) */
  abort() {
    if (this.cine) { this.cine.onEnd = undefined; this.finish(); }
    this.stopTalk(); this.clearStage(); this.clearEvent(); this.clearOptional(); this.releaseShadow();
    this.card = null; this.choiceCb = null; this.entry = ""; this.music.set(null); this.music.setDuck(false);
  }
  unlock(keys: string[], quiet = false) {
    for (const k of keys) if (ARCHIVE[k] && !this.state.unlocked.includes(k)) {
      this.state.unlocked.push(k);
      if (!quiet) { this.entry = ARCHIVE[k].title; this.entryT = 4; }
    }
  }
  act() { return actOf(this.g.missions.done, this.state); }

  missionEnd() {
    if (this.cine) { this.cine.onEnd = undefined; this.finish(); }
    this.stopTalk(); this.clearStage(); this.clearOptional(); this.choiceCb = null;
  }

  // ---------------------------------------------------------------- dialogue
  get talking() { return !!this.line || this.queue.length > 0; }
  say(ids: string[], after?: () => void) {
    this.queue = [...ids]; this.after = after || null; this.next();
    for (const id of ids.slice(0, 3)) void this.voice.load(id);
  }
  next() {
    this.voice.stop(); this.setTalker(null);
    const id = this.queue.shift();
    if (!id) { this.line = null; const a = this.after; this.after = null; a?.(); return; }
    const [who, text] = LINES[id];
    this.line = id; this.lineT = 0; this.lineDur = 2 + text.length * 0.065; this.portraitUrl = "";
    this.setTalker(who);
    this.voice.play(id, (d) => { if (d > 0) this.lineDur = d + 0.35; });
    if (this.queue[0]) void this.voice.load(this.queue[0]);
  }
  stopTalk() { this.queue = []; this.line = null; this.after = null; this.voice.stop(); this.setTalker(null); }
  private setTalker(who: string | null) { for (const a of this.actors) a.talking = !!who && a.tag === who; }

  // ---------------------------------------------------------------- stage
  actor(key: string, x: number, z: number, yaw: number, y?: number): Ped {
    const model = SPEAKERS[key]?.model;
    const o = { ...makeCivOutfit(x, z), style: key === "ren" || key === "goro" || key === "mika" ? ("hero" as const) : ("civ" as const), model: model && isLoaded(model) ? model : undefined };
    const p = spawnPed(this.g, x, z, o as any, "char");
    p.tag = key; p.yaw = yaw; p.invulnerable = true; p.mission = true;
    p.y = y ?? this.g.world.groundAt(x, z, 5); p.syncTransform();
    this.actors.push(p);
    return p;
  }
  add<T extends Set3D>(s: T): T { this.sets.push(s); return s; }
  clearStage() {
    for (const a of this.actors) removePed(this.g, a);
    this.actors = [];
    for (const s of this.sets) s.dispose();
    this.sets = [];
    this.g.env.rain.visible = true;
  }

  // ---------------------------------------------------------------- cinematic director
  play(id: string, scene: Scene) {
    const g = this.g;
    if (!this.state.cinematics.includes(id)) this.state.cinematics.push(id);
    else if (settings.skipCinematics) { scene.onEnd?.(); this.clearStage(); return; }
    this.stopTalk();
    this.cine = { ...scene, i: 0, t: 0, total: 0, entered: false };
    g.player.invulnerable = true; g.aiming = false; g.aimLock = null; g.abilityActive = false;
    g.waypoint = null; g.keys.clear();
    g.fade = 1; g.fadeTarget = 0; g.fadeCb = null;
    if (document.pointerLockElement) document.exitPointerLock();
    if (scene.mood) this.music.set(scene.mood);
    if (settings.skipCinematics) this.finish();
  }
  skip() { if (this.cine && this.cine.skippable !== false) this.finish(); }
  private finish() {
    const c = this.cine; if (!c) return;
    const g = this.g;
    this.cine = null;
    this.stopTalk(); this.card = null;
    this.clearStage();
    g.player.invulnerable = false; g.player.group.visible = true;
    g.camSnap = true; g.camYaw = g.camBase = g.player.yaw; g.camPitch = 0.15; g.fovCur = settings.fov; g.camOff = 0;
    g.fade = 1; g.fadeTarget = 0; g.fadeCb = null;
    if (!g.paused && g.mode === "play") g.requestLock();
    c.onEnd?.();
  }
  /** runs instead of the gameplay camera while a scene plays */
  camera(rdt: number) {
    const c = this.cine; if (!c) return;
    const g = this.g, cam: THREE.PerspectiveCamera = g.camera;
    let s = c.shots[c.i];
    if (!c.entered) { c.entered = true; c.t = 0; s.on?.(); if (s.say) this.say(s.say); g.fadeTarget = s.black ? 1 : 0; if (s.card) this.card = { kicker: s.card[0], title: s.card[1], sub: s.card[2], t: s.dur || 4 }; }
    c.t += rdt; c.total += rdt;
    s.tick?.(c.t);
    const dur = s.dur || Math.max(2.5, this.lineDur);
    const k0 = Math.min(1, c.t / (dur + 1)), k = k0 * k0 * (3 - 2 * k0);
    const a = s.from, b = s.to || s.from;
    cam.position.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
    const l = typeof s.look === "function" ? s.look() : s.look, l2 = s.lookTo || l;
    cam.lookAt(l[0] + (l2[0] - l[0]) * k, l[1] + (l2[1] - l[1]) * k, l[2] + (l2[2] - l[2]) * k);
    cam.fov = s.fov || 45; cam.updateProjectionMatrix();
    g.env.rain.visible = !s.indoor;
    g.player.group.visible = false;
    const linesDone = !this.talking, waiting = !settings.autoplay && s.say;
    if (c.t >= (s.dur || 0.6) && linesDone && !waiting) this.advanceShot();
  }
  private advanceShot() {
    const c = this.cine!; c.i++; c.entered = false; this.card = null;
    if (c.i >= c.shots.length) this.finish();
  }
  /** Enter/Space: finish the current line, or move to the next shot */
  nextLine() {
    if (this.talking) { const manual = this.cine && !settings.autoplay && !this.queue.length; this.next(); if (manual) this.advanceShot(); }
    else if (this.cine) this.advanceShot();
  }

  /** shot/reverse-shot coverage for a conversation between actors */
  converse(actors: Record<string, Ped>, ids: string[]): Shot[] {
    const list = Object.values(actors);
    const head = (p: Ped): V3 => [p.x, p.y + 1.58, p.z];
    return ids.map((id, n) => {
      const who = LINES[id][0], sp = actors[who] || list[0];
      const other = list.find((q) => q !== sp) || sp;
      let dx = other.x - sp.x, dz = other.z - sp.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      // try angles around the speaker's eyeline and take the first with nobody and no wall in the way
      const base = Math.atan2(dx, dz), side = n % 2 ? 1 : -1, reach = Math.min(2.1, d + 0.5);
      let pos: V3 = [sp.x, sp.y + 1.65, sp.z], best = -1e9;
      for (const off of [0.36, -0.36, 0.7, -0.7, 0, 1.05, -1.05, 1.5, -1.5, 2.2, -2.2]) {
        for (const r of [reach, 1.5]) {
          const ang = base + off * side, cx = sp.x + Math.sin(ang) * r, cz = sp.z + Math.cos(ang) * r;
          const clear = this.clearance(sp, cx, cz, list), score = Math.min(clear, 0.75) * 10 - Math.abs(off) - (r < reach ? 0.2 : 0);
          if (score > best) { best = score; pos = [cx, sp.y + 1.65, cz]; }
        }
      }
      dx = (pos[0] - sp.x) / Math.hypot(pos[0] - sp.x, pos[2] - sp.z); dz = (pos[2] - sp.z) / Math.hypot(pos[0] - sp.x, pos[2] - sp.z);
      return { from: pos, to: [pos[0] - dx * 0.25, pos[1], pos[2] - dz * 0.25] as V3, look: head(sp), fov: 40, say: [id] };
    });
  }
  /** distance from the nearest other actor to the camera's line of sight; 0 if a wall is in the way */
  private clearance(sp: Ped, cx: number, cz: number, actors: Ped[]) {
    const ex = cx - sp.x, ez = cz - sp.z, len = Math.hypot(ex, ez);
    if (this.g.world.rayStatic(sp.x, sp.y + 1.6, sp.z, ex / len, 0, ez / len, len + 0.3, false) < len + 0.29) return 0;
    let min = 9;
    for (const a of actors) {
      if (a === sp) continue;
      const t = Math.max(0.15, Math.min(1, ((a.x - sp.x) * ex + (a.z - sp.z) * ez) / (len * len)));
      min = Math.min(min, Math.hypot(sp.x + ex * t - a.x, sp.z + ez * t - a.z));
    }
    return min;
  }
  /** two-or-more shot that establishes where everyone stands */
  wide(x: number, y: number, z: number, dist = 6, height = 2.4, dur = 3.5): Shot {
    return { from: [x - dist * 0.7, y + height, z + dist], to: [x + dist * 0.3, y + height - 0.3, z + dist * 0.85], look: [x, y + 1.2, z], dur, fov: 50 };
  }

  // ---------------------------------------------------------------- choices, cards
  choose(prompt: string, options: { label: string; sub: string }[], cb: (i: number) => void) {
    this.choiceCb = cb;
    this.setUi({ choice: { prompt, options } });
    this.g.pause("choice");
  }
  pick(i: number) {
    const cb = this.choiceCb; if (!cb) return;
    this.choiceCb = null; this.setUi({ choice: null }); this.g.resume(); cb(i);
  }
  get choosing() { return !!this.choiceCb; }
  showCard(kicker: string, title: string, sub: string, t = 5) { this.card = { kicker, title, sub, t }; }

  // ---------------------------------------------------------------- endings
  resolve(choice: string): EndingId {
    const d = this.state.decisions;
    if (choice === "keep") return "betrayal";
    if (choice === "take") return "king";
    // releasing only works if Mika has reason to trust the other two
    const broken = d.sato === "accept" && d.hiroshi === "expose" && d.koi === "break";
    return broken ? "betrayal" : "dawn";
  }
  reachEnding(id: EndingId) {
    const e = ENDINGS[id], g = this.g, p = g.player;
    this.state.ending = id;
    if (!this.state.endings.includes(id)) this.state.endings.push(id);
    const keys = id === "dawn" ? ["kenji"] : id === "king" ? ["kuroi"] : ["mika"];
    const at: V3 = [p.x, p.y, p.z];
    const roof = (h: number, r: number): V3 => [at[0] + r, at[1] + h, at[2] + r];
    this.play("ending_" + id, {
      mood: id,
      shots: [
        { from: roof(14, 20), to: roof(30, 38), look: [at[0], at[1] + 8, at[2]], dur: 6, say: [e.lines[0]] },
        { from: roof(70, 90), to: roof(90, 130), look: [at[0], at[1] + 20, at[2]], dur: 6, say: [e.lines[1]] },
        { from: roof(140, 180), to: roof(160, 220), look: [at[0], at[1], at[2]], dur: 7, card: ["ENDING", e.title, e.sub] },
      ],
      onEnd: () => {
        this.unlock(keys, true);
        g.showBanner(e.title, "Free roam is open. Press J for the story archive.", "pass", 7);
        g.save();
      },
    });
  }

  // ---------------------------------------------------------------- prologue
  prologue() {
    const g = this.g, home = g.world.places.find((q: any) => q.id === "safe_ren");
    g.env.setHour(23.6); g.env.setWeather("rain"); g.env.rainAmt = 0.7; g.env.cover = 0.8;
    const apt: Apartment = this.add(buildApartment(g.scene, g.world, home.x, home.z));
    const { x, y, z } = apt.o;
    const P = (dx: number, dy: number, dz: number): V3 => [x + dx, y + dy, z + dz];
    const ren = this.actor("ren", x, z + 0.72, Math.PI, y + 0.39); ren.sit = true;
    const sx = home.x + 1.5, sz = home.z + 1.5, sy = g.world.groundAt(sx, sz, 5);
    // direction of the street from the front door
    const node = g.world.nearestNode(sx, sz), nd = Math.hypot(node.x - sx, node.z - sz) || 1, ux = (node.x - sx) / nd, uz = (node.z - sz) / nd;
    let walker: Ped | null = null;
    const Q = (along: number, side: number, h: number): V3 => [sx + ux * along - uz * side, sy + h, sz + uz * along + ux * side];
    const msg = (n: number) => () => apt.message(["p_msg1", "p_msg2", "p_msg3", "p_msg4"].slice(0, n).map((i) => LINES[i][1]));
    let photoSet = false;
    const photo = () => { if (photoSet) return; const url = portrait(g.renderer, SPEAKERS.kenji.model); if (url) { apt.setPhoto(url); photoSet = true; } };
    const sn = g.world.scrambleNode;
    this.play("prologue", {
      mood: "prologue",
      shots: [
        { from: P(2.6, 1.7, 2.4), look: P(0, 1, 0), black: true, indoor: true, dur: 3.5, on: () => { photo(); g.audio.play("thunder"); } },
        { from: P(3.0, 2.2, 2.6), to: P(1.9, 1.7, 2.3), look: P(-0.8, 0.9, -1.4), dur: 7, indoor: true, fov: 55, on: () => { photo(); apt.tv(true); }, say: ["p_tv"] },
        { from: P(-1.4, 1.5, -0.7), to: P(-0.6, 1.5, -1.5), look: P(0.1, 1.6, -3), dur: 4, indoor: true },
        { from: P(-1.5, 1.2, -0.9), to: P(-1.2, 1.15, -0.5), look: P(0, 1.0, 0.6), dur: 3, indoor: true, on: () => { apt.buzz(true); g.audio.play("dial"); } },
        { from: P(0.22, 0.98, -0.16), to: P(0.22, 0.88, -0.24), look: P(0.22, 0.47, -0.43), fov: 40, indoor: true, on: () => { apt.buzz(false); msg(1)(); }, say: ["p_msg1"] },
        { from: P(0.22, 0.9, -0.22), look: P(0.22, 0.47, -0.43), fov: 40, indoor: true, on: msg(2), say: ["p_msg2"] },
        { from: P(0.9, 1.25, -0.65), to: P(0.65, 1.22, -0.5), look: P(0, 0.92, 0.6), fov: 38, indoor: true, on: msg(3), say: ["p_msg3"] },
        { from: P(0.22, 0.86, -0.22), to: P(0.22, 0.72, -0.31), look: P(0.22, 0.47, -0.43), fov: 40, indoor: true, on: msg(4), say: ["p_msg4"] },
        { from: P(-0.55, 1.3, -0.75), to: P(-0.4, 1.28, -0.5), look: P(0, 0.95, 0.6), fov: 34, indoor: true, dur: 4, say: ["p_ren1"] },
        { from: P(1.4, 1.3, -1.5), to: P(1.7, 1.22, -2.2), look: P(1.75, 1.2, -2.86), fov: 36, indoor: true, dur: 4, on: () => { photo(); apt.tv(false); } },
        { from: P(-2.4, 1.9, 2.3), to: P(-1.6, 1.8, 2.2), look: () => [ren.x, y + 1.2, ren.z], indoor: true, dur: 5, say: ["p_ren2"], fov: 55,
          on: () => { ren.sit = false; ren.y = y; ren.z = z + 0.16; ren.goTo = { x: x + 1.5, z: z + 0.16, speed: 1.25 }; }, tick: (t) => { if (ren.x > x + 1.35) ren.goTo = { x: x + 2.9, z: z + 1.4, speed: 1.25 }; if (t > 3.4) apt.door.rotation.y = Math.min(1.4, (t - 3.4) * 1.4); } },
        { from: Q(9.5, -1.2, 2.3), to: Q(12, -0.8, 2.2), look: () => [walker!.x, walker!.y + 1.2, walker!.z], dur: 7, fov: 48,
          on: () => { walker = this.actor("ren", sx, sz, Math.atan2(ux, uz)); walker.goTo = { x: sx + ux * 7, z: sz + uz * 7, speed: 1.35 }; } },
        { from: [sn.x - 70, 34, sn.z + 55], to: [sn.x - 30, 30, sn.z + 45], look: [sn.x, 10, sn.z], dur: 4.5, fov: 58 },
        { from: [sn.x + 110, 120, sn.z + 200], to: [sn.x + 40, 130, sn.z + 160], look: [sn.x, 20, sn.z - 100], dur: 5, fov: 58 },
        { from: [sn.x, 190, sn.z + 330], to: [sn.x, 230, sn.z + 400], look: [sn.x, 30, sn.z], dur: 7, fov: 55, card: ["NEON SYNDICATE", "THE FALL OF TOKYO", "Three lives. One conspiracy. A city built on lies."] },
      ],
      onEnd: () => this.startAfterPrologue(),
    });
  }
  private startAfterPrologue() {
    const g = this.g, p = g.player, home = g.world.places.find((q: any) => q.id === "safe_ren");
    this.state.prologue = true;
    p.x = home.x + 1.5; p.z = home.z + 1.5; p.y = g.world.groundAt(p.x, p.z, 5); p.vx = p.vz = 0; p.syncTransform();
    g.env.setWeather("rain"); g.env.rainAmt = 0.35;
    this.unlock(["ren", "kenji", "ev_message"], true);
    const m1 = g.missions.defs.find((d: any) => d.id === "m1");
    const s = m1.start(); g.waypoint = { x: s.x, z: s.z };
    const nn = Math.atan2(s.x - p.x, s.z - p.z); p.yaw = g.camYaw = nn;
    this.showCard("ACT I · THREE STRANGERS", "Neon Welcome", "Follow the orange marker to Shinjuku and ask for Madame Kuroi.", 7);
    g.tip("Enter: next line · J: story archive · E at a marker starts a mission.");
  }

  // ---------------------------------------------------------------- optional objective + random events
  setOptional(o: Optional | null) {
    this.clearOptional();
    if (o) this.optional = { ...o, set: buildProp(this.g.scene, o.prop, o.x, this.g.world.groundAt(o.x, o.z, 5), o.z) };
  }
  clearOptional() { this.optional?.set.dispose(); this.optional = null; }
  private near(x: number, z: number, r = 3) { const p = this.g.player; return !p.vehicle && Math.hypot(p.x - x, p.z - z) < r; }
  prompt(): string {
    if (this.cine) return "";
    const o = this.optional; if (o && this.near(o.x, o.z)) return `[E] Optional: ${o.label}`;
    const l = this.live; if (l && !this.g.missions.run && this.near(l.x, l.z)) return `[E] ${l.label}`;
    return "";
  }
  interact(): boolean {
    const o = this.optional;
    if (o && this.near(o.x, o.z)) {
      this.unlock([o.evidence]); this.g.addCash(3000); this.g.audio.play("pickup"); this.g.notify("Optional objective complete (+¥3,000)", "good");
      if (o.line && !this.talking) this.say([o.line]);
      this.clearOptional(); return true;
    }
    const l = this.live;
    if (l && !this.g.missions.run && this.near(l.x, l.z)) { l.act(); this.clearEvent(); return true; }
    return false;
  }
  private clearEvent() { this.live?.dispose(); this.live = null; }
  private releaseShadow() {
    const s = this.shadow; if (!s) return;
    this.shadow = null; s.v.tag = ""; s.v.ai = "traffic"; s.d.mission = false;
    const p = this.g.player;
    if (!p || Math.hypot(s.v.x - p.x, s.v.z - p.z) > 60) { removeVehicle(this.g, s.v); removePed(this.g, s.d); }
  }
  /** a spot on the pavement a short walk from the player */
  private spot(): { x: number; z: number } | null {
    const p = this.g.player;
    const near = this.g.world.pedNodes.filter((n: any) => { const d = Math.hypot(n.x - p.x, n.z - p.z); return d > 18 && d < 45; });
    return near.length ? near[Math.floor(Math.random() * near.length)] : null;
  }
  events(): { id: string; ok: () => boolean; run: () => boolean }[] {
    const g = this.g, done = g.missions.done as Set<string>, who = () => g.player.charId as string;
    const phone = (id: string, line: string, key: string) => () => { g.audio.play("dial"); g.notify("Incoming call: unknown number", "info"); this.unlock([key]); this.say([line]); return true; };
    const meet = (key: string, line: string, entry: string[], label: string) => () => {
      const s = this.spot(); if (!s) return false;
      const a = this.actor(key, s.x, s.z, Math.atan2(g.player.x - s.x, g.player.z - s.z));
      g.notify("Someone is watching from the pavement. (marked on your map)", "info");
      this.live = { id: key, x: s.x, z: s.z, label, ttl: 120, act: () => { this.unlock(entry); this.say([line]); }, dispose: () => { const i = this.actors.indexOf(a); if (i >= 0) { this.actors.splice(i, 1); removePed(g, a); } } };
      return true;
    };
    return [
      { id: "caller", ok: () => done.has("m1"), run: phone("caller", "ev_a", "ev_caller") },
      { id: "caller2", ok: () => done.has("s_goro") && who() === "goro", run: phone("caller2", "ev_a2", "ev_caller2") },
      { id: "sedan", ok: () => done.has("m1") && !!g.player.vehicle && g.player.vehicle.kind === "car", run: () => {
        const p = g.player.vehicle, x = p.x - Math.sin(p.yaw) * 35, z = p.z - Math.cos(p.yaw) * 35;
        const v = spawnVehicle(g, "sedan", x, z, p.yaw, "#08080a"); v.ai = "mission"; v.tag = "shadow";
        const d = spawnPed(g, x, z, makeCivOutfit(x, z), "char"); d.mission = true; d.vehicle = v; v.driver = d; d.state = "driving"; d.group.visible = false; v.model.lean.add(d.group); d.group.position.copy(v.model.seat);
        this.shadow = { v, d, ttl: 40 }; this.unlock(["ev_sedan"]); this.say(["ev_ren"]); return true;
      } },
      { id: "paper", ok: () => done.has("s_mika"), run: () => { g.notify("Newspaper: “Gang infighting blamed for last night's violence.”", "info"); this.unlock(["ev_paper"]); return true; } },
      { id: "witness", ok: () => done.has("s_meet"), run: meet("civilian", "ev_d", ["ev_witness", "ev_photo"], "Talk to the witness") },
      { id: "phone", ok: () => done.has("s_eclipse") && !done.has("s_final"), run: () => {
        const s = this.spot(); if (!s) return false;
        const prop = buildProp(g.scene, "phone", s.x, g.world.groundAt(s.x, s.z, 5), s.z);
        g.notify("A phone is ringing nearby. (marked on your map)", "info"); g.audio.play("dial");
        this.live = { id: "phone", x: s.x, z: s.z, label: "Pick up the abandoned phone", ttl: 150, act: () => { this.unlock(["ev_hbackup"]); this.say(["ev_e"]); }, dispose: () => prop.dispose() };
        return true;
      } },
      { id: "kuroi_meet", ok: () => done.has("m1") && !done.has("s_eclipse"), run: meet("kuroi", "ev_f_k", ["ev_advice", "kuroi"], "Talk to Madame Kuroi") },
      { id: "kenji_meet", ok: () => done.has("s_badge") && !done.has("s_offer") && who() === "ren", run: meet("kenji", "ev_f_h", ["ev_advice"], "Talk to the old man") },
    ];
  }
  /** force one eligible event (the scheduler calls this; tests can too) */
  fireEvent(id?: string): string | null {
    const open = this.events().filter((e) => !this.state.events.includes(e.id) && e.ok() && (!id || e.id === id));
    if (!open.length) return null;
    const e = open[Math.floor(Math.random() * open.length)];
    if (!e.run()) return null;
    this.state.events.push(e.id);
    return e.id;
  }
  markers() {
    const out: { x: number; z: number; color: number; r?: number }[] = [];
    if (this.optional) out.push({ x: this.optional.x, z: this.optional.z, color: 0xffee55, r: 0.7 });
    if (this.live && !this.g.missions.run) out.push({ x: this.live.x, z: this.live.z, color: 0x7fffd4, r: 0.8 });
    return out;
  }
  driveShadow(v: Vehicle, dt: number) {
    const p = this.g.player;
    if (Math.hypot(p.x - v.x, p.z - v.z) < 16) { v.input.throttle = 0; v.input.brake = 1; } else chaseDrive(this.g, v, dt);
    v.sirenOn = false;
  }

  // ---------------------------------------------------------------- per frame
  update(rdt: number) {
    const g = this.g, run = g.missions.run;
    if (this.line) {
      this.lineT += rdt;
      const manualHold = !settings.autoplay && this.cine;
      if (this.lineT >= this.lineDur && !manualHold) this.next();
    }
    for (const s of this.sets) s.update(g.time);
    this.optional?.set.update(g.time);
    if (this.card && (this.card.t -= rdt) <= 0) this.card = null;
    if (this.entryT > 0 && (this.entryT -= rdt) <= 0) this.entry = "";
    if (this.live && (this.live.ttl -= rdt) <= 0) this.clearEvent();
    if (this.shadow && ((this.shadow.ttl -= rdt) <= 0 || run || this.shadow.v.dead)) this.releaseShadow();
    if (!this.cine && !run && !this.talking && !g.player.dead && g.wanted === 0 && this.state.prologue && !this.live && !this.shadow && !g.missions.act.title()) {
      this.eventT -= rdt;
      if (this.eventT <= 0) this.eventT = this.fireEvent() ? 240 + Math.random() * 180 : 45;
    }
    if (!this.cine) this.music.set(this.state.ending && !run ? null : run?.def.story ? ((run.def.mood || run.def.char) as Mood) : null);
    this.music.setDuck(this.talking);
    this.sync();
  }
  private setUi(p: Partial<ReturnType<typeof store.get>["story"]>) { store.set({ story: { ...store.get().story, ...p } }); }
  sync() {
    const c = this.cine, id = this.line;
    let line = null;
    if (id) {
      const [who, text] = LINES[id], sp = SPEAKERS[who];
      if (!this.portraitUrl) this.portraitUrl = portrait(this.g.renderer, sp.model);
      line = { who: sp.name, text, color: sp.color, portrait: this.portraitUrl };
    }
    const ui = { line, cine: !!c, skippable: !!c && c.skippable !== false && c.total > 2, card: this.card && { kicker: this.card.kicker, title: this.card.title, sub: this.card.sub }, act: ACTS[this.act()], newEntry: this.entry };
    const key = JSON.stringify([id, !!ui.line?.portrait, ui.cine, ui.skippable, ui.card, ui.act, ui.newEntry]);
    if (key !== this.lastUi) { this.lastUi = key; this.setUi(ui); }
  }
  heroName(id: string) { return CHARACTERS.find((q) => q.id === id)!.short; }
}
