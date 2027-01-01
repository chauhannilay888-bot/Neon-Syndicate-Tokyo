import { useSyncExternalStore } from "react";

export type Screen = "loading" | "title" | "game" | "pause" | "map" | "phone" | "shop" | "controls" | "settings" | "stats" | "credits" | "arcade" | "pachinko" | "archive" | "choice";

export interface Notice { id: number; text: string; kind: "info" | "good" | "bad" | "stunt" | "mission"; ttl: number }
export interface ShopItem { id: string; label: string; sub: string; price: number; kind: string }

export interface StoryUi {
  line: { who: string; text: string; color: string; portrait: string } | null;
  cine: boolean; skippable: boolean;
  card: { kicker: string; title: string; sub: string } | null;
  choice: { prompt: string; options: { label: string; sub: string }[] } | null;
  act: string; newEntry: string;
}
export interface HudState {
  story: StoryUi;
  screen: Screen;
  loadPct: number; loadMsg: string;
  health: number; maxHealth: number; armor: number; cash: number; fps: number;
  wanted: number; wantedFlash: boolean; searching: boolean;
  clock: string; weather: string; day: number;
  district: string; districtJp: string;
  weapon: string; ammoMag: number; ammoRes: number; weaponType: string; weaponId: string;
  inVehicle: boolean; vehName: string; speed: number; gear: number; rpm: number; vehHp: number; flying: boolean; alt: number;
  radio: string; radioFreq: string; radioColor: string; nowPlaying: string;
  objective: string; objectiveSub: string; missionName: string; timer: number | null;
  subtitle: { who: string; text: string; color: string } | null;
  prompt: string;
  notices: Notice[];
  banner: { title: string; sub: string; kind: string } | null;
  wasted: "none" | "wasted" | "busted";
  ability: number; abilityActive: boolean; charId: string; chars: { id: string; name: string; color: string; hp: number }[];
  weapons: { id: string; name: string; mag: number; res: number; owned: boolean; slot: number }[];
  aiming: boolean; scope: boolean; aimLock: boolean; crosshair: boolean; hitMarker: number;
  shop: { title: string; items: ShopItem[] } | null;
  stats: Record<string, string | number>;
  race: { pos: number; total: number; cp: number; cps: number; lap?: number } | null;
  collectibles: number; stunts: number;
  fade: number; paused: boolean; locked: boolean; noLock: boolean;
  hudVisible: boolean; focusFx: number; rageFx: number; damageFlash: number;
  waypoint: boolean; wheel: "none" | "weapon" | "char"; wheelSel: number;
  tip: string;
  contacts: { id: string; name: string; desc: string }[];
  checkpointDist: number;
}

const initial: HudState = {
  story: { line: null, cine: false, skippable: false, card: null, choice: null, act: "", newEntry: "" },
  screen: "loading", loadPct: 0, loadMsg: "Starting engine…",
  health: 200, maxHealth: 200, armor: 0, cash: 0, wanted: 0, wantedFlash: false, searching: false, fps: 0,
  clock: "19:30", weather: "Clear", day: 1, district: "", districtJp: "",
  weapon: "Fists", ammoMag: 0, ammoRes: 0, weaponType: "melee", weaponId: "fist",
  inVehicle: false, vehName: "", speed: 0, gear: 1, rpm: 0, vehHp: 1, flying: false, alt: 0,
  radio: "Radio Off", radioFreq: "", radioColor: "#888", nowPlaying: "",
  objective: "", objectiveSub: "", missionName: "", timer: null, subtitle: null, prompt: "", notices: [], banner: null,
  wasted: "none", ability: 0, abilityActive: false, charId: "ren", chars: [], weapons: [],
  aiming: false, scope: false, aimLock: false, crosshair: true, hitMarker: 0, shop: null, stats: {}, race: null,
  collectibles: 0, stunts: 0, fade: 0, paused: false, locked: false, noLock: false, hudVisible: true,
  focusFx: 0, rageFx: 0, damageFlash: 0, waypoint: false, wheel: "none", wheelSel: -1, tip: "", contacts: [], checkpointDist: 0,
};

let state: HudState = initial;
const listeners = new Set<() => void>();
export const store = {
  get: () => state,
  set(p: Partial<HudState>) {
    state = { ...state, ...p };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
export function useHud(): HudState {
  return useSyncExternalStore(store.subscribe, store.get);
}

export interface Settings {
  voice: number; autoplay: boolean; skipCinematics: boolean; subtitleSize: number;
  master: number; music: number; sfx: number; sens: number; invertY: boolean; fov: number; quality: "low" | "medium" | "high";
  traffic: number; peds: number; shadows: boolean; bloom: boolean; ssao: boolean; reflections: boolean; drawDist: number; minimapRot: boolean; showHud: boolean;
  autoOptimize: boolean;
}
export const settings: Settings = {
  voice: 1, autoplay: true, skipCinematics: false, subtitleSize: 1, master: 0.8, music: 0.7, sfx: 0.9, sens: 1, invertY: false, fov: 68, quality: "high", traffic: 1, peds: 1, shadows: true, bloom: true, ssao: true, reflections: true, drawDist: 1, minimapRot: true, showHud: true,
  autoOptimize: true,
};
try {
  const raw = localStorage.getItem("neon-syndicate-settings");
  if (raw) Object.assign(settings, JSON.parse(raw));
} catch { /* ignore */ }
export function saveSettings() {
  try { localStorage.setItem("neon-syndicate-settings", JSON.stringify(settings)); } catch { /* ignore */ }
}
