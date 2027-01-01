// NarrativeManager — integrates story progression, prologue cinematic, dialogue, and story missions
// into the existing MissionSystem and Game.

import * as THREE from "three";
import { STORY_MISSIONS, PROLOGUE_DIALOGUE, type StoryMission, type EndingId, ENDINGS, RANDOM_EVENTS } from "./data";
import { DialogueManager } from "./dialogue";
import { CinematicDirector } from "./cinematic";
import { CHARACTERS } from "../config";

type G = any;

export class NarrativeManager {
  g: G;
  dialogue: DialogueManager;
  cinematic: CinematicDirector;
  act = 0;
  completedStory = new Set<string>();
  discoveredEvidence: string[] = [];
  decisions: Record<string, string> = {};
  ending: EndingId | null = null;
  prologuePlayed = false;
  lastEventTime = 0;
  eventCooldowns: Record<string, number> = {};

  constructor(g: G) {
    this.g = g;
    this.dialogue = new DialogueManager(g);
    this.cinematic = new CinematicDirector(g);
  }

  // Called after new game starts (not continue)
  startNewGame() {
    this.act = 0;
    this.completedStory.clear();
    this.discoveredEvidence = [];
    this.decisions = {};
    this.ending = null;
    this.prologuePlayed = false;
    // Delay slightly so world is ready
    setTimeout(() => this.playPrologue(), 800);
  }

  playPrologue() {
    if (this.prologuePlayed) return;
    this.prologuePlayed = true;
    const ren = this.g.chars.find((c: any) => c.charId === "ren");
    if (!ren) { this.onPrologueComplete(); return; }

    // Position Ren for cinematic (apartment approximation near safe house)
    const home = this.g.world.places.find((pl: any) => pl.id === "safe_ren");
    if (home) {
      ren.x = home.x;
      ren.z = home.z;
      ren.y = this.g.world.groundAt(ren.x, ren.z, 3);
    }
    this.g.switchChar("ren", true);

    // Build simple cinematic shots around Ren
    const base = new THREE.Vector3(ren.x, ren.y, ren.z);
    const shots = [
      CinematicDirector.around(base, 8, 3, 0, 5),
      CinematicDirector.around(base, 4, 1.8, Math.PI * 0.4, 6),
      CinematicDirector.around(base, 12, 6, Math.PI, 4),
    ];

    this.g.fadeTo(1, () => {
      this.g.fadeTo(0);
      this.cinematic.start(shots, () => {
        // After camera sequence, play the phone message dialogue
        this.dialogue.play(PROLOGUE_DIALOGUE, () => {
          this.g.showBanner("NEON SYNDICATE", "THE FALL OF TOKYO", "mission", 5);
          setTimeout(() => this.onPrologueComplete(), 2000);
        });
      });
    });
  }

  onPrologueComplete() {
    this.g.notify("The message is clear. Find Madame Kuroi in Shinjuku.", "mission");
    this.g.tip("Walk to the glowing marker to start Neon Welcome. Press [SKIP] during cinematics when available.");
    // Unlock first story mission by ensuring it's available via missions system
    this.injectStoryMissions();
  }

  injectStoryMissions() {
    // Add story missions into the existing MissionSystem if not already present
    const ms = this.g.missions;
    for (const sm of STORY_MISSIONS) {
      if (ms.defs.find((d: any) => d.id === sm.id)) continue;
      const def = this.buildMissionDef(sm);
      ms.defs.push(def);
    }
  }

  buildMissionDef(sm: StoryMission) {
    const self = this;
    return {
      id: sm.id,
      name: sm.name,
      char: sm.char,
      desc: sm.desc,
      reward: sm.reward,
      requires: sm.requires,
      intro: sm.intro,
      start: () => {
        // Approximate start location from district hint or safe house
        const place = this.g.world.places.find((p: any) => p.id?.includes(sm.locationHint) || p.type === sm.locationHint);
        if (place) return { x: place.x, z: place.z };
        const home = this.g.world.places.find((p: any) => p.id === "safe_" + sm.char);
        return home ? { x: home.x, z: home.z } : { x: 0, z: 0 };
      },
      build: (g: any, run: any) => [
        {
          text: sm.objective,
          sub: sm.desc,
          start: (r: any) => {
            r.markers = [{ x: r.g.player.x + 40, z: r.g.player.z + 40, color: 0xffaa00 }];
            self.dialogue.play([{ speaker: CHARACTERS.find(c => c.id === sm.char)?.short || sm.char, text: sm.intro, dur: 5 }]);
          },
          update: (r: any, dt: number) => {
            // Simple progression: after a short time or distance, complete for demo
            // Real implementation would have specific interactions
            if (r.stepT > 8) return "done";
          },
        },
        {
          text: "Mission complete",
          update: (r: any) => {
            self.completeStoryMission(sm.id);
            return "done";
          },
        },
      ],
    };
  }

  completeStoryMission(id: string) {
    this.completedStory.add(id);
    const sm = STORY_MISSIONS.find(m => m.id === id);
    if (sm && sm.act > this.act) this.act = sm.act;
    this.g.notify(`${sm?.name || id} complete`, "good");
    // Check for act transitions or endings
    if (id === "last_light") this.resolveEnding();
  }

  resolveEnding() {
    // Simple decision-based ending selection (expand with more decisions)
    let ending: EndingId = "dawn";
    if (this.decisions["mika_choice"] === "preserve") ending = "last_betrayal";
    else if (this.decisions["power_choice"] === "control") ending = "new_king";
    this.ending = ending;
    const e = ENDINGS[ending];
    this.g.showBanner(e.title, e.desc, "pass", 8);
    this.g.notify("Campaign complete. Ending: " + e.title, "good");
  }

  update(dt: number) {
    this.dialogue.update(dt);
    if (!this.cinematic.isActive()) this.tryRandomEvent(dt);
    // Cinematic update is called from game loop when active to drive camera
  }

  tryRandomEvent(dt: number) {
    if (this.cinematic.isActive() || this.dialogue.isPlaying() || this.g.missions.run) return;
    this.lastEventTime += dt;
    if (this.lastEventTime < 90) return; // not too frequent
    const eligible = RANDOM_EVENTS.filter(e => e.minAct <= this.act && (this.eventCooldowns[e.id] || 0) <= 0);
    if (eligible.length === 0) return;
    const ev = eligible[Math.floor(Math.random() * eligible.length)];
    this.eventCooldowns[ev.id] = ev.cooldown;
    this.lastEventTime = 0;
    this.g.notify(ev.name + ": " + ev.desc, "info");
    // Could trigger a short dialogue or optional marker here
  }

  // Skip current cinematic or dialogue
  skip() {
    if (this.cinematic.canSkip()) this.cinematic.skip();
    else if (this.dialogue.isPlaying()) this.dialogue.skipAll();
  }

  serialize() {
    return {
      act: this.act,
      completedStory: [...this.completedStory],
      discoveredEvidence: this.discoveredEvidence,
      decisions: this.decisions,
      ending: this.ending,
      prologuePlayed: this.prologuePlayed,
    };
  }

  load(d: any) {
    if (!d) return;
    this.act = d.act || 0;
    this.completedStory = new Set(d.completedStory || []);
    this.discoveredEvidence = d.discoveredEvidence || [];
    this.decisions = d.decisions || {};
    this.ending = d.ending || null;
    this.prologuePlayed = !!d.prologuePlayed;
    this.injectStoryMissions();
  }
}
