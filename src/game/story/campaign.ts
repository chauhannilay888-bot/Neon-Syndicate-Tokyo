// The story campaign, built on the existing MissionSystem. "m1" (Neon Welcome) is extended in missions.ts.
import type { MissionDef, Run, Step } from "../missions";
import type { Ped } from "../entities";
import { spawnVehicle } from "../ai";
import { lineX, lineZ, R, P as BLOCK } from "../config";
import { rand } from "../util";
import { buildProp, buildWarehouse, type PropKind } from "./sets";
import type { Story, StoryState, Shot } from "./story";

export interface Optional { x: number; z: number; prop: PropKind; label: string; evidence: string; line?: string }
type Pt = { x: number; z: number };

const ORDER = [["m1", "s_goro", "s_mika", "s_meet"], ["s_koi", "s_eclipse", "s_hunted"], ["s_badge", "s_emi", "s_cred"], ["s_offer"], ["s_kenji", "s_home", "s_key", "s_final"]];
/** 0 prologue, 1..5 acts */
export function actOf(done: Set<string>, st: StoryState) {
  if (!st.prologue && !done.has("m1")) return 0;
  const i = ORDER.findIndex((a) => a.some((id) => !done.has(id)));
  return i < 0 ? 5 : i + 1;
}
export const STORY_IDS = ORDER.flat();

export function buildCampaign(g: any, S: Story) {
  const ms = g.missions, W = g.world;
  const at = (i: number, j: number, side: "N" | "S" | "E" | "W", t = 0.5): Pt => { const [x, z] = W.sw(i, j, side, t); return { x, z }; };
  const yawTo = (a: Pt, b: Pt) => Math.atan2(b.x - a.x, b.z - a.z);

  /** nearest flat rectangle free of walls and roads, for set pieces */
  const cache = new Map<string, Pt>();
  const open = (near: Pt): Pt => {
    const key = near.x + "," + near.z; const hit = cache.get(key); if (hit) return hit;
    const onRoad = (v: number, line: (i: number) => number) => { for (let i = 0; i <= 24; i++) if (Math.abs(v - line(i)) < R / 2 + 1) return true; return false; };
    const free = (x: number, z: number) => {
      const y = W.groundAt(x, z, 3);
      for (let dx = -8; dx <= 8; dx += 2) for (let dz = -5; dz <= 7; dz += 2) {
        const q = { x: x + dx, z: z + dz };
        if (onRoad(q.x, lineX) || onRoad(q.z, lineZ) || Math.abs(W.groundAt(q.x, q.z, 3) - y) > 0.4 || y < -0.5) return false;
        if (W.collideCircle(q, 1.1, y + 0.3, 1.5, { nx: 0, nz: 0, pen: 0 })) return false;
      }
      return true;
    };
    let found = near;
    search: for (let r = 0; r < BLOCK * 2; r += 4) for (let a = 0; a < 6.28; a += r ? 4 / r : 7) {
      const x = near.x + Math.cos(a) * r, z = near.z + Math.sin(a) * r;
      if (free(x, z)) { found = { x, z }; break search; }
    }
    cache.set(key, found); return found;
  };

  // ---------------------------------------------------------------- step builders
  const step = (s: Step): Step => ({ noSwitch: true, ...s });
  const talk = (ids: string[], text = "Listen"): Step => step({ text, start: () => S.say(ids), update: () => (S.talking ? undefined : "done") });
  /** a staged conversation; `stage` places actors and returns the shots */
  const cine = (id: string, stage: () => Shot[], mood?: any): Step => {
    let over = false;
    return step({ text: "", start: () => { over = false; S.play(id, { shots: stage(), mood, onEnd: () => { over = true; } }); }, update: () => (over ? "done" : undefined) });
  };
  const go = (p: Pt | (() => Pt), text: string, sub?: string, r = 6, veh = false, extra?: (m: Run) => void): Step => {
    let t: Pt = { x: 0, z: 0 };
    return step({ text, sub, start: (m) => { t = typeof p === "function" ? p() : p; g.waypoint = { ...t }; extra?.(m); }, update: (m) => { m.markers = [{ ...t, color: 0xffee33, r: Math.max(1, r / 3) }]; const pl = g.player; if (Math.hypot(pl.x - t.x, pl.z - t.z) < r && (!veh || pl.vehicle)) { g.waypoint = null; return "done"; } } });
  };
  const enemy = (m: Run, x: number, z: number, weapon: string | null) => { const q: Ped = ms.gang(m, x, z, weapon, !weapon); q.objective = true; q.hostile = true; q.state = "gang"; q.accuracy = 0.3; return q; };
  const fight = (p: Pt, text: string, weapons: (string | null)[], sub?: string): Step => {
    let mine: Ped[] = [];
    return step({ text, sub, start: (m) => { ms.suppressCrime = true; g.player.hp = g.player.maxHp; g.player.armor = Math.max(g.player.armor, 60);
      mine = weapons.map((w, i) => enemy(m, p.x + Math.sin(i * 2.1) * (4 + i), p.z + Math.cos(i * 2.1) * (4 + i), w)); },
      update: (m) => { const left = mine.filter((q) => !q.dead).length; m.data.remain = left; if (!left) return "done"; } });
  };
  /** hold E at a physical object; optionally waves of attackers while you work */
  const hold = (p: Pt, prop: PropKind, text: string, sec: number, waves = 0): Step => {
    let t = 0, wave = 0, set: any = null, sent = 0;
    return step({ text, sub: "Hold [E] beside the marked object.", start: (m) => {
      t = 0; wave = 2; sent = 0; set = S.add(buildProp(g.scene, prop, p.x, W.groundAt(p.x, p.z, 5), p.z)); ms.suppressCrime = true; g.waypoint = { ...p }; m.data.prompt = "";
    }, update: (m, dt) => {
      m.markers = [{ ...p, color: 0xffee33 }];
      const close = !g.player.vehicle && Math.hypot(g.player.x - p.x, g.player.z - p.z) < 3;
      m.data.prompt = close ? `Hold [E] · ${Math.min(100, Math.round((t / sec) * 100))}%` : "";
      if (close && g.down("KeyE")) t += dt;
      wave -= dt;
      if (waves && sent < waves && wave <= 0) { wave = 9; sent++; for (let k = 0; k < 2; k++) enemy(m, p.x + rand(-14, 14), p.z + rand(9, 16), k ? "pistol" : "smg"); }
      if (t >= sec) { g.waypoint = null; m.data.prompt = ""; set.dispose(); S.sets.splice(S.sets.indexOf(set), 1); g.audio.play("pickup"); return "done"; }
    } });
  };
  /** stop a fleeing vehicle */
  const chase = (from: Pt, path: Pt[], text: string, model = "van"): Step => {
    let v: any;
    return step({ text, sub: "Shoot the driver, wreck it or ram it.", start: (m) => {
      v = spawnVehicle(g, model, from.x, from.z, yawTo(from, path[0]), "#14141a"); v.ai = "mission"; v.tag = "runner"; v.cruise = 17; v.hp = v.maxHp = 900; v.path = path.map((q) => ({ ...q })) as any; m.vehs.push(v);
      const d: Ped = ms.gang(m, v.x, v.z, "pistol"); d.vehicle = v; v.driver = d; d.state = "driving"; d.group.visible = false; v.model.lean.add(d.group); d.group.position.copy(v.model.seat);
    }, update: (m) => {
      m.markers = [{ x: v.x, z: v.z, color: 0xff3030, r: 1.2 }];
      if (v.dead || v.wreck || v.driver?.dead) { v.tag = ""; v.ai = "none"; return "done"; }
      if (m.stepT > 8 && Math.hypot(g.player.x - v.x, g.player.z - v.z) > 260) return "They got away";
    } });
  };
  /** escort someone to a point; they follow while you stay close */
  const escort = (key: string, to: Pt, text: string): Step => {
    let a: Ped;
    return step({ text, sub: "Stay close so they follow you.", start: () => { a = S.actors.find((q) => q.tag === key)!; g.waypoint = { ...to }; }, update: (m) => {
      const p = g.player; m.markers = [{ ...to, color: 0x7fffd4, r: 1.5 }];
      const d = Math.hypot(p.x - a.x, p.z - a.z);
      if (d > 2.2 && d < 30) a.goTo = { x: p.x, z: p.z, speed: d > 8 ? 5 : 2.6 };
      if (d > 45) { a.x = p.x - 2; a.z = p.z - 2; a.y = W.groundAt(a.x, a.z, 5); }
      if (Math.hypot(a.x - to.x, a.z - to.z) < 9 && Math.hypot(p.x - to.x, p.z - to.z) < 9) { g.waypoint = null; return "done"; }
    } });
  };
  const choice = (key: string, prompt: string, opts: { id: string; label: string; sub: string; line?: string }[]): Step => {
    let picked = false;
    return step({ text: "Decide", start: () => { picked = false; S.choose(prompt, opts, (i) => { S.state.decisions[key] = opts[i].id; picked = true; if (opts[i].line) S.say([opts[i].line!]); }); },
      update: () => { if (!picked && !S.choosing) S.choose(prompt, opts, (i) => { S.state.decisions[key] = opts[i].id; picked = true; if (opts[i].line) S.say([opts[i].line!]); }); return picked && !S.talking ? "done" : undefined; } });
  };
  /** move the camera to another of the three protagonists mid-mission */
  const become = (id: string, p: Pt, text: string): Step => step({ text, start: () => {
    g.switchChar(id, true); const pl = g.player; g.leaveSeat(pl); pl.x = p.x; pl.z = p.z; pl.y = W.groundAt(p.x, p.z, 5); pl.hp = pl.maxHp; pl.syncTransform(); g.camSnapNext = true; g.fade = 1; g.fadeTarget = 0;
    S.showCard("NOW PLAYING", g.chars.find((c: Ped) => c.charId === id).name, text, 3.5);
  }, update: (m) => (m.stepT > 0.5 ? "done" : undefined) });

  /** actors for a scene: [speaker, dx, dz] around a point, facing its centre */
  const cast = (c: Pt, who: [string, number, number][]) => {
    const a: Record<string, Ped> = {};
    for (const [k, dx, dz] of who) { const x = c.x + dx, z = c.z + dz; a[k] = S.actor(k, x, z, Math.atan2(-dx, -dz)); }
    return a;
  };
  /** nudge a conversation away from walls and poles so the cameras have room */
  const roomy = (c: Pt, who: [string, number, number][]): Pt => {
    const y = W.groundAt(c.x, c.z, 5);
    const fits = (x: number, z: number) => who.every(([, dx, dz]) =>
      Math.abs(W.groundAt(x + dx, z + dz, 5) - y) < 0.4 && !W.collideCircle({ x: x + dx, z: z + dz }, 1.6, y + 0.3, 1.5, { nx: 0, nz: 0, pen: 0 }));
    for (let r = 0; r <= 14; r++) for (let k = 0; k < (r ? 12 : 1); k++) {
      const x = c.x + Math.sin(k * Math.PI / 6) * r, z = c.z + Math.cos(k * Math.PI / 6) * r;
      if (fits(x, z)) return { x, z };
    }
    return c;
  };
  const talkScene = (at0: Pt, who: [string, number, number][], ids: string[]) => () => {
    const c = roomy(at0, who), a = cast(c, who);
    return [S.wide(c.x, W.groundAt(c.x, c.z, 5), c.z), ...S.converse(a, ids)];
  };

  // Neon Welcome's two staged scenes (the drive itself lives in missions.ts)
  S.meetKuroi = (p: Pt) => cine("m1_meet", () => {
    const c = { x: p.x, z: p.z + 2 };
    return talkScene(c, [["ren", -0.9, 0], ["kuroi", 0.9, 0]], ["w_k1", "w_r1", "w_k2", "w_k3", "w_k4", "w_r2", "w_k5"])();
  }, "ren");
  S.kuroiCall = (p: Pt) => cine("m1_call", () => {
    const c = open(p), y = W.groundAt(c.x, c.z, 5);
    const a = cast(c, [["ren", -0.9, 0], ["kuroi", 0.9, 0]]);
    const k = a.kuroi;
    return [...S.converse(a, ["w_k6", "w_r3", "w_k7"]),
      { from: [c.x + 2.6, y + 1.7, c.z + 1.6], to: [c.x + 2.2, y + 1.65, c.z + 1.2], look: [k.x, y + 1.5, k.z], fov: 34, dur: 2.5, on: () => { a.ren.goTo = { x: c.x - 9, z: c.z + 3, speed: 1.4 }; } },
      { from: [k.x - 1.3, y + 1.65, k.z + 0.7], to: [k.x - 1.05, y + 1.62, k.z + 0.55], look: [k.x, y + 1.55, k.z], fov: 32, say: ["w_call1"], dur: 3.5, on: () => g.audio.play("dial") },
      { from: [k.x - 1.05, y + 1.62, k.z + 0.55], to: [k.x - 0.85, y + 1.6, k.z + 0.45], look: [k.x, y + 1.55, k.z], fov: 32, say: ["w_call2"], dur: 3 },
      { from: [k.x - 0.85, y + 1.6, k.z + 0.45], look: [k.x, y + 1.55, k.z], fov: 32, black: true, dur: 2 }] as Shot[];
  }, "veil");

  // ---------------------------------------------------------------- mission table
  const def = (id: string, name: string, char: string, requires: string[], reward: number, intro: string, desc: string, where: () => Pt, build: (m: Run, s: Pt) => Step[], x: { mood?: string; unlock?: string[]; optional?: (s: Pt) => Optional; hour?: number } = {}) => {
    const d: MissionDef = {
      id, name, char, requires, reward, intro, desc, story: true, mood: x.mood, unlock: x.unlock, start: where,
      build: (_g: any, m: Run) => {
        const s = where();
        if (x.hour !== undefined) g.env.setHour(x.hour);
        S.setOptional(x.optional?.(s) ?? null);
        return build(m, s);
      },
    };
    ms.defs.push(d);
  };
  const off = (s: Pt, dx: number, dz: number): Pt => ({ x: s.x + dx, z: s.z + dz });

  // ===== Act I =====
  def("s_goro", "Blood Debt", "goro", ["m1"], 7000, "Collect for Kuroi. Listen for Emi.", "Madame Kuroi sends Goro after a debtor. The man remembers a meeting Goro has tried to forget.",
    () => at(13, 3, "S", 0.3), (m, s) => {
      const yard = at(12, 3, "S", 0.5);
      return [
        cine("goro_kuroi", talkScene(s, [["goro", -0.9, 0], ["kuroi", 0.9, 0]], ["g_k1", "g_g1", "g_k2"]), "goro"),
        go(yard, "Find the debtor near the Asakusa alleys", "Your SUV is parked by the dojo.", 10),
        fight(yard, "Put his bodyguards down", [null, null, null, "pistol"], "Fists first. Hold X for Berserk."),
        cine("goro_debtor", talkScene(off(yard, 0, 1), [["goro", -0.8, 0], ["thug", 0.8, 0]], ["g_t1", "g_g3", "g_t2", "g_t3", "g_g5"]), "veil"),
        go(s, "Take what he owed back to the dojo", undefined, 8),
      ];
    }, { unlock: ["goro", "emi", "ev_zero"], hour: 22 });

  def("s_mika", "Ghost Ledger", "mika", ["m1"], 7000, "One account that should not exist.", "Mika traces a payment from her father's company to a charity with no office.",
    () => at(10, 2, "W", 0.3), (m, s) => {
      const relay = at(10, 5, "E", 0.5), home = at(10, 2, "W", 0.6);
      return [
        talk(["m_m1", "m_m2"]),
        go(relay, "Get to the charity's server cabinet", "Take the scooter or walk.", 8),
        talk(["m_m3"]),
        hold(relay, "laptop", "Pull the ledger from the relay", 8, 2),
        talk(["m_m4", "m_m5"]),
        go(home, "Shake them and get back to your loft", undefined, 10),
      ];
    }, { unlock: ["mika", "hiroshi", "sato", "ev_ledger"], hour: 23, optional: (s) => ({ ...at(10, 5, "E", 0.15), prop: "file", label: "Search the discarded payment slips", evidence: "ev_koi" }) });

  const port = () => open(at(9, 15, "N", 0.5));
  def("s_meet", "Three Strangers", "ren", ["s_goro", "s_mika"], 9000, "Warehouse seven. Come alone.", "Three investigations lead to the same door at Tokyo Port.",
    () => at(4, 12, "N", 0.3), (m) => {
      const w = port();
      return [
        go(w, "Drive to warehouse seven at Tokyo Port", "Press F beside your car.", 12, false, () => S.add(buildWarehouse(g.scene, W, w.x, W.groundAt(w.x, w.z, 5), w.z))),
        talk(["t_r1"]),
        cine("three_meet", () => {
          const a = cast(w, [["ren", -1.6, 1], ["goro", 1.6, 1], ["mika", 0, -1.2]]);
          return [S.wide(w.x, W.groundAt(w.x, w.z, 5), w.z, 7, 2.6, 4), ...S.converse(a, ["t_g1", "t_r2", "t_m1", "t_g2", "t_m2", "t_r3", "t_g3", "t_m3", "t_r4"])];
        }, "veil"),
        fight(off(w, 0, 3), "Someone knew. Hold the warehouse", ["pistol", "pistol", "smg", "smg"]),
      ];
    }, { unlock: ["ev_three", "daichi"], hour: 0.5, optional: () => ({ ...off(port(), -5, 2), prop: "file", label: "Search the warehouse floor", evidence: "ev_photo" }) });

  // ===== Act II =====
  def("s_koi", "The Koi's Tongue", "goro", ["s_meet"], 10000, "Someone in the Koi knows who pays them.", "Goro runs down one of Daichi Moriyama's collectors.",
    () => at(13, 3, "S", 0.7), (m, s) => {
      const from = { x: lineX(12) + 4, z: lineZ(4) + 20 };
      const path = [{ x: lineX(12) + 4, z: lineZ(6) }, { x: lineX(12) + 4, z: lineZ(8) }, { x: lineX(12) + 4, z: lineZ(10) }];
      const end = at(12, 8, "W", 0.5);
      return [
        go(off(s, 0, 0), "Take the heavy truck", undefined, 20, true, (r) => { const v = spawnVehicle(g, "truck", s.x + 6, s.z + 8, 0, "#2a3140"); r.vehs.push(v); }),
        chase(from, path, "Stop the collector's van", "van"),
        go(end, "Get out and corner the collector", undefined, 8),
        cine("koi_talk", talkScene(end, [["goro", -0.8, 0], ["thug", 0.8, 0]], ["k_g1", "k_t1", "k_t2", "k_t3", "k_g2", "k_t4"]), "veil"),
        choice("koi", "He has told you what he knows.", [{ id: "spare", label: "Let him go", sub: "A frightened man may talk again." }, { id: "break", label: "Break his hand", sub: "Send Daichi a message." }]),
      ];
    }, { unlock: ["ev_veil", "ev_eclipse"], hour: 21 });

  def("s_eclipse", "Operation Eclipse", "mika", ["s_koi"], 11000, "Daichi's relay holds the schedule.", "Mika infiltrates the Koi's relay yard while the others cover her.",
    () => at(10, 2, "W", 0.7), (m) => {
      const yard = open(at(5, 10, "W", 0.5));
      return [
        go(yard, "Reach the Koi relay yard", undefined, 9),
        talk(["e_m1"]),
        hold(yard, "laptop", "Crack the relay", 11, 3),
        cine("daichi", () => { const a = cast(off(yard, 0, 2), [["mika", -2, 0], ["daichi", 2, 0]]); return [...S.converse(a, ["k_d1"])]; }, "veil"),
        fight(off(yard, 0, 4), "Daichi's men are blocking the way out", ["smg", "smg", "pistol", "shotgun"]),
        talk(["e_m2", "e_r1", "e_g1", "e_m3"]),
        go(at(10, 2, "W", 0.5), "Get back to the loft", undefined, 10),
      ];
    }, { unlock: ["daichi", "ev_eclipse"], hour: 1, mood: "veil" });

  def("s_hunted", "Open Season", "ren", ["s_eclipse"], 12000, "Kuroi is gone. Everyone has your faces.", "Goro is pinned down in Ginza. Ren goes in to get him.",
    () => at(4, 12, "N", 0.8), () => {
      const pin = at(11, 8, "S", 0.5), safe = at(4, 12, "N", 0.4);
      return [
        talk(["h_r1"]),
        go(pin, "Get to Goro in Ginza", "Fast.", 14, false, () => { S.actor("goro", pin.x, pin.z, 0); }),
        fight(off(pin, 0, 3), "Clear the contractors", ["pistol", "smg", "smg", "pistol", "shotgun"]),
        talk(["h_g1", "h_m1"]),
        escort("goro", safe, "Bring Goro back to your apartment"),
      ];
    }, { unlock: ["ev_eclipse"], hour: 22.5, mood: "veil" });

  // ===== Act III =====
  def("s_badge", "The Dead Man's File", "ren", ["s_hunted"], 10000, "Seven years of rent, paid in advance.", "An evidence locker in Kenji Takahashi's name is still being paid for.",
    () => at(4, 12, "N", 0.55), () => {
      const locker = at(7, 7, "E", 0.4), ward = at(8, 11, "S", 0.5);
      return [
        talk(["b_r1"]),
        go(locker, "Find the evidence locker", undefined, 8),
        hold(locker, "case", "Force the locker open", 6, 1),
        talk(["b_r2"]),
        go(ward, "Check the account records at the old bank branch", undefined, 8),
        hold(ward, "file", "Search the archive boxes", 5),
        talk(["b_r3", "b_ke", "b_r4"]),
      ];
    }, { unlock: ["ev_bracelet", "ev_casenote"], hour: 19.5, optional: () => ({ ...at(7, 7, "E", 0.8), prop: "recorder", label: "Check the second box", evidence: "ev_photo" }) });

  def("s_emi", "Her Own Road", "goro", ["s_badge"], 10000, "A rented room near the river.", "Goro finds where Emi has been sleeping.",
    () => at(13, 3, "S", 0.45), () => {
      const room = at(14, 6, "W", 0.5);
      return [
        go(room, "Go to the rented room by the river", undefined, 8),
        fight(off(room, 0, 2), "Watchers. Deal with them", [null, null, "pistol", "pistol"]),
        talk(["n_g1"]),
        hold(room, "recorder", "Play the recorder she left", 3),
        talk(["n_emi", "n_g2", "n_g3"]),
      ];
    }, { unlock: ["ev_emi", "ev_wall"], hour: 17.8 });

  def("s_cred", "Live Credentials", "mika", ["s_emi"], 11000, "A missing man just logged in.", "Someone is using Hiroshi Kurosawa's access. Follow the signal before it moves.",
    () => at(10, 2, "W", 0.4), () => {
      const term = at(11, 1, "S", 0.5);
      const from = { x: lineX(11) + 4, z: lineZ(2) + 15 };
      const path = [{ x: lineX(11) + 4, z: lineZ(4) }, { x: lineX(11) + 4, z: lineZ(6) }, { x: lineX(11) + 4, z: lineZ(8) }];
      return [
        talk(["c_m1", "c_m2"]),
        go(term, "Trace the login to its terminal", undefined, 8),
        hold(term, "laptop", "Mirror the session", 8, 2),
        chase(from, path, "Stop the courier carrying the drive", "sedan"),
        talk(["c_m3", "c_r1", "c_g1", "c_m4"]),
      ];
    }, { unlock: ["ev_zerofile", "ev_three"], hour: 23.5 });

  // ===== Act IV =====
  def("s_offer", "The Offer", "ren", ["s_cred"], 12000, "Kuroi is back. She brought a friend.", "Kuroi returns with Akira Sato's terms, and a truth she has kept for seven years.",
    () => at(4, 12, "N", 0.65), () => {
      const w = port();
      return [
        go(w, "Meet Kuroi at warehouse seven", undefined, 12, false, () => S.add(buildWarehouse(g.scene, W, w.x, W.groundAt(w.x, w.z, 5), w.z))),
        cine("kuroi_returns", talkScene(w, [["ren", -1.5, 0.5], ["kuroi", 1.2, 0], ["goro", -2, -1.2], ["mika", -2.4, 1.8]], ["o_k1", "o_r1", "o_k2", "o_r2", "o_k3"]), "veil"),
        cine("sato_offer", talkScene(w, [["sato", 1.4, 0], ["ren", -1.4, 0.4], ["mika", -1.8, -1.2], ["goro", -2.2, 1.6]], ["o_s1", "o_s2", "o_m1", "o_s3", "o_g1"]), "veil"),
        cine("kuroi_truth", talkScene(w, [["ren", -0.9, 0], ["kuroi", 0.9, 0]], ["o_r3", "o_k4", "o_r4", "o_k5", "o_r5", "o_k6"]), "ren"),
        choice("sato", "Sato is waiting for an answer.", [
          { id: "accept", label: "Agree to trade", sub: "Use the deal to get close. Mika will not like it.", line: "d_accept" },
          { id: "refuse", label: "Refuse", sub: "He will come at you harder.", line: "d_refuse" },
          { id: "stall", label: "Stall him", sub: "Buy one more night.", line: "d_stall" }]),
        fight(off(w, 0, 4), "Sato's people make their own answer", ["smg", "smg", "rifle", "pistol"]),
      ];
    }, { unlock: ["ev_kuroi", "sato", "kuroi"], hour: 3 });

  // ===== Act V =====
  def("s_kenji", "The Man Who Died", "ren", ["s_offer"], 13000, "He is alive. Go and look.", "Kuroi gives Ren an address.",
    () => at(4, 12, "N", 0.2), () => {
      const p = open(at(3, 13, "E", 0.5));
      return [
        go(p, "Go to the address Kuroi gave you", undefined, 10),
        cine("kenji", talkScene(p, [["ren", -1, 0], ["kenji", 1, 0]], ["x_r1", "x_k1", "x_r2", "x_k2", "x_r3", "x_k3", "x_k4"]), "ren"),
        fight(off(p, 0, 4), "He was followed. Protect him", ["smg", "pistol", "pistol", "rifle"]),
      ];
    }, { unlock: ["kenji", "ev_family"], hour: 5.5, mood: "ren" });

  def("s_home", "Bring Her Home", "goro", ["s_kenji"], 13000, "Sato's guest house.", "Emi is inside Sato's network. Goro goes to get her.",
    () => at(13, 3, "S", 0.6), () => {
      const house = open(at(8, 5, "S", 0.5)), car = at(13, 3, "S", 0.5);
      return [
        go(house, "Reach Sato's guest house", undefined, 14),
        fight(off(house, 0, 3), "Break through the guards", [null, "pistol", "smg", "smg", "shotgun"]),
        cine("emi", talkScene(house, [["goro", -0.9, 0], ["emi", 0.9, 0]], ["y_g1", "y_e1", "y_g2", "y_e2"]), "goro"),
        step({ text: "", start: () => { S.actor("emi", house.x + 1, house.z, 0); }, update: () => "done" }),
        escort("emi", car, "Get Emi back to the dojo"),
      ];
    }, { unlock: ["emi", "ev_family"], hour: 20 });

  def("s_key", "Father's Key", "mika", ["s_home"], 13000, "Hiroshi Kurosawa is waiting.", "Mika confronts the man who built Project Zero.",
    () => at(10, 2, "W", 0.5), () => {
      const p = open(at(12, 10, "N", 0.5));
      return [
        go(p, "Meet your father", undefined, 10),
        cine("hiroshi", talkScene(p, [["mika", -1, 0], ["hiroshi", 1, 0]], ["z_m1", "z_h1", "z_m2", "z_h2", "z_h3"]), "mika"),
        choice("hiroshi", "He offers you the key to Eclipse.", [
          { id: "trust", label: "Believe him", sub: "Take the key and leave him a way out.", line: "d_trust" },
          { id: "expose", label: "Record everything", sub: "His confession goes public with the rest.", line: "d_expose" }]),
        hold(p, "laptop", "Load the key", 6, 2),
      ];
    }, { unlock: ["hiroshi", "ev_family"], hour: 21.5 });

  def("s_final", "The Last Light of Tokyo", "ren", ["s_key"], 60000, "Sato starts Eclipse tonight.", "All three converge on Sato's tower by the bay.",
    () => at(4, 12, "N", 0.55), () => {
      const tower = open(at(7, 14, "N", 0.5));
      const core = off(tower, 0, 2);
      return [
        go(() => off(tower, 0, 6), "Drive the others to Sato's tower", "Get there in a vehicle.", 20, true),
        become("goro", off(tower, 2, 8), "Break the front line."),
        fight(core, "Goro: break the front line", [null, null, "smg", "smg", "shotgun", "rifle"]),
        become("mika", off(tower, -2, 8), "Find the Eclipse console."),
        hold(core, "laptop", "Mika: stop Operation Eclipse", 12, 3),
        become("ren", off(tower, 0, 7), "Sato is here."),
        cine("sato_final", talkScene(core, [["sato", 0, -1.6], ["ren", 0, 1.4], ["goro", -2, 1.6], ["mika", 2, 1.6]], ["f_s1", "f_r1", "f_m1"]), "final"),
        choice("final", "Project Zero is in your hands.", [
          { id: "release", label: "Release everything", sub: "Every name, tonight.", line: "f_release" },
          { id: "take", label: "Take control of the network", sub: "Hold it so nobody else can.", line: "f_take" },
          { id: "keep", label: "Let Mika keep it", sub: "No one gets it. Not even you.", line: "f_keep" }]),
        step({ text: "", start: () => { S.reachEnding(S.resolve(S.state.decisions.final)); }, update: () => (S.cine ? undefined : "done") }),
      ];
    }, { unlock: ["ev_family"], hour: 2, mood: "final" });
}
