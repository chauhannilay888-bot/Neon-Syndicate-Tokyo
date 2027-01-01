// Static game data: city grid, districts, weapons, vehicles, characters, radio stations
export const GAME_TITLE = "NEON SYNDICATE";
export const GAME_SUB = "TOKYO";

// ---------- City grid ----------
export const P = 110; // block pitch (m)
export const R = 20; // road width (m)
export const N = 20; // cells per axis
export const HALF = (P * N) / 2; // 1100
export const lineX = (i: number) => (i - N / 2) * P;
export const lineZ = (k: number) => (k - N / 2) * P;
export const cellCx = (i: number) => (i - N / 2 + 0.5) * P;
export const cellCz = (j: number) => (j - N / 2 + 0.5) * P;
export const cellOfX = (x: number) => Math.floor(x / P + N / 2);
export const cellOfZ = (z: number) => Math.floor(z / P + N / 2);
export const WATER_Y = -2.4;
export const BRIDGE_ROWS = [2, 5, 10, 13]; // east-west road lines that bridge the Sumida river (cell column 15)
export const RIVER_COL = 15;
export const HIGHWAY_Z = 0; // elevated expressway along road line k=10
export const HIGHWAY_H = 10;

export function cellLand(i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  if (j <= 15) return i !== RIVER_COL;
  if (j >= 18 && j <= 19) return i >= 7 && i <= 12;
  return false;
}

export type DKind =
  | "resi" | "shinjuku" | "ikebukuro" | "akiba" | "ueno" | "asakusa" | "dome" | "palace" | "marunouchi"
  | "ginza" | "shibuya" | "yoyogi" | "harajuku" | "roppongi" | "shiba" | "shiodome" | "tsukiji" | "sumida"
  | "port" | "odaiba";

export interface DistrictDef {
  name: string; jp: string; color: string; park?: boolean;
  lot: [number, number]; h: [number, number]; neon: number; styles: number[]; // facade style weights
}

export const DISTRICTS: Record<DKind, DistrictDef> = {
  resi: { name: "Setagaya", jp: "世田谷", color: "#3b4a43", lot: [9, 14], h: [6, 15], neon: 0.04, styles: [0, 3, 3, 2, 1, 1] },
  shinjuku: { name: "Shinjuku", jp: "新宿", color: "#46506e", lot: [22, 40], h: [55, 230], neon: 0.55, styles: [5, 1, 0, 0, 2, 0] },
  ikebukuro: { name: "Ikebukuro", jp: "池袋", color: "#5a4a5e", lot: [18, 32], h: [24, 95], neon: 0.6, styles: [2, 2, 3, 1, 2, 0] },
  akiba: { name: "Akihabara", jp: "秋葉原", color: "#6a4a7a", lot: [12, 22], h: [18, 52], neon: 1, styles: [2, 3, 2, 1, 1, 2] },
  ueno: { name: "Ueno Park", jp: "上野公園", color: "#2f5a38", park: true, lot: [20, 30], h: [4, 8], neon: 0, styles: [0] },
  asakusa: { name: "Asakusa", jp: "浅草", color: "#7a4a3a", lot: [9, 16], h: [8, 19], neon: 0.4, styles: [3, 3, 4, 4, 2, 1] },
  dome: { name: "Big Egg Dome", jp: "ビッグエッグ", color: "#4a5a7a", lot: [20, 30], h: [6, 10], neon: 0.1, styles: [3] },
  palace: { name: "Palace Gardens", jp: "皇居", color: "#2a5a3a", park: true, lot: [20, 30], h: [4, 8], neon: 0, styles: [0] },
  marunouchi: { name: "Marunouchi", jp: "丸の内", color: "#4a5a70", lot: [30, 44], h: [45, 140], neon: 0.2, styles: [0, 5, 0, 4, 5, 0] },
  ginza: { name: "Ginza", jp: "銀座", color: "#7a6a4a", lot: [14, 24], h: [22, 48], neon: 0.85, styles: [4, 2, 0, 2, 4, 1] },
  shibuya: { name: "Shibuya", jp: "渋谷", color: "#a04a6a", lot: [16, 30], h: [22, 85], neon: 0.9, styles: [0, 2, 2, 5, 1, 4] },
  yoyogi: { name: "Yoyogi Park", jp: "代々木公園", color: "#2f6a3a", park: true, lot: [20, 30], h: [4, 8], neon: 0, styles: [0] },
  harajuku: { name: "Harajuku", jp: "原宿", color: "#c06a9a", lot: [10, 18], h: [9, 26], neon: 0.6, styles: [3, 2, 4, 1, 4, 3] },
  roppongi: { name: "Roppongi", jp: "六本木", color: "#5a3a7a", lot: [18, 32], h: [30, 160], neon: 0.7, styles: [0, 5, 0, 5, 2, 4] },
  shiba: { name: "Shiba Park", jp: "芝公園", color: "#2f6a3a", park: true, lot: [20, 30], h: [4, 8], neon: 0, styles: [0] },
  shiodome: { name: "Shiodome", jp: "汐留", color: "#3a5a80", lot: [30, 45], h: [60, 190], neon: 0.25, styles: [0, 5, 0, 5, 0, 4] },
  tsukiji: { name: "Tsukiji Market", jp: "築地", color: "#5a6a6a", lot: [28, 44], h: [7, 13], neon: 0.15, styles: [4, 4, 2] },
  sumida: { name: "Sumida", jp: "墨田", color: "#4a5a4a", lot: [12, 22], h: [14, 48], neon: 0.2, styles: [1, 3, 2, 1, 4, 0] },
  port: { name: "Tokyo Port", jp: "東京港", color: "#5a5a3a", lot: [30, 48], h: [8, 16], neon: 0.05, styles: [4, 2] },
  odaiba: { name: "Odaiba", jp: "お台場", color: "#2a7a8a", lot: [22, 38], h: [14, 50], neon: 0.5, styles: [0, 4, 5, 0] },
};

const RECTS: [DKind, number, number, number, number][] = [
  ["shinjuku", 2, 5, 3, 6], ["ikebukuro", 5, 8, 0, 2], ["akiba", 9, 12, 1, 3], ["ueno", 12, 13, 0, 0],
  ["asakusa", 13, 14, 1, 3], ["dome", 8, 8, 3, 3], ["palace", 8, 10, 5, 7], ["marunouchi", 11, 13, 4, 6],
  ["ginza", 11, 13, 7, 9], ["shibuya", 2, 5, 8, 11], ["yoyogi", 0, 1, 7, 9], ["harajuku", 0, 1, 10, 11],
  ["roppongi", 6, 8, 9, 11], ["shiba", 9, 9, 11, 12], ["shiodome", 10, 13, 10, 12], ["tsukiji", 12, 13, 13, 14],
  ["sumida", 16, 19, 0, 11], ["port", 16, 19, 12, 15], ["odaiba", 7, 12, 18, 19],
];
export function districtAt(i: number, j: number): DKind {
  let d: DKind = "resi";
  for (const [k, i0, i1, j0, j1] of RECTS) if (i >= i0 && i <= i1 && j >= j0 && j <= j1) d = k;
  return d;
}
export function districtAtXZ(x: number, z: number): DKind {
  return districtAt(cellOfX(x), cellOfZ(z));
}

// ---------- Weapons ----------
export interface WeaponDef {
  id: string; name: string; slot: number; type: "melee" | "gun" | "thrown" | "launcher";
  dmg: number; rate: number; mag: number; reserve: number; spread: number; range: number; auto: boolean;
  pellets: number; recoil: number; reload: number; snd: string; zoom: number; price: number; ammoPrice: number;
  color: string; twoHand: boolean; desc: string;
}
export const WEAPONS: WeaponDef[] = [
  { id: "fist", name: "Fists", slot: 0, type: "melee", dmg: 14, rate: 2.4, mag: 0, reserve: 0, spread: 0, range: 1.9, auto: true, pellets: 1, recoil: 0, reload: 0, snd: "punch", zoom: 1, price: 0, ammoPrice: 0, color: "#ddb", twoHand: false, desc: "Bare knuckles." },
  { id: "katana", name: "Katana", slot: 1, type: "melee", dmg: 48, rate: 1.7, mag: 0, reserve: 0, spread: 0, range: 2.5, auto: true, pellets: 1, recoil: 0, reload: 0, snd: "slash", zoom: 1, price: 1800, ammoPrice: 0, color: "#cfd8e0", twoHand: false, desc: "Folded steel. Quiet and brutal." },
  { id: "pistol", name: "Sparrow .9", slot: 2, type: "gun", dmg: 26, rate: 4.2, mag: 15, reserve: 120, spread: 0.012, range: 90, auto: false, pellets: 1, recoil: 0.018, reload: 1.3, snd: "pistol", zoom: 1.25, price: 600, ammoPrice: 80, color: "#333", twoHand: false, desc: "Reliable sidearm." },
  { id: "smg", name: "Hornet SMG", slot: 3, type: "gun", dmg: 16, rate: 13, mag: 30, reserve: 240, spread: 0.032, range: 70, auto: true, pellets: 1, recoil: 0.012, reload: 1.6, snd: "smg", zoom: 1.25, price: 2400, ammoPrice: 120, color: "#2a2a30", twoHand: true, desc: "Fast, loud, close-quarters." },
  { id: "shotgun", name: "Boar 12G", slot: 4, type: "gun", dmg: 12, rate: 1.3, mag: 6, reserve: 48, spread: 0.075, range: 40, auto: false, pellets: 9, recoil: 0.07, reload: 2.2, snd: "shotgun", zoom: 1.2, price: 3200, ammoPrice: 150, color: "#4a3a2a", twoHand: true, desc: "Devastating at close range." },
  { id: "rifle", name: "Tengu AR-7", slot: 5, type: "gun", dmg: 24, rate: 9, mag: 30, reserve: 300, spread: 0.016, range: 140, auto: true, pellets: 1, recoil: 0.016, reload: 1.9, snd: "rifle", zoom: 1.5, price: 5500, ammoPrice: 200, color: "#2f3a2f", twoHand: true, desc: "Balanced assault rifle." },
  { id: "sniper", name: "Heron .338", slot: 6, type: "gun", dmg: 130, rate: 0.9, mag: 5, reserve: 40, spread: 0.0015, range: 600, auto: false, pellets: 1, recoil: 0.08, reload: 2.6, snd: "sniper", zoom: 4.5, price: 9000, ammoPrice: 400, color: "#222", twoHand: true, desc: "Long-range precision." },
  { id: "grenade", name: "Frag Grenade", slot: 7, type: "thrown", dmg: 220, rate: 1, mag: 0, reserve: 5, spread: 0, range: 30, auto: false, pellets: 1, recoil: 0, reload: 0, snd: "throw", zoom: 1.2, price: 800, ammoPrice: 800, color: "#3a5a2a", twoHand: false, desc: "Timed fragmentation." },
  { id: "rpg", name: "Thunder Launcher", slot: 8, type: "launcher", dmg: 400, rate: 0.4, mag: 1, reserve: 5, spread: 0, range: 300, auto: false, pellets: 1, recoil: 0.1, reload: 2.5, snd: "rpg", zoom: 1.4, price: 14000, ammoPrice: 1500, color: "#4a4a3a", twoHand: true, desc: "Rocket-propelled demolition." },
  { id: "bat", name: "Steel Bat", slot: 1, type: "melee", dmg: 28, rate: 1.9, mag: 0, reserve: 0, spread: 0, range: 2.2, auto: true, pellets: 1, recoil: 0, reload: 0, snd: "punch", zoom: 1, price: 400, ammoPrice: 0, color: "#888", twoHand: false, desc: "Heavy swing. Good for crowds." },
  { id: "revolver", name: "Viper .357", slot: 2, type: "gun", dmg: 42, rate: 2.2, mag: 6, reserve: 60, spread: 0.008, range: 100, auto: false, pellets: 1, recoil: 0.04, reload: 1.8, snd: "pistol", zoom: 1.3, price: 1200, ammoPrice: 100, color: "#444", twoHand: false, desc: "High damage per shot." },
  { id: "uzi", name: "Wasp Micro", slot: 3, type: "gun", dmg: 12, rate: 16, mag: 25, reserve: 200, spread: 0.045, range: 55, auto: true, pellets: 1, recoil: 0.015, reload: 1.4, snd: "smg", zoom: 1.2, price: 2800, ammoPrice: 140, color: "#1a1a1a", twoHand: true, desc: "Extremely fast, very inaccurate." },
  { id: "lmg", name: "Oni LMG", slot: 5, type: "gun", dmg: 22, rate: 8, mag: 75, reserve: 300, spread: 0.022, range: 120, auto: true, pellets: 1, recoil: 0.02, reload: 3.2, snd: "rifle", zoom: 1.4, price: 7500, ammoPrice: 280, color: "#2a2a22", twoHand: true, desc: "Sustained fire power." },
  { id: "crossbow", name: "Silent Bow", slot: 6, type: "gun", dmg: 70, rate: 0.7, mag: 1, reserve: 20, spread: 0.001, range: 200, auto: false, pellets: 1, recoil: 0.02, reload: 1.5, snd: "sniper", zoom: 2.5, price: 4200, ammoPrice: 60, color: "#5a3a2a", twoHand: true, desc: "Quiet and deadly." },
  // New weapons with distinct properties
  { id: "taser", name: "Stun Gun", slot: 9, type: "gun", dmg: 8, rate: 3, mag: 20, reserve: 100, spread: 0.05, range: 20, auto: true, pellets: 1, recoil: 0.03, reload: 1.5, snd: "buzz", zoom: 1, price: 1500, ammoPrice: 50, color: "#ffd700", twoHand: false, desc: "Fires electrical bursts that stun targets briefly without killing." },
  { id: "flare", name: "Signal Flare", slot: 10, type: "thrown", dmg: 0, rate: 0.5, mag: 0, reserve: 3, spread: 0, range: 50, auto: false, pellets: 1, recoil: 0, reload: 0, snd: "throw", zoom: 1, price: 200, ammoPrice: 0, color: "#ffa500", twoHand: false, desc: "Calls police to your position. No damage, but attracts attention." },
  { id: "knuckle", name: "Brass Knuckles", slot: 1, type: "melee", dmg: 35, rate: 2.1, mag: 0, reserve: 0, spread: 0, range: 1.6, auto: true, pellets: 1, recoil: 0.5, reload: 0, snd: "punch", zoom: 1, price: 800, ammoPrice: 0, color: "#b8860b", twoHand: false, desc: "Powerful punches with knockdown effect." },
  { id: "pipe", name: "Lead Pipe", slot: 1, type: "melee", dmg: 30, rate: 2.0, mag: 0, reserve: 0, spread: 0, range: 2.0, auto: true, pellets: 1, recoil: 0.3, reload: 0, snd: "slash", zoom: 1, price: 600, ammoPrice: 0, color: "#5d4037", twoHand: false, desc: "Crushing blows, chance to stun." },
  { id: "flaregun", name: "Flare Gun", slot: 9, type: "gun", dmg: 15, rate: 2, mag: 3, reserve: 15, spread: 0.1, range: 80, auto: false, pellets: 1, recoil: 0.05, reload: 2, snd: "bang", zoom: 1.25, price: 2200, ammoPrice: 100, color: "#ff6b6b", twoHand: false, desc: "Fires explosive flares that set targets alight." },
  { id: "teargas", name: "Tear Gas", slot: 11, type: "thrown", dmg: 0, rate: 0.3, mag: 0, reserve: 2, spread: 0.1, range: 30, auto: false, pellets: 1, recoil: 0.02, reload: 0, snd: "throw", zoom: 1, price: 500, ammoPrice: 0, color: "#4a7c59", twoHand: false, desc: "Blinds and disorients all nearby peds/vehicles." },
];
export const WEAPON_BY_ID: Record<string, WeaponDef> = Object.fromEntries(WEAPONS.map((w) => [w.id, w]));

// ---------- Vehicles ----------
export type VKind = "car" | "bike" | "heli" | "boat";
export interface VehicleDef {
  id: string; name: string; kind: VKind; model: string; w: number; l: number; h: number; mass: number;
  maxSpeed: number; accel: number; brake: number; grip: number; steer: number; hp: number; colors: string[];
  price?: number; seats: number;
}
const palette = ["#d9d9de", "#1b1b20", "#b8121b", "#1c4fa8", "#e8b923", "#2e7d4f", "#8a8f99", "#f2f2f2", "#e46d1c", "#6b2fa0"];
export const VEHICLES: Record<string, VehicleDef> = {
  kei: { id: "kei", name: "Hoshi Kei", kind: "car", model: "kei", w: 1.48, l: 3.4, h: 1.6, mass: 850, maxSpeed: 31, accel: 9, brake: 24, grip: 7, steer: 0.6, hp: 700, colors: palette, seats: 2 },
  sedan: { id: "sedan", name: "Sakura LX", kind: "car", model: "sedan", w: 1.8, l: 4.5, h: 1.45, mass: 1400, maxSpeed: 42, accel: 11, brake: 28, grip: 7, steer: 0.55, hp: 1000, colors: palette, seats: 4 },
  taxi: { id: "taxi", name: "Tokyo Cab", kind: "car", model: "taxi", w: 1.75, l: 4.5, h: 1.6, mass: 1400, maxSpeed: 40, accel: 10.5, brake: 28, grip: 7, steer: 0.55, hp: 1000, colors: ["#f0c020"], seats: 4 },
  sport: { id: "sport", name: "Kaze GT", kind: "car", model: "sport", w: 1.9, l: 4.4, h: 1.2, mass: 1300, maxSpeed: 62, accel: 17, brake: 34, grip: 8.5, steer: 0.6, hp: 900, colors: palette, price: 45000, seats: 2 },
  super: { id: "super", name: "Raijin R", kind: "car", model: "super", w: 2.0, l: 4.5, h: 1.1, mass: 1450, maxSpeed: 78, accel: 22, brake: 38, grip: 9.5, steer: 0.62, hp: 850, colors: ["#e4002b", "#101010", "#f5c400", "#e8e8ec", "#1488ff"], price: 120000, seats: 2 },
  suv: { id: "suv", name: "Daimyo SUV", kind: "car", model: "suv", w: 1.95, l: 4.8, h: 1.8, mass: 2200, maxSpeed: 46, accel: 11, brake: 26, grip: 6.5, steer: 0.5, hp: 1400, colors: palette, seats: 4 },
  van: { id: "van", name: "Hakobi Van", kind: "car", model: "van", w: 1.9, l: 5.0, h: 2.2, mass: 2400, maxSpeed: 36, accel: 8, brake: 22, grip: 6, steer: 0.5, hp: 1300, colors: palette, seats: 3 },
  truck: { id: "truck", name: "Kei Box Truck", kind: "car", model: "truck", w: 2.3, l: 7.2, h: 3.2, mass: 5200, maxSpeed: 30, accel: 6, brake: 20, grip: 5, steer: 0.42, hp: 2200, colors: ["#e8e8e8", "#2a60a8", "#c93a2a"], seats: 2 },
  bus: { id: "bus", name: "Toei City Bus", kind: "car", model: "bus", w: 2.5, l: 11, h: 3.3, mass: 9500, maxSpeed: 26, accel: 4.5, brake: 16, grip: 4.5, steer: 0.36, hp: 3500, colors: ["#2f8a4a", "#e8e8e8"], seats: 4 },
  police: { id: "police", name: "Metro Patrol", kind: "car", model: "police", w: 1.85, l: 4.6, h: 1.5, mass: 1500, maxSpeed: 52, accel: 15, brake: 32, grip: 8, steer: 0.58, hp: 1200, colors: ["#f4f4f4"], seats: 2 },
  swat: { id: "swat", name: "SAT Armored Van", kind: "car", model: "swat", w: 2.1, l: 5.4, h: 2.3, mass: 4500, maxSpeed: 42, accel: 10, brake: 26, grip: 7, steer: 0.5, hp: 3200, colors: ["#1c2230"], seats: 4 },
  scooter: { id: "scooter", name: "Pico Scooter", kind: "bike", model: "scooter", w: 0.7, l: 1.8, h: 1.3, mass: 120, maxSpeed: 26, accel: 8, brake: 20, grip: 10, steer: 0.7, hp: 300, colors: ["#e8e8e8", "#c0282d", "#2a6ac8", "#f2c200"], seats: 1 },
  bike: { id: "bike", name: "Ryu 900", kind: "bike", model: "bike", w: 0.75, l: 2.1, h: 1.3, mass: 220, maxSpeed: 68, accel: 21, brake: 30, grip: 10, steer: 0.7, hp: 400, colors: ["#e4002b", "#101010", "#1488ff", "#f5c400"], price: 22000, seats: 1 },
  heli: { id: "heli", name: "Tombo Heli", kind: "heli", model: "heli", w: 2.4, l: 8, h: 3, mass: 1600, maxSpeed: 58, accel: 14, brake: 14, grip: 2, steer: 1.2, hp: 1200, colors: ["#202428", "#d9d9de", "#c0282d"], seats: 2 },
  pheli: { id: "pheli", name: "Metro Air-1", kind: "heli", model: "pheli", w: 2.4, l: 8, h: 3, mass: 1600, maxSpeed: 52, accel: 12, brake: 14, grip: 2, steer: 1.2, hp: 1500, colors: ["#f4f4f4"], seats: 2 },
  boat: { id: "boat", name: "Umi Speedboat", kind: "boat", model: "boat", w: 2.2, l: 6, h: 1.6, mass: 1200, maxSpeed: 38, accel: 9, brake: 9, grip: 1.4, steer: 0.5, hp: 800, colors: ["#f2f2f2", "#1c4fa8", "#c0282d"], price: 30000, seats: 3 },
};
export const TRAFFIC_MIX: [string, number][] = [
  ["kei", 22], ["sedan", 28], ["taxi", 14], ["suv", 8], ["van", 8], ["truck", 5], ["bus", 4], ["sport", 4], ["scooter", 5], ["bike", 2],
];

// ---------- Characters ----------
export interface CharDef {
  id: string; name: string; short: string; role: string; color: string; skin: string; hair: string;
  top: string; bottom: string; jacket: string | null; ability: string; abilityDesc: string; bio: string; build: number; female: boolean;
}
export const CHARACTERS: CharDef[] = [
  { id: "ren", name: "Ren Takahashi", short: "Ren", role: "The Outsider · Driver", color: "#ff8a1f", skin: "#e0b48f", hair: "#16161a", top: "#e9e9ee", bottom: "#1f2a3c", jacket: "#c8341f", ability: "Slipstream", abilityDesc: "Time slows while driving. Grip and handling are boosted.", bio: "A calm, observant loner who learned to drive on the Gunma passes. His detective father died accused of corruption.", build: 1, female: false },
  { id: "goro", name: "Goro Mizuno", short: "Goro", role: "The Enforcer", color: "#2d8cff", skin: "#d6a67f", hair: "#222", top: "#10131a", bottom: "#1a1c22", jacket: "#2b2f3a", ability: "Berserk", abilityDesc: "Take 75% less damage and hit three times as hard.", bio: "Disciplined, loyal and explosive when pushed. Works for Madame Kuroi because she promised to help find his sister Emi.", build: 1.3, female: false },
  { id: "mika", name: "Mika Kurosawa", short: "Mika", role: "The Ghost · Hacker & Marksman", color: "#c84bff", skin: "#f0c8a8", hair: "#8a2be2", top: "#202030", bottom: "#2c2c3c", jacket: "#5a1fa0", ability: "Deadeye", abilityDesc: "Slow motion while aiming with steady, accurate fire.", bio: "Cybersecurity specialist with a dry tongue and few friends. Her father vanished after she found a ghost account in his company.", build: 0.88, female: true },
];

// ---------- Radio ----------
export interface Station { id: string; name: string; freq: string; color: string; genre: string }
export const STATIONS: Station[] = [
  { id: "citypop", name: "Midnight City Pop", freq: "88.1", color: "#ff77b8", genre: "City Pop" },
  { id: "synth", name: "Neon Drive FM", freq: "91.5", color: "#38e1ff", genre: "Synthwave" },
  { id: "lofi", name: "Shibuya Lo-Fi", freq: "76.4", color: "#ffd27a", genre: "Lo-Fi Beats" },
  { id: "techno", name: "Bay Area Techno", freq: "103.3", color: "#7dff6a", genre: "Techno" },
  { id: "rock", name: "Tokyo Riot Radio", freq: "98.7", color: "#ff4a3a", genre: "J-Punk" },
];

export const SIGN_WORDS: [string, string][] = [
  ["ラーメン", "RAMEN"], ["居酒屋", "IZAKAYA"], ["カラオケ", "KARAOKE"], ["パチンコ", "PACHINKO"], ["ゲーム", "GAME"], ["薬局", "PHARMACY"],
  ["焼肉", "YAKINIKU"], ["寿司", "SUSHI"], ["喫茶", "CAFE"], ["電気", "DENKI"], ["麻雀", "MAHJONG"], ["ホテル", "HOTEL"], ["バー", "BAR"], ["24時間", "24H"],
  ["漫画", "MANGA"], ["東京", "TOKYO"], ["夜景", "NIGHT"], ["酒", "SAKE"], ["とんかつ", "TONKATSU"], ["うどん", "UDON"], ["書店", "BOOKS"], ["銀行", "BANK"],
];

// ---------- Rendering quality presets (single source of truth for every visual toggle) ----------
export type QualityLevel = "low" | "medium" | "high";
export interface QualityPreset {
  texRes: number;          // procedural texture resolution cap (px)
  antiTiling: boolean;     // stochastic anti-tiling lookups on ground / roof / metal materials
  wetFX: boolean;          // puddles, damp sheen and rain ripples on roads
  detail: 0 | 1 | 2;       // street-level props: 0 none · 1 core (curbs, AC units, bollards, pipes) · 2 full (ledges, railings, awnings…)
  shadowMap: number; shadowRadius: number; shadowType: "pcf" | "vsm"; shadowRange: number;
  pixelRatio: number; msaa: number;
  ssao: boolean; ssaoStrength: number; volSteps: number; lightShafts: boolean;
  bloom: boolean; bloomStrength: number; bloomThreshold: number; bloomRadius: number;
  reflections: boolean; reflectScale: number; reflectSkip: number;
  envSize: number; envInterval: number; // PMREM probe cube size + refresh period (s)
  sharpen: number; grain: number; vignette: number; chroma: number;
}
export const QUALITY: Record<QualityLevel, QualityPreset> = {
  low:    { texRes: 256, antiTiling: false, wetFX: false, detail: 0, shadowMap: 1024, shadowRadius: 1, shadowType: "pcf", shadowRange: 70, pixelRatio: 1, msaa: 0, ssao: false, ssaoStrength: 0, volSteps: 0, lightShafts: false, bloom: false, bloomStrength: 0, bloomThreshold: 1.2, bloomRadius: 0.3, reflections: false, reflectScale: 0.3, reflectSkip: 3, envSize: 128, envInterval: 40, sharpen: 0, grain: 0, vignette: 0.15, chroma: 0 },
  medium: { texRes: 512, antiTiling: true, wetFX: true, detail: 1, shadowMap: 2048, shadowRadius: 2, shadowType: "pcf", shadowRange: 70, pixelRatio: 1.5, msaa: 2, ssao: true, ssaoStrength: 0.8, volSteps: 12, lightShafts: true, bloom: true, bloomStrength: 0.3, bloomThreshold: 1.1, bloomRadius: 0.4, reflections: true, reflectScale: 0.4, reflectSkip: 2, envSize: 192, envInterval: 30, sharpen: 0.16, grain: 0.014, vignette: 0.2, chroma: 0.002 },
  high:   { texRes: 512, antiTiling: true, wetFX: true, detail: 2, shadowMap: 4096, shadowRadius: 4, shadowType: "vsm", shadowRange: 60, pixelRatio: 2, msaa: 4, ssao: true, ssaoStrength: 1, volSteps: 20, lightShafts: true, bloom: true, bloomStrength: 0.34, bloomThreshold: 1.1, bloomRadius: 0.45, reflections: true, reflectScale: 0.6, reflectSkip: 1, envSize: 256, envInterval: 20, sharpen: 0.2, grain: 0.016, vignette: 0.22, chroma: 0.003 },
};
