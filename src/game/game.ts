import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { CHARACTERS, DISTRICTS, STATIONS, VEHICLES, WEAPONS, WEAPON_BY_ID, districtAtXZ, WATER_Y } from "./config";
import { World } from "./world";
import { Environment } from "./environment";
import { GameAudio } from "./audio";
import { Particles, SkidMarks, Tracers } from "./effects";
import { Ped, Vehicle } from "./entities";
import { Human, bodyMat } from "./models";
import { preloadCharacters, heroModel } from "./characters";
import { store, settings, saveSettings } from "./store";
import { clamp, damp, lerp, wrapPi, rand, fmtMoney, pick } from "./util";
import { spawnPed, removePed, spawnVehicle, removeVehicle, updatePeds, updateTraffic, updatePolice, pedPhysics, makeCivOutfit, makeGangOutfit } from "./ai";
import { damagePed, explode, fireGun, hitscan, killPed, loudness, startMelee, throwGrenade, updateMelee, updatePickups, updateProjectiles, dropPickup } from "./combat";
import { Story } from "./story/story";
import { MissionSystem } from "./missions";
import { DepthFXPass, GradePass } from "./post";
import { QUALITY } from "./config";
import { PlanarReflections } from "./reflect";

const ZERO = new THREE.Vector3();
const CHEATS: Record<string, string> = { armory: "armory", lawyer: "lawyer", wanted: "wanted", heli: "heli", fastcar: "fastcar", money: "money", night: "night", sunny: "sunny", rain: "rain", bike: "bike", boat: "boat", tank: "tank", health: "health", super: "super" };

const HERO_HP = 600;
const LOADOUT = ["pistol", "sniper", "rpg"];
export class Game {
  zoomK = 1;
  canvas!: HTMLCanvasElement;
  renderer!: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(68, 1, 0.4, 9000);
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  fxPass: DepthFXPass | null = null; gradePass: GradePass | null = null; reflect!: PlanarReflections; hideList: THREE.Object3D[] = [];
  autoQ = true; fpsT = 0; fpsN = 0; fpsWarm = 0; hudFps = 0; hudFpsAcc = 0; hudFpsN = 0; ambAcc = 0; petalAcc = 0; ventAcc = 0; flyAcc = 0; vents: { x: number; z: number }[] = [];
  env!: Environment;
  world!: World;
  audio = new GameAudio();
  settings = settings;
  fx!: { smoke: Particles; fire: Particles; tracers: Tracers; skid: SkidMarks };
  missions!: MissionSystem; story!: Story;
  peds: Ped[] = [];
  vehicles: Vehicle[] = [];
  pickups: any[] = [];
  projectiles: any[] = [];
  chars: Ped[] = [];
  player!: Ped;
  time = 0; timeScale = 1; mode: "loading" | "title" | "play" = "loading";
  cash = 3200;
  stats: Record<string, number> = { kills: 0, civKills: 0, copKills: 0, distance: 0, stunts: 0, packages: 0, missions: 0, playTime: 0, crimes: 0, maxWanted: 0, deaths: 0, busted: 0 };
  // wanted
  wanted = 0; evadeT = 0; copSees = false; searching = false; lastKnown = { x: 0, z: 0 }; bustT = 0; policeSpawnT = 0; pedSpawnT = 0; carSpawnT = 0;
  pendingCrime = 0; pendingT = 0; wantedFlash = 0;
  // input
  keys = new Set<string>(); pressed = new Set<string>(); mouse = [false, false, false]; mouseDX = 0; mouseDY = 0; wheel = 0; mousePressed = [false, false, false];
  locked = false; noLock = false; paused = false;
  cheatBuf = "";
  // camera
  camYaw = 0; camPitch = 0.25; camDist = 4.2; camShake = 0; camKick = 0; camMode = 0; lastMouseT = 0; camBehind = true; fovCur = 68; camTitleT = 0;
  aimLock: Ped | null = null; aimLockHead = false; lockDrag = 0; lockWait = 0;
  aiming = false; aimPoint = new THREE.Vector3(); hitMarker = 0; damageFlash = 0;
  // ability
  ability = 0; abilityActive = false;
  // hud
  notices: any[] = []; noticeId = 1; subtitle: any = null; subT = 0; hudT = 0; prompt = ""; banner: any = null; bannerT = 0;
  radioIdx = -1; nowPlaying = ""; fade = 0; fadeTarget = 0; fadeCb: (() => void) | null = null; deadT = 0; wheelMode: "none" | "weapon" | "char" = "none"; wheelSel = -1;
  minimap: HTMLCanvasElement | null = null; bigmap: HTMLCanvasElement | null = null;
  waypoint: { x: number; z: number } | null = null;
  markerPool: THREE.Mesh[] = []; markers: any[] = [];
  vendingCd = 0; lastDistrict = ""; districtT = 0; skidAcc = 0; flashT = 0;
  lampFlashI = 0; focusFx = 0; rageFx = 0;
  engineOn = false; tmpV = new THREE.Vector3();
  lookBack = false; carCamYawLag = 0;
  moveSpeedAvg = 0; rollCd = 0; fireHeld = false;
  initialized = false;

  // ------------------------------------------------------------ INIT
  async init(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer = renderer;
    this.detectDevice();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
    this.env = new Environment(this.scene, this.camera, renderer);
    this.env.thunderCb = () => this.audio.play("thunder");
    this.world = new World();
    this.scene.add(this.world.root);
    this.fx = { smoke: new Particles(1400, false), fire: new Particles(1000, true), tracers: new Tracers(), skid: new SkidMarks() };
    this.scene.add(this.fx.smoke.points, this.fx.fire.points, this.fx.tracers.lines, this.fx.skid.mesh);
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.bindInput();
    store.set({ loadMsg: "Generating Tokyo…", loadPct: 0.02 });
    await this.world.build((p, m) => store.set({ loadPct: p, loadMsg: m }));
    this.missions = new MissionSystem(this);
    this.story = new Story(this); this.story.attach();
    this.makeMarkers();
    this.hideList = [this.fx.smoke.points, this.fx.fire.points, this.fx.tracers.lines, this.fx.skid.mesh, this.env.rain, ...this.markerPool];
    this.reflect = new PlanarReflections(this.scene, this.world.waterMesh, this.world.waterNormal, this.hideList);
    this.buildVents();
    this.applyQuality();
    this.audio.onTrack = (s) => { this.nowPlaying = s; };
    // characters
    store.set({ loadMsg: "Loading people…", loadPct: 0.9 });
    await preloadCharacters((k) => store.set({ loadPct: 0.9 + k * 0.1 }));
    Human.viewer = this.camera.position;
    this.spawnCharacters();
    this.env.refreshEnv();
    this.setupTitleCamera();
    this.mode = "title";
    this.initialized = true;
    store.set({ screen: "title", loadPct: 1 });
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
    if (this.reflect) { const pr = this.renderer.getPixelRatio(); this.reflect.resize(w * pr, h * pr); }
  }
  // adaptive quality state
  private deviceScore = 1; // 0=low, 1=mid, 2=high
  private targetFps = 30;
  private degradeLevel = 0; // 0=none ... higher = more aggressive cuts
  private lastDegradeT = 0;

  /** Detect device capability at startup and set initial quality */
  detectDevice() {
    let score = 1;
    const ua = navigator.userAgent || "";
    const isMobile = /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || (navigator.maxTouchPoints > 1 && window.innerWidth < 1200);
    const cores = navigator.hardwareConcurrency || 4;
    const mem = (navigator as any).deviceMemory || 4;
    const dpr = window.devicePixelRatio || 1;
    if (isMobile) score -= 0.8;
    if (cores <= 4) score -= 0.4;
    if (mem <= 4) score -= 0.4;
    if (dpr > 2) score -= 0.3;
    if (window.innerWidth * window.innerHeight > 1920 * 1080) score -= 0.2;
    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
      if (/swiftshader|llvmpipe|software|basic render|intel/i.test(name)) score -= 0.7;
      if (/nvidia|radeon|apple/i.test(name) && !/mobile|intel/i.test(name)) score += 0.4;
    } catch {}
    this.deviceScore = Math.max(0, Math.min(2, score));
    if (settings.autoOptimize) {
      if (this.deviceScore < 0.6) {
        settings.quality = "low";
        settings.shadows = false; settings.bloom = false; settings.ssao = false; settings.reflections = false;
        settings.drawDist = 0.6; settings.traffic = 0.4; settings.peds = 0.4;
      } else if (this.deviceScore < 1.3) {
        settings.quality = "medium";
        settings.ssao = false; settings.reflections = false;
        settings.drawDist = 0.8; settings.traffic = 0.7; settings.peds = 0.7;
      }
      saveSettings();
    }
  }

  /** software rasteriser (SwiftShader / llvmpipe) detection → clamp MSAA + reflection cost so it never exhausts memory */
  get software(): boolean {
    if (this._sw !== null) return this._sw;
    try { const gl = this.renderer.getContext() as WebGL2RenderingContext, ext = gl.getExtension("WEBGL_debug_renderer_info"); const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ""; this._sw = /swiftshader|llvmpipe|software|basic render/i.test(name); } catch { this._sw = false; }
    return this._sw!;
  }
  private _sw: boolean | null = null;

  applyQuality() {
    const level = settings.quality, Q = QUALITY[level], sw = this.software;
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.pixelRatio));
    const pr = this.renderer.getPixelRatio();
    // ---- shadows: tight player-centred frustum, soft VSM on High / filtered PCF on Medium, bias tuned per type ----
    const wantShadow = settings.shadows && level !== "low";
    this.renderer.shadowMap.enabled = wantShadow;
    const type = Q.shadowType === "vsm" ? THREE.VSMShadowMap : THREE.PCFShadowMap;
    if (this.renderer.shadowMap.type !== type) {
      this.renderer.shadowMap.type = type;
      this.scene.traverse((o: any) => { const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x: any) => { x.needsUpdate = true; }); });
    }
    this.env.sun.castShadow = wantShadow;
    this.env.applyShadowQuality(level, sw);
    if (this.env.sun.shadow.map) { this.env.sun.shadow.map.dispose(); (this.env.sun.shadow as any).map = null; }
    this.env.setQuality(settings.drawDist);
    // ---- post chain: scene → SSAO + volumetric fog + shafts → selective bloom → ACES tonemap → grade/sharpen ----
    if (this.composer) { this.composer.dispose(); this.composer = null; this.fxPass = null; this.gradePass = null; this.bloom = null; }
    if (level !== "low") {
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: sw ? Math.min(2, Q.msaa) : Q.msaa });
      rt.depthTexture = new THREE.DepthTexture(w, h);
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.fxPass = new DepthFXPass(this.camera);
      this.fxPass.material.uniforms.volSteps.value = Q.volSteps;
      this.fxPass.material.uniforms.aoStrength.value = settings.ssao && Q.ssao ? Q.ssaoStrength : 0;
      this.composer.addPass(this.fxPass);
      if (settings.bloom && Q.bloom) { this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), Q.bloomStrength, Q.bloomRadius, Q.bloomThreshold); this.composer.addPass(this.bloom); }
      this.composer.addPass(new OutputPass());
      this.gradePass = new GradePass(); this.composer.addPass(this.gradePass);
      this.composer.setSize(w, h);
    }
    // ---- planar reflections (sea + wet asphalt) ----
    if (this.reflect) {
      if (level === "low" || !settings.reflections) { this.reflect.dispose(); this.reflect.setEnabled(false); }
      else this.reflect.build(w * pr * (sw ? 0.6 : 1), h * pr * (sw ? 0.6 : 1), level);
    }
    this.env.fxActive = !!this.composer;
    this.renderer.toneMappingExposure = 1;
    this.resize();
    this.env.refreshEnv();
    this.audio.setVolumes(settings.master, settings.music, settings.sfx);
    saveSettings();
  }

  // ------------------------------------------------------------ CHARACTERS / SPAWN
  spawnCharacters() {
    this.chars = CHARACTERS.map((c, i) => {
      const p = new Ped({ style: "hero", skin: c.skin, hair: c.hair, top: c.top, bottom: c.bottom, jacket: c.jacket, female: c.female, build: c.build, hairStyle: i === 2 ? 1 : i === 1 ? 3 : 0, model: heroModel(i) }, "char");
      p.charId = c.id; p.maxHp = HERO_HP; p.hp = HERO_HP; p.name = c.short; p.walkSpeed = 1.4;
      p.giveWeapon("fist");
      this.ensureLoadout(p);
      this.scene.add(p.group); this.peds.push(p);
      const home = this.world.places.find((pl) => pl.id === "safe_" + c.id)!;
      p.x = home.x; p.z = home.z; p.y = this.world.groundAt(home.x, home.z, 3);
      p.selectWeapon("pistol"); p.syncGun();
      const nn = this.world.nearestNode(p.x, p.z); const rx = nn.x - p.x, rz = nn.z - p.z;
      p.yaw = Math.atan2(rz, -rx) + (i === 1 ? Math.PI : 0); p.syncTransform();
      return p;
    });
    this.player = this.chars[0];
    this.player.kind = "player";
  }

  /** pistol, sniper and RPG are always carried, with ammo topped up */
  ensureLoadout(p: Ped) {
    for (const id of LOADOUT) {
      const def = WEAPON_BY_ID[id];
      let s = p.weapons.find((w) => w.id === id);
      if (!s) { const held = p.weapon; s = p.giveWeapon(id, def.mag + def.reserve); if (held) p.cur = p.weapons.indexOf(held); }
      if (s.res < def.reserve) s.res = def.reserve;
    }
  }
  /** mouse wheel: step through the three carried weapons */
  cycleLoadout(dir: number) {
    const p = this.player;
    const i = LOADOUT.indexOf(p.weapon?.id ?? "");
    p.selectWeapon(LOADOUT[i < 0 ? 0 : (i + (dir > 0 ? 1 : LOADOUT.length - 1)) % LOADOUT.length]);
    this.audio.play("ui");
  }

  setupTitleCamera() {
    this.camTitleT = 0;
    this.env.setHour(19.2);
    this.env.weather = "clear"; this.env.weatherTarget = "clear";
  }

  startGame(cont: boolean) {
    this.audio.init();
    this.audio.setVolumes(settings.master, settings.music, settings.sfx);
    const loaded = cont && this.loadSave();
    if (loaded) { /* loaded */ }
    else {
      this.story.reset();
      this.cash = 3200; this.stats = { ...this.stats, kills: 0 };
      this.chars.forEach((c, i) => { const home = this.world.places.find((pl) => pl.id === "safe_" + CHARACTERS[i].id)!; c.x = home.x + 1.5; c.z = home.z + 1.5; c.hp = c.maxHp; c.armor = 0; c.dead = false; c.vehicle = null; c.y = this.world.groundAt(c.x, c.z, 3); });
      this.switchChar("ren", true);
      const p = this.player; p.hp = p.maxHp; p.armor = 0;
      this.env.setHour(19.5); this.env.weather = "clear"; this.env.weatherTarget = "clear"; this.env.rainAmt = 0; this.env.cover = 0.1;
      this.missions.reset();
      // starter ride parked nearby
      this.spawnPersonalVehicle("ren", "sport", "#e4002b");
      this.spawnPersonalVehicle("goro", "suv", "#1b1b20");
      this.spawnPersonalVehicle("mika", "scooter", "#c84bff");
    }
    this.mode = "play";
    this.paused = false;
    store.set({ screen: "game", hudVisible: true });
    this.requestLock();
    this.camYaw = this.player.yaw; this.camBehind = true;
    this.radioIdx = -1;
    if (!this.story.state.prologue) { this.story.prologue(); return; }
    this.notify(`Welcome to Tokyo, ${CHARACTERS.find((c) => c.id === this.player.charId)!.short}.`, "info");
    this.tip("Walk to the glowing marker to start your first job. Press F near a car to drive. Press M for the map.");
  }

  spawnPersonalVehicle(charId: string, model: string, color: string) {
    const c = this.chars.find((q) => q.charId === charId)!;
    const nearest = this.world.nearestNode(c.x, c.z);
    const dx = nearest.x - c.x, dz = nearest.z - c.z, d = Math.hypot(dx, dz) || 1;
    const v = spawnVehicle(this, model, c.x + (dx / d) * 6, c.z + (dz / d) * 6, Math.atan2(-dz, dx) + 0.4, color);
    v.personal = true; v.ownerChar = charId; v.ai = "none";
    return v;
  }

  /** take a character out of whatever vehicle they are in, with no exit animation (used by scripted switches) */
  leaveSeat(p: Ped) {
    const v = p.vehicle; if (!v) return;
    if (v.driver === p) { v.driver = null; v.isPlayer = false; v.input.throttle = 0; v.input.handbrake = true; }
    v.passengers = v.passengers.filter((q) => q !== p);
    v.model.lean.remove(p.group); this.scene.add(p.group); p.group.visible = true; p.vehicle = null;
  }

  switchChar(id: string, instant = false) {
    const to = this.chars.find((c) => c.charId === id);
    if (!to || to === this.player) return;
    const doIt = () => {
      const from = this.player;
      if (from) { from.kind = "char"; if (from.vehicle) { const v = from.vehicle; v.isPlayer = false; v.driver = null; v.passengers.push(from); } from.aiming = false; }
      this.player = to; to.kind = "player";
      this.abilityActive = false; this.timeScale = 1;
      if (to.vehicle) { to.vehicle.isPlayer = true; to.vehicle.driver = to; to.vehicle.passengers = to.vehicle.passengers.filter((q) => q !== to); }
      to.group.visible = true;
      this.camYaw = to.yaw; this.camOff = 0;
      this.setWanted(0);
      store.set({ charId: id });
    };
    if (instant) doIt(); else { this.fadeTo(1, () => { doIt(); this.fadeTo(0); }); this.audio.play("ui"); }
  }
  fadeTo(v: number, cb?: () => void) { this.fadeTarget = v; this.fadeCb = cb || null; }

  // ------------------------------------------------------------ INPUT
  bindInput() {
    const k = (e: KeyboardEvent, down: boolean) => {
      if (this.mode !== "play" && this.mode !== "title") return;
      const code = e.code;
      if (["Tab", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) e.preventDefault();
      if (down) {
        if (!this.keys.has(code)) this.pressed.add(code);
        this.keys.add(code);
        if (e.key.length === 1 && this.mode === "play") { this.cheatBuf = (this.cheatBuf + e.key.toLowerCase()).slice(-14); for (const c of Object.keys(CHEATS)) if (this.cheatBuf.endsWith(c)) { this.doCheat(c); this.cheatBuf = ""; } }
      } else this.keys.delete(code);
    };
    window.addEventListener("keydown", (e) => k(e, true));
    window.addEventListener("keyup", (e) => k(e, false));
    window.addEventListener("blur", () => { this.keys.clear(); this.mouse = [false, false, false]; });
    const c = this.canvas;
    c.addEventListener("mousedown", (e) => {
      if (this.mode === "play" && !this.paused && !this.locked && !this.noLock && !this.story?.cine) this.requestLock();
      this.mouse[e.button] = true; this.mousePressed[e.button] = true; this.audio.init();
    });
    window.addEventListener("mouseup", (e) => { this.mouse[e.button] = false; });
    window.addEventListener("mousemove", (e) => { if (this.locked || this.noLock || this.mode === "title") { this.mouseDX += e.movementX; this.mouseDY += e.movementY; } });
    window.addEventListener("wheel", (e) => { if (this.mode === "play" && !this.paused) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    document.addEventListener("pointerlockchange", () => {
      this.locked = document.pointerLockElement === this.canvas;
      store.set({ locked: this.locked });
      if (!this.locked && this.mode === "play" && !this.paused && !this.noLock && !this.story?.cine && store.get().screen === "game") this.pause("pause");
    });
    document.addEventListener("pointerlockerror", () => { this.noLock = true; store.set({ noLock: true }); });
  }
  requestLock() {
    try { const r: any = this.canvas.requestPointerLock?.(); if (r && r.catch) r.catch(() => { this.noLock = true; store.set({ noLock: true }); }); } catch { this.noLock = true; }
  }
  pause(screen: any = "pause") {
    if (this.mode !== "play") return;
    this.paused = true; store.set({ screen, paused: true, wheel: "none" }); this.wheelMode = "none"; this.story?.voice.pause();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  resume() {
    this.paused = false; store.set({ screen: "game", paused: false });
    this.story?.voice.resume();
    if (!this.story?.cine) this.requestLock();
    this.audio.init();
  }
  down(code: string) { return this.keys.has(code); }
  hit(code: string) { return this.pressed.has(code); }

  doCheat(c: string) {
    const p = this.player;
    this.notify("Cheat activated: " + c.toUpperCase(), "info");
    const front = () => ({ x: p.x + Math.sin(p.yaw) * 6, z: p.z + Math.cos(p.yaw) * 6 });
    switch (c) {
      case "armory": for (const w of WEAPONS) p.giveWeapon(w.id, w.reserve + w.mag); break;
      case "lawyer": this.setWanted(0); break;
      case "wanted": this.reportCrime(5, "cheat", null, true); break;
      case "heli": { const f = front(); const v = spawnVehicle(this, "heli", f.x, f.z, p.yaw); v.y = this.world.groundAt(f.x, f.z, 5); break; }
      case "fastcar": { const f = front(); spawnVehicle(this, "super", f.x, f.z, p.yaw + Math.PI / 2, "#f5c400"); break; }
      case "bike": { const f = front(); spawnVehicle(this, "bike", f.x, f.z, p.yaw); break; }
      case "boat": { const f = front(); spawnVehicle(this, "boat", f.x, f.z, p.yaw); break; }
      case "tank": { p.armor = 100; p.hp = p.maxHp; break; }
      case "money": this.addCash(50000); break;
      case "night": this.env.setHour(23); break;
      case "sunny": this.env.setHour(12.5); this.env.setWeather("clear"); this.env.rainAmt = 0; break;
      case "rain": this.env.setWeather("storm"); break;
      case "health": p.hp = p.maxHp; p.armor = 100; break;
      case "super": this.ability = 1; break;
    }
  }

  // ------------------------------------------------------------ HELPERS used by systems
  inView(x: number, y: number, z: number) {
    this.tmpV.set(x, y, z).project(this.camera);
    return this.tmpV.z < 1 && Math.abs(this.tmpV.x) < 1.25 && Math.abs(this.tmpV.y) < 1.25;
  }
  panFor(x: number, z: number) {
    const dx = x - this.camera.position.x, dz = z - this.camera.position.z;
    const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    const rx = f.z, rz = -f.x; // right vector (x,z)
    const l = Math.hypot(dx, dz) || 1;
    return clamp((dx * rx + dz * rz) / l, -1, 1) * 0.8;
  }
  noise(x: number, z: number, r: number, src: Ped | null) {
    for (const p of this.peds) {
      if (p.dead || p.vehicle || p === src) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (p.kind === "civ" && d < r * 0.7 && p.state !== "flee" && p.state !== "fight") { if (p.aggressive && Math.random() < 0.3 && src) { p.state = "fight"; p.target = src; } else { p.state = Math.random() < 0.25 ? "cower" : "flee"; p.fear = rand(5, 10); p.threatX = x; p.threatZ = z; } }
    }
    // a shot on its own is not a crime: stars come from who or what actually gets hit
  }
  flashLight(x: number, y: number, z: number, intensity: number) {
    this.env.fxLight.position.set(x, y, z); this.env.fxLight.intensity = Math.max(this.env.fxLight.intensity, intensity * 60); this.flashT = 0.08 + intensity * 0.03;
  }
  notify(text: string, kind: any = "info") {
    this.notices.push({ id: this.noticeId++, text, kind, ttl: kind === "stunt" ? 4 : 3.2 });
    if (this.notices.length > 5) this.notices.shift();
  }
  tip(t: string) { store.set({ tip: t }); setTimeout(() => { if (store.get().tip === t) store.set({ tip: "" }); }, 9000); }
  say(who: string, text: string, color = "#fff", dur = 4) { this.subtitle = { who, text, color }; this.subT = dur; }
  showBanner(title: string, sub: string, kind = "mission", dur = 4) { this.banner = { title, sub, kind }; this.bannerT = dur; }
  addCash(n: number) { this.cash = Math.max(0, this.cash + n); }
  addAbility(a: number) { if (!this.abilityActive) this.ability = clamp(this.ability + a, 0, 1); }
  honk(v: Vehicle) { const d = Math.hypot(v.x - this.camera.position.x, v.z - this.camera.position.z); if (d < 60) { this.audio.play("beep", 0.2); } }

  setWanted(n: number) {
    n = clamp(n, 0, 5);
    if (n > this.wanted) { this.notify("Wanted level increased", "bad"); this.audio.play("beep"); this.stats.maxWanted = Math.max(this.stats.maxWanted, n); }
    this.wanted = n; this.evadeT = 0; if (n === 0) { this.searching = false; this.bustT = 0; }
    this.lastKnown.x = this.player.x; this.lastKnown.z = this.player.z;
  }
  reportCrime(stars: number, reason: string, victim: Ped | null = null, immediate = false) {
    if (this.player.dead || this.mode !== "play" || this.missions.suppressCrime) return;
    if (reason === "hit and run" && this.wanted > 0) return;
    this.stats.crimes++;
    const seen = immediate || this.witnessed(victim, reason);
    if (seen) { this.pendingCrime = Math.max(this.pendingCrime, stars); this.pendingT = immediate ? 0.01 : 0.4; }
  }

  /** did anyone actually see the player? needs a clear line of sight */
  witnessed(victim: Ped | null, reason: string): boolean {
    const p = this.player;
    const sees = (x: number, y: number, z: number, range: number) => {
      const dx = p.x - x, dy = p.y + 1.2 - y, dz = p.z - z, d = Math.hypot(dx, dy, dz);
      if (d > range) return false;
      return d < 2 || this.world.rayStatic(x, y, z, dx / d, dy / d, dz / d, d) >= d - 1;
    };
    // the person robbed of their car does not count; an attacked officer does
    const theft = reason === "car theft";
    for (const o of this.peds) {
      if (o === p || o.dead || o.state === "dead" || (o === victim && (theft || o.kind === "civ"))) continue;
      if (theft && o.vehicle) continue;
      const cop = o.kind === "cop" || o.kind === "swat";
      if ((cop || o.kind === "civ") && sees(o.x, o.y + 1.6, o.z, cop ? 70 : 30)) return true;
    }
    for (const v of this.vehicles) if (v.ai === "police" && !v.dead && v !== p.vehicle && sees(v.x, v.y + 1.6, v.z, 70)) return true;
    return false;
  }

  // ------------------------------------------------------------ MAIN LOOP
  last = 0; accHud = 0; frame = 0;
  loop = (now: number) => {
    requestAnimationFrame(this.loop);
    const rdt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.frame++;
    try {
      if (this.mode === "title") this.updateTitle(rdt);
      else if (this.mode === "play") this.updatePlay(rdt);
      if (this.initialized) this.updatePost(rdt);
      this.autoQuality(rdt);
      // simple FPS for HUD
      this.hudFpsAcc += rdt; this.hudFpsN++;
      if (this.hudFpsAcc > 0.5) { this.hudFps = Math.round(this.hudFpsN / this.hudFpsAcc); this.hudFpsAcc = 0; this.hudFpsN = 0; }
    } catch (e) { console.error(e); }
    this.render();
    this.pressed.clear(); this.mousePressed = [false, false, false]; this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0;
  };
  render() {
    if (!this.initialized) return;
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }

  buildVents() {
    // deterministic street-level steam vents scattered around intersections
    const nodes = this.world.nodeList;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const hsh = Math.abs(Math.sin(n.i * 12.9898 + n.k * 78.233) * 43758.5453) % 1;
      if (hsh < 0.2) this.vents.push({ x: n.x + (hsh < 0.1 ? 7.5 : -7.5), z: n.z + ((hsh * 100) % 1 < 0.5 ? 6 : -6) });
    }
  }

  ambientFx(dt: number) {
    const cam = this.camera.position, env = this.env, sm = this.fx.smoke, fi = this.fx.fire;
    if (dt <= 0) return;
    // --- dust motes drifting through the sun shafts ---
    this.ambAcc += dt;
    while (this.ambAcc > 1 / 16) {
      this.ambAcc -= 1 / 16;
      if (env.dayF > 0.35 && env.rainAmt < 0.3 && this.camera.position.y < 60) {
        const a = rand(0, 6.283), r = rand(3, 24);
        sm.spawn(cam.x + Math.cos(a) * r, Math.max(0.6, cam.y - 4) + rand(0, 10), cam.z + Math.sin(a) * r, rand(-0.2, 0.2), rand(-0.05, 0.14), rand(-0.2, 0.2), rand(5, 9), 0.05, 0.09, [1, 0.93, 0.78, 0.32], [1, 0.93, 0.78, 0], 0, 0.2, 2);
      }
    }
    // --- cherry-blossom petals in parks and tree-lined streets ---
    const kind = districtAtXZ(cam.x, cam.z);
    if (kind === "ueno" || kind === "yoyogi" || kind === "ginza" || kind === "harajuku") {
      this.petalAcc += dt;
      while (this.petalAcc > 0.07) {
        this.petalAcc -= 0.07;
        const a = rand(0, 6.283), r = rand(2, 28);
        sm.spawn(cam.x + Math.cos(a) * r, cam.y + rand(3, 11), cam.z + Math.sin(a) * r, rand(0.6, 1.8), rand(-0.9, -0.5), rand(-0.5, 0.5), rand(6, 10), 0.1, 0.12, [1, 0.74, 0.84, 0.95], [1, 0.8, 0.9, 0], 0, 0.5, 3, rand(-3, 3));
      }
    }
    // --- steam from street vents ---
    this.ventAcc += dt;
    if (this.ventAcc > 0.16) {
      this.ventAcc = 0;
      const warm = env.night > 0.4 ? [0.95, 0.8, 0.95, 0.3] : [0.95, 0.95, 0.95, 0.24];
      for (const v of this.vents) {
        if (Math.abs(v.x - cam.x) > 90 || Math.abs(v.z - cam.z) > 90) continue;
        if (Math.random() < 0.5) sm.spawn(v.x + rand(-0.2, 0.2), 0.2, v.z + rand(-0.2, 0.2), rand(-0.15, 0.25), rand(1.3, 2.4), rand(-0.15, 0.25), rand(3.2, 4.4), 0.5, 2.6, warm, [warm[0], warm[1], warm[2], 0], -0.15, 0.5, 7);
      }
    }
    // --- fireflies in the parks after dark ---
    if (env.night > 0.5 && (DISTRICTS[kind].park)) {
      this.flyAcc += dt;
      while (this.flyAcc > 0.12) {
        this.flyAcc -= 0.12;
        const a = rand(0, 6.283), r = rand(4, 30);
        fi.spawn(cam.x + Math.cos(a) * r, rand(0.6, 3.5), cam.z + Math.sin(a) * r, rand(-0.5, 0.5), rand(-0.2, 0.3), rand(-0.5, 0.5), rand(3, 5), 0.14, 0.14, [0.75, 1, 0.3, 0.85], [0.6, 1, 0.3, 0], 0, 0.8, 0);
      }
    }
  }

  autoQuality(rdt: number) {
    if (!settings.autoOptimize || this.mode !== "play" || this.paused) { this.fpsT = 0; this.fpsN = 0; return; }
    this.fpsWarm += rdt;
    if (this.fpsWarm < 2) return;
    this.fpsT += rdt; this.fpsN++;
    if (this.fpsT < 3) return;
    const fps = this.fpsN / this.fpsT; this.fpsT = 0; this.fpsN = 0;
    this.lastDegradeT += 3;
    if (fps < 28 && this.lastDegradeT > 4) {
      this.lastDegradeT = 0;
      this.degradeLevel = Math.min(6, this.degradeLevel + 1);
      this.applyDegrade();
      this.notify(`Optimizing for 30 FPS (level ${this.degradeLevel})`, "info");
      this.fpsWarm = 0;
    } else if (fps > 38 && this.degradeLevel > 0 && this.lastDegradeT > 8) {
      this.lastDegradeT = 0;
      this.degradeLevel = Math.max(0, this.degradeLevel - 1);
      this.applyDegrade();
      this.fpsWarm = 0;
    }
  }

  private applyDegrade() {
    const lvl = this.degradeLevel;
    // progressive cuts targeting ~30 FPS
    if (lvl >= 1) { settings.ssao = false; settings.bloom = false; }
    if (lvl >= 2) { settings.reflections = false; settings.shadows = false; }
    if (lvl >= 3) { settings.quality = settings.quality === "high" ? "medium" : "low"; settings.drawDist = Math.min(settings.drawDist, 0.7); }
    if (lvl >= 4) { settings.traffic = Math.min(settings.traffic, 0.5); settings.peds = Math.min(settings.peds, 0.5); }
    if (lvl >= 5) { settings.quality = "low"; settings.drawDist = 0.5; settings.traffic = 0.3; settings.peds = 0.3; }
    if (lvl >= 6) { settings.drawDist = 0.4; }
    this.applyQuality();
    saveSettings();
  }

  /** per-frame post-processing + reflection uniforms: volumetric fog, shafts, colour grade */
  private _v = new THREE.Vector3(); private _f = new THREE.Vector3();
  updatePost(rdt: number) {
    const env = this.env, cam = this.camera;
    this.reflect?.update(env.time, cam, env);
    const fx = this.fxPass, gr = this.gradePass;
    if (fx) {
      const u = fx.material.uniforms;
      u.time.value = env.time;
      u.sunDir.value.copy(env.lightDir);
      u.sunColor.value.copy(env.sun.color).multiplyScalar(env.sunVis > 0.25 ? 1.7 : 0.9);
      u.sunVis.value = env.sunVis;
      u.fogColor.value.copy(env.fog.color);
      u.fogDensity.value = env.volDensity * (this.scoped ? 0.25 : 1); // haze thinned through the scope
      u.fogHeight.value = 0.026 + env.fogExtra * 3;
      u.night.value = env.night; u.rain.value = env.rainAmt;
      cam.getWorldDirection(this._f);
      const fwd = this._f.dot(env.lightDir);
      this._v.copy(cam.position).addScaledVector(env.lightDir, 1000).project(cam);
      u.sunScreen.value.set(this._v.x * 0.5 + 0.5, this._v.y * 0.5 + 0.5);
      u.rayStrength.value = fwd > 0.05 && env.sunVis > 0.15 ? 0.5 * clamp(fwd * 2, 0, 1) * (1 - env.cover) : 0;
    }
    if (gr) {
      const u = gr.material.uniforms, n = env.night, tw = env.twi, cv = env.cover, wet = env.wet, day = env.dayF;
      u.time.value = env.time;
      u.shadowTint.value.set(lerp(0.0, -0.012, n) + tw * 0.05, lerp(0.025, 0.05, n), lerp(0.055, 0.11, n) + tw * 0.03);
      u.highlightTint.value.set(lerp(1.05, 1.07, n) + tw * 0.12, lerp(1.0, 0.95, n) - tw * 0.02, lerp(0.93, 1.13, n) - tw * 0.14);
      let sat = lerp(1.14, 1.24, n) * (1 - cv * 0.22) * (1 - wet * 0.08);
      const hp = this.player.hp / this.player.maxHp;
      if (hp < 0.3 && !this.player.dead) sat *= 0.55 + hp * 1.5;
      if (this.player.dead) sat *= 0.3;
      let tintR = this.damageFlash * 0.2;
      if (this.focusFx > 0.01) { sat *= 1 - 0.45 * this.focusFx; u.shadowTint.value.z += 0.06 * this.focusFx; }
      if (this.rageFx > 0.01) { sat *= 1 + 0.25 * this.rageFx; tintR += 0.08 * this.rageFx; }
      u.saturation.value = sat; u.contrast.value = 0.36 + 0.1 * n - cv * 0.08;
      const Q = QUALITY[settings.quality];
      u.vignette.value = Q.vignette + 0.05 * n + (hp < 0.3 ? 0.2 : 0);
      u.grain.value = Q.grain * (1 + 0.5 * n) + (this.player.dead ? 0.04 : 0);
      u.sharpen.value = Q.sharpen;
      const spd = this.player.vehicle ? Math.abs(this.player.vehicle.speed) : 0;
      u.chroma.value = QUALITY[settings.quality].chroma + clamp(spd / 80, 0, 1) * 0.0015;
      u.flashTint.value.set(tintR, 0, 0);
      u.lift.value = 0.004 * (1 - day);
    }
    void rdt;
  }

  updateTitle(dt: number) {
    this.camTitleT += dt;
    const sn = this.world.scrambleNode!;
    const a = this.camTitleT * 0.06;
    const r = 70;
    this.camera.position.set(sn.x + Math.cos(a) * r, 34 + Math.sin(this.camTitleT * 0.1) * 5, sn.z + Math.sin(a) * r);
    this.fpsWarm = 0;
    this.camera.lookAt(sn.x, 14, sn.z);
    this.env.timeScale = 0;
    this.env.update(dt, this.world, this.camera.position, 0);
    this.world.update(dt, this.time += dt, this.env.night, sn.x, sn.z);
    this.fx.smoke.update(dt); this.fx.fire.update(dt);
    this.camera.fov = 62; this.camera.updateProjectionMatrix();
    this.world.trains?.update(dt);
    if (this.world.ferris) this.world.ferris.rotation.z += dt * 0.05;
  }

  updatePlay(rdt: number) {
    const p = this.player;
    if (this.paused) {
      const sc = store.get().screen;
      if ((this.hit("KeyM") && sc === "map") || (this.hit("KeyT") && sc === "phone") || (this.hit("Escape") && sc !== "arcade" && sc !== "pachinko" && sc !== "choice") || (this.hit("KeyJ") && sc === "archive")) { if (sc === "shop") store.set({ shop: null }); this.resume(); }
      this.env.timeScale = 0; this.audio.setEngine(false, 0, 0, "car"); this.audio.setSkid(0); this.audio.setSiren(0, false); return; }
    this.env.timeScale = 1 / 60;
    // time scale (abilities)
    let ts = 1;
    if (this.abilityActive) {
      if (p.charId === "ren" && p.vehicle) ts = 0.55;
      if (p.charId === "mika" && this.aiming) ts = 0.35;
      this.ability -= rdt / (p.charId === "goro" ? 14 : 10) * (ts < 1 ? 1 / ts * 0.6 : 1);
      if (this.ability <= 0) { this.ability = 0; this.abilityActive = false; }
    }
    if (p.dead) ts = Math.min(ts, 0.45);
    this.timeScale = damp(this.timeScale, ts, 6, rdt);
    const dt = rdt * this.timeScale;
    this.time += dt; this.stats.playTime += rdt;
    this.focusFx = damp(this.focusFx, this.abilityActive && p.charId !== "goro" ? 1 : 0, 4, rdt);
    this.rageFx = damp(this.rageFx, this.abilityActive && p.charId === "goro" ? 1 : 0, 4, rdt);
    this.damageFlash = Math.max(0, this.damageFlash - rdt * 1.5);
    this.hitMarker = Math.max(0, this.hitMarker - rdt * 6);
    this.camShake = Math.max(0, this.camShake - rdt * 2.5); this.camKick = Math.max(0, this.camKick - rdt * 3);
    this.env.fxLight.intensity = Math.max(0, this.env.fxLight.intensity - rdt * 700 * (this.flashT > 0 ? 0 : 1));
    this.flashT -= rdt; if (this.flashT <= 0) this.env.fxLight.intensity *= 0.3;
    // fade
    this.fade = damp(this.fade, this.fadeTarget, 8, rdt);
    if (this.fadeCb && Math.abs(this.fade - this.fadeTarget) < 0.06) { const cb = this.fadeCb; this.fadeCb = null; cb(); if (this.player !== p) return; }
    // pending crime
    if (this.pendingCrime > 0) {
      this.pendingT -= rdt;
      if (this.pendingT <= 0) {
        const newWanted = Math.max(this.wanted, this.pendingCrime);
        if (newWanted > this.wanted) this.setWanted(newWanted);
        else this.evadeT = 0;
        this.lastKnown.x = p.x; this.lastKnown.z = p.z;
        this.pendingCrime = 0;
        this.pendingT = 0;
      }
    }
    // wheels
    if (!this.story.cine) this.updateWheels(rdt);
    // controls
    // scenes own the screen: no player control, only advance / skip
    const cine = !!this.story.cine;
    if (cine) {
      if (this.hit("Enter") || this.hit("Space")) this.story.nextLine();
      if (this.hit("Backspace")) this.story.skip();
      if (this.hit("Escape")) { this.pause("pause"); return; }
      this.mouseDX = this.mouseDY = 0; this.wheel = 0;
      if (p.vehicle) { const i = p.vehicle.input; i.throttle = 0; i.steer = 0; i.brake = 1; i.reverse = false; } else pedPhysics(this, p, rdt);
    } else if (this.hit("Enter") && this.story.talking) this.story.nextLine();
    if (!cine && this.hit("KeyJ")) { this.pause("archive"); return; }
    if (!cine && this.hit("KeyM")) { this.pause("map"); return; }
    if (!cine && this.hit("KeyT")) { this.pause("phone"); return; }
    if (!cine) {
    if (this.hit("KeyN")) this.cycleRadio(1);
    if (this.hit("KeyV")) this.camMode = (this.camMode + 1) % 3;
    if (this.hit("KeyX") && this.ability >= 0.3 && !this.abilityActive) { this.abilityActive = true; this.audio.play("mission"); this.notify(`${CHARACTERS.find((c) => c.id === p.charId)!.ability} activated`, "good"); }
    if (!p.dead) {
      if (this.wheelMode === "none") {
        if (p.vehicle) this.updatePlayerVehicle(dt, rdt); else if (p.stun <= 0) this.updatePlayerFoot(dt, rdt);
      } else { this.stopInputs(); if (!p.vehicle) pedPhysics(this, p, dt); }
    }
    }
    if (cine) this.prompt = ""; else this.updatePlaces(rdt);
    // world
    this.env.update(rdt, this.world, this.camera.position, dt);
    this.world.update(rdt, this.time, this.env.night, p.x, p.z);
    this.world.trains?.update(dt);
    if (this.world.ferris) this.world.ferris.rotation.z += dt * 0.06;
    this.updateVehicles(dt);
    updatePeds(this, dt);
    updateTraffic(this, dt);
    updatePolice(this, dt);
    updateProjectiles(this, dt);
    updatePickups(this, rdt);
    updateMelee(this, p, dt);
    for (const q of this.peds) if (q !== p && q.meleeT >= 0 && q.kind !== "civ") updateMelee(this, q, dt);
    this.missions.update(rdt, dt);
    this.updateMarkers(rdt);
    this.updateFx(dt, rdt);
    this.story.update(rdt);
    if (this.story.cine) this.story.camera(rdt); else this.updateCamera(rdt);
    this.updateAudio(rdt);
    this.updateHudData(rdt);
    this.checkRegen(dt);
    // death / respawn flow
    if (p.dead) { this.deadT += rdt; if (this.deadT > 3.6 && store.get().wasted !== "none" && this.fade < 0.1 && !this.fadeCb) { this.fadeTo(1, () => this.respawn()); } }
    if (this.fadeTarget === 1 && !this.fadeCb && !this.story.cine && !p.dead && store.get().wasted === "none" && this.fade > 0.9) this.fadeTo(0);
  }
  stopInputs() {}

  checkRegen(dt: number) {
    const p = this.player;
    if (!p.dead && p.hp < p.maxHp * 0.5 && !this.abilityActive) p.hp = Math.min(p.maxHp * 0.5, p.hp + dt * 4);
    if (this.abilityActive && p.charId === "goro") p.hp = Math.min(p.maxHp, p.hp + dt * 3);
    // distance stat
    this.stats.distance += (p.vehicle ? p.vehicle.totalSpeed : p.speedNow) * dt;
  }

  // ------------------------------------------------------------ WHEELS (weapon / character)
  updateWheels(rdt: number) {
    const holdQ = this.down("KeyQ") && !this.player.vehicle, holdTab = this.down("Tab");
    const want: "none" | "weapon" | "char" = holdTab ? "char" : holdQ ? "weapon" : "none";
    if (want !== this.wheelMode) {
      if (this.wheelMode === "weapon" && want === "none" && this.wheelSel >= 0) { const ids = this.player.weapons.map((w) => w.id); const w = WEAPONS[this.wheelSel]; if (ids.includes(w.id)) { this.player.selectWeapon(w.id); this.audio.play("ui"); } }
      if (this.wheelMode === "char" && want === "none" && this.wheelSel >= 0) { const c = CHARACTERS[this.wheelSel]; if (c && c.id !== this.player.charId && !this.missions.blockSwitch()) this.switchChar(c.id); else if (this.missions.blockSwitch()) this.notify("Can't switch during this part", "bad"); }
      this.wheelMode = want; this.wheelSel = -1; store.set({ wheel: want });
    }
    if (this.wheelMode !== "none") {
      // use accumulated mouse to pick a slice
      this.wheelVec.x = clamp(this.wheelVec.x + this.mouseDX * 0.02, -2, 2); this.wheelVec.y = clamp(this.wheelVec.y + this.mouseDY * 0.02, -2, 2);
      const mag = Math.hypot(this.wheelVec.x, this.wheelVec.y);
      if (mag > 0.6) {
        const ang = (Math.atan2(this.wheelVec.x, -this.wheelVec.y) + Math.PI * 2) % (Math.PI * 2);
        const n = this.wheelMode === "weapon" ? WEAPONS.length : 3;
        this.wheelSel = Math.floor(((ang + Math.PI / n) % (Math.PI * 2)) / (Math.PI * 2 / n));
        if (this.wheelMode === "char") this.wheelSel = [0, 1, 2][Math.min(2, Math.floor(ang / (Math.PI * 2 / 3)))];
      }
      store.set({ wheel: this.wheelMode, wheelSel: this.wheelSel });
      (window as any).__wheelSel = this.wheelSel;
      this.mouseDX = 0; this.mouseDY = 0;
    } else this.wheelVec = { x: 0, y: 0 };
    void rdt;
  }
  wheelVec = { x: 0, y: 0 };

  cycleRadio(d: number) {
    if (!this.audio.ctx) this.audio.init();
    this.radioIdx += d;
    if (this.radioIdx >= STATIONS.length) this.radioIdx = -1;
    if (this.radioIdx < -1) this.radioIdx = STATIONS.length - 1;
    this.audio.setStation(this.radioIdx);
    this.nowPlaying = ""; this.audio.play("ui");
  }

  // ------------------------------------------------------------ PLAYER: FOOT
  updatePlayerFoot(dt: number, rdt: number) {
    const p = this.player;
    const sens = 0.0022 * settings.sens * (this.scoped ? this.fovCur / settings.fov : this.aiming ? 0.55 : 1);
    this.camYaw -= this.mouseDX * sens;
    this.camPitch = clamp(this.camPitch + this.mouseDY * sens * (settings.invertY ? -1 : 1), -1.3, 1.25);
    this.updateAimLock(rdt);
    const fw = (this.down("KeyW") ? 1 : 0) - (this.down("KeyS") ? 1 : 0), rt = (this.down("KeyD") ? 1 : 0) - (this.down("KeyA") ? 1 : 0);
    const def = p.def;
    this.aiming = this.mouse[2] && !p.swim && def.type !== "melee" || (this.mouse[2] && def.type === "melee" && false);
    if (this.hit("KeyC")) p.crouch = !p.crouch;
    const sprint = this.down("ShiftLeft") && !this.aiming && !p.crouch;
    if (sprint) p.crouch = false;
    let speed = this.aiming ? 2.6 : p.crouch ? 1.9 : sprint ? 7.6 : 4.4;
    if (p.swim) speed = 2.6;
    if (p.charId === "goro") speed *= 0.95;
    if (this.abilityActive && p.charId === "goro") speed *= 1.15;
    const sy = Math.sin(this.camYaw), cy = Math.cos(this.camYaw);
    let mx = sy * fw - cy * rt, mz = cy * fw + sy * rt;
    const ml = Math.hypot(mx, mz);
    if (ml > 0) { mx /= ml; mz /= ml; }
    // roll
    if (this.hit("KeyZ") && p.rollT <= 0 && p.grounded && !p.swim) { p.rollT = 0.01; p.rollDir = ml > 0 ? Math.atan2(mx, mz) : p.yaw; }
    if (p.rollT > 0) { p.rollT += dt / 0.8; p.yaw = p.rollDir; const rs = 6.5 * Math.min(1, 0.35 + 2.2 * (1 - p.rollT)); p.vx = Math.sin(p.rollDir) * rs; p.vz = Math.cos(p.rollDir) * rs; pedPhysics(this, p, dt, p.x + p.vx, p.z + p.vz, rs); if (p.rollT >= 1) p.rollT = 0; }
    else {
      if (ml > 0) pedPhysics(this, p, dt, p.x + mx * 6, p.z + mz * 6, speed); else pedPhysics(this, p, dt);
      if (this.hit("Space") && p.vy === 0 && !p.swim) { p.vy = p.crouch ? 4.2 : 5.6; }
    }
    // facing
    if (this.aiming || (this.mouse[0] && def.type !== "melee")) p.yaw += wrapPi(this.camYaw - p.yaw) * Math.min(1, rdt * 18);
    else if (ml > 0 && p.rollT <= 0) { /* pedPhysics already faces movement */ }
    // swim climb out
    if (p.swim) { const fx = p.x + Math.sin(p.yaw) * 1.4, fz = p.z + Math.cos(p.yaw) * 1.4; if (this.world.isSolid(fx, fz) && this.world.groundAt(fx, fz, 1) > -1) { if (this.hit("Space") || ml > 0) { p.x = fx; p.z = fz; p.y = this.world.groundAt(fx, fz, 2); p.swim = false; } } }
    // weapon switching
    for (let i = 1; i <= 9; i++) if (this.hit("Digit" + i)) { const w = WEAPONS.find((q) => q.slot === i - 1 + 0); const wp = WEAPONS[i - 1]; void w; if (wp && p.weapons.some((s) => s.id === wp.id)) { p.selectWeapon(wp.id); this.audio.play("ui"); } }
    this.ensureLoadout(p);
    if (this.wheel !== 0) this.cycleLoadout(this.wheel);
    if (this.hit("KeyR")) this.reload();
    this.updateWeaponFire(dt, rdt, ml);
    // interact / vehicles
    if (this.hit("KeyF")) this.tryEnterVehicle();
    if (this.hit("KeyE")) this.interact();
    if (this.hit("KeyG") && !p.dead) { const gr = p.weapons.find((w) => w.id === "grenade"); if (gr && gr.res > 0) { gr.res--; const d = this.aimDir(); throwGrenade(this, p, d); } }
    // aim pitch for model
    p.aimPitch = clamp(-this.camPitch * 0.6, -0.6, 0.9);
    p.aiming = this.aiming || (this.mouse[0] && def.type !== "melee");
    p.speedNow = Math.hypot(p.vx, p.vz);
    if (this.hit("KeyH") && !p.swim) this.audio.play("beep", 0.2);
  }
  lockPoint(q: Ped, head: boolean) { return new THREE.Vector3(q.x, q.y + (head ? 1.62 : 1.15) * (q.crouch ? 0.65 : 1), q.z); }
  canLock(q: Ped) {
    if (q.dead || q.vehicle || q === this.player) return false;
    const c = this.camera.position, v = this.lockPoint(q, true).sub(c), d = v.length();
    if (d > this.player.def.range || d < 2) return false;
    v.divideScalar(d);
    return this.world.rayStatic(c.x, c.y, c.z, v.x, v.y, v.z, d) >= d - 0.3;
  }
  /** Right mouse near a person locks the crosshair on them and follows; a firm mouse flick lets go. */
  updateAimLock(rdt: number) {
    const def = this.player.def;
    this.lockWait -= rdt;
    if (!this.mouse[2] || this.player.swim || (def.type !== "gun" && def.type !== "launcher")) { this.aimLock = null; return; }
    const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd);
    const cp = this.camera.position;
    this.lockDrag = this.lockDrag * Math.exp(-rdt * 6) + Math.abs(this.mouseDX) + Math.abs(this.mouseDY);
    if (this.aimLock && (this.lockDrag > 60 || !this.canLock(this.aimLock))) { this.aimLock = null; this.lockWait = 0.35; this.lockDrag = 0; }
    if (!this.aimLock && this.lockWait <= 0 && this.aiming) {
      // catch window is a fixed share of the screen, so it stays tight when zoomed
      let best = (this.camera.fov * Math.PI / 180) * 0.07;
      for (const q of this.peds as Ped[]) {
        if (q.dead || q.vehicle || q === this.player) continue;
        for (const head of [false, true]) {
          const a = fwd.angleTo(this.lockPoint(q, head).sub(cp));
          if (a < best && this.canLock(q)) { best = a; this.aimLock = q; this.aimLockHead = head; this.lockDrag = 0; }
        }
      }
    }
    if (!this.aimLock) return;
    this.mouseDX = this.mouseDY = 0;
    const t = this.lockPoint(this.aimLock, this.aimLockHead).sub(cp).normalize();
    const k = Math.min(1, rdt * 18);
    this.camYaw += wrapPi(Math.atan2(t.x, t.z) - Math.atan2(fwd.x, fwd.z)) * k;
    this.camPitch = clamp(this.camPitch + (Math.asin(clamp(fwd.y, -1, 1)) - Math.asin(clamp(t.y, -1, 1))) * k, -1.3, 1.25);
  }
  aimDir() {
    const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    const o = new THREE.Vector3(this.player.x, this.player.y + 1.45, this.player.z);
    const dir = this.aimPoint.clone().sub(o); const l = dir.length();
    if (l < 3) return f.clone();
    return dir.normalize();
  }
  reload() {
    const p = this.player, w = p.weapon, def = p.def;
    if (!w || def.type !== "gun" && def.type !== "launcher" || p.reloadT > 0) return;
    if (w.mag >= def.mag || w.res <= 0) return;
    p.reloadT = def.reload; this.audio.play("reload");
  }
  updateWeaponFire(dt: number, rdt: number, moving: number) {
    const p = this.player, w = p.weapon, def = p.def;
    p.fireCd -= dt;
    // aim point
    const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    const cp = this.camera.position;
    const h = hitscan(this, cp.x, cp.y, cp.z, f.x, f.y, f.z, Math.max(320, def.range), p, p.vehicle);
    const t = Math.min(h.t, Math.max(320, def.range));
    this.aimPoint.set(cp.x + f.x * t, cp.y + f.y * t, cp.z + f.z * t);
    // ensure aim point isn't behind the player (camera is behind): project in front
    if ((this.aimPoint.x - p.x) * f.x + (this.aimPoint.z - p.z) * f.z < 1.5) this.aimPoint.set(p.x + f.x * 30, cp.y + f.y * 30, p.z + f.z * 30);
    if (p.reloadT > 0) { p.reloadT -= dt; if (p.reloadT <= 0 && w) { const need = def.mag - w.mag; const take = Math.min(need, w.res); w.mag += take; w.res -= take; } }
    if (!w || p.rollT > 0 || p.swim) return;
    const trigger = def.auto ? this.mouse[0] : this.mousePressed[0];
    if (def.type === "melee") { if (this.mousePressed[0] || (this.mouse[0] && p.meleeT < 0)) startMelee(this, p); return; }
    if (def.type === "thrown") { if (this.mousePressed[0] && w.res > 0) { w.res--; throwGrenade(this, p, this.aimDir()); if (w.res <= 0) { p.weapons = p.weapons.filter((q) => q !== w); p.cur = 0; p.syncGun(); } } return; }
    if (!trigger || p.fireCd > 0 || p.reloadT > 0) return;
    if (w.mag <= 0) { if (w.res > 0) this.reload(); else if (this.mousePressed[0]) this.audio.play("empty"); return; }
    w.mag--; p.fireCd = 1 / def.rate;
    const o = new THREE.Vector3(p.x, p.y + 1.45, p.z);
    p.yaw += wrapPi(this.camYaw - p.yaw) * 0.8;
    // fire exactly toward the crosshair aim point from the actual muzzle
    const muzzle = new THREE.Vector3();
    if (p.human.gun) p.human.muzzleWorld(muzzle); else muzzle.copy(o);
    // scoped shots leave from the eye (see fireGun), so their direction must be measured from the eye too
    const from = this.scoped ? this.camera.position : muzzle;
    const target = this.aimLock ? this.lockPoint(this.aimLock, this.aimLockHead) : this.aimPoint;
    const dir = target.clone().sub(from);
    if (this.scoped && !this.aimLock) this.camera.getWorldDirection(dir);
    else if (dir.lengthSq() < 1) dir.copy(this.camera.getWorldDirection(new THREE.Vector3()));
    else dir.normalize();
    fireGun(this, p, o, dir, def, moving > 0 ? 1.3 : 1);
    if (def.type === "launcher") { p.reloadT = def.reload; }
    void rdt;
  }

  // ------------------------------------------------------------ PLAYER: VEHICLE
  updatePlayerVehicle(dt: number, rdt: number) {
    const p = this.player, v = p.vehicle!;
    if (!v) return;
    const sens = 0.0022 * settings.sens;
    if (this.mouseDX !== 0 || this.mouseDY !== 0) this.lastMouseT = 0.0;
    this.lastMouseT += rdt;
    this.camOff = wrapPi(this.camOff - this.mouseDX * sens); this.camPitch = clamp(this.camPitch + this.mouseDY * sens * (settings.invertY ? -1 : 1), -0.5, 1.0);
    this.lookBack = this.down("KeyC") && v.kind !== "heli";
    v.isPlayer = true;
    const inp = v.input;
    const w = this.down("KeyW") || this.down("ArrowUp"), s = this.down("KeyS") || this.down("ArrowDown"), a = this.down("KeyA") || this.down("ArrowLeft"), d = this.down("KeyD") || this.down("ArrowRight");
    if (v.kind === "heli") {
      inp.throttle = w ? 1 : 0; inp.brake = s ? 1 : 0; inp.steer = (a ? 1 : 0) - (d ? 1 : 0); inp.up = (this.down("Space") ? 1 : 0) - (this.down("KeyC") ? 1 : 0) - 0;
      inp.yawIn = -this.mouseDX * sens * 0.5 * 0; v.engineOn = true;
    } else {
      inp.throttle = w ? 1 : 0; inp.brake = s ? 1 : 0; inp.reverse = s;
      const steerT = (a ? 1 : 0) - (d ? 1 : 0);
      inp.steer = damp(inp.steer, steerT, steerT === 0 ? 10 : 6, rdt);
      inp.handbrake = this.down("Space"); inp.boost = this.down("ShiftLeft");
    }
    if (this.hit("KeyH") && v.kind !== "heli") { /* horn handled in audio */ }
    this.audio.horn(this.down("KeyH") && v.kind !== "heli");
    if (this.hit("KeyF")) this.exitVehicle();
    if (this.hit("KeyE")) this.cycleRadio(1);
    if (this.hit("KeyQ")) this.cycleRadio(-1);
    if (v.kind === "car" || v.kind === "bike" || v.kind === "boat") {
      // drive-by
      const def = p.def;
      p.fireCd -= dt;
      if (def.type === "gun" && (def.id === "pistol" || def.id === "smg") && this.mouse[0] && p.fireCd <= 0 && p.weapon && p.weapon.mag > 0 && p.reloadT <= 0) {
        p.weapon.mag--; p.fireCd = 1 / def.rate;
        const f = new THREE.Vector3(); this.camera.getWorldDirection(f);
        const cp = this.camera.position; const hh = hitscan(this, cp.x, cp.y, cp.z, f.x, f.y, f.z, 200, p, v);
        const pt = new THREE.Vector3(cp.x + f.x * Math.min(hh.t, 200), cp.y + f.y * Math.min(hh.t, 200), cp.z + f.z * Math.min(hh.t, 200));
        const o = new THREE.Vector3(v.x, v.y + 1.3, v.z);
        const dir = pt.sub(o).normalize();
        fireGun(this, p, o, dir, def, 1.4);
      } else if (def.type === "gun" && p.weapon && p.weapon.mag <= 0 && this.mousePressed[0] && p.weapon.res > 0) { p.reloadT = def.reload; }
      if (p.reloadT > 0 && p.weapon) { p.reloadT -= dt; if (p.reloadT <= 0) { const need = def.mag - p.weapon.mag; const take = Math.min(need, p.weapon.res); p.weapon.mag += take; p.weapon.res -= take; } }
      this.aiming = false;
      p.aiming = this.mouse[0] && def.type === "gun";
      p.aimPitch = 0;
    }
    if (this.hit("KeyR")) this.reload();
    // taxi job / missions can read
    p.x = v.x; p.y = v.y; p.z = v.z; p.yaw = v.yaw; p.speedNow = v.totalSpeed;
    // damage -> health of driver when vehicle burning
    if (v.dead && !v.wreck && v.burnT > 3.5 && !p.dead) { /* explosion handles */ }
    for (let i = 1; i <= 9; i++) if (this.hit("Digit" + i)) { const wp = WEAPONS[i - 1]; if (wp && p.weapons.some((s) => s.id === wp.id)) { p.selectWeapon(wp.id); this.audio.play("ui"); } }
    this.ensureLoadout(p);
    if (this.wheel !== 0) this.cycleLoadout(this.wheel);
  }

  tryEnterVehicle() {
    const p = this.player;
    let best: Vehicle | null = null, bd = 99;
    for (const v of this.vehicles) {
      if (v.wreck && v.kind !== "heli") continue;
      const reach = v.kind === "heli" ? 6 : v.def.model === "bus" || v.kind === "boat" ? 5 : 3.8;
      const d = Math.hypot(v.x - p.x, v.z - p.z) - v.def.l * 0.2;
      if (d < reach && d < bd && Math.abs(v.y - p.y) < 3.5) { bd = d; best = v; }
    }
    if (!best) return;
    this.enterVehicle(p, best, true);
  }
  enterVehicle(p: Ped, v: Vehicle, byPlayer: boolean) {
    if (v.driver && v.driver !== p) {
      const dr = v.driver;
      // carjack
      dr.vehicle = null; v.driver = null; v.model.lean.remove(dr.group); this.scene.add(dr.group); dr.group.visible = true;
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
      dr.x = v.x + c * (v.def.w / 2 + 1); dr.z = v.z - s * (v.def.w / 2 + 1); dr.y = v.y; dr.state = "flee"; dr.fear = 10; dr.threatX = p.x; dr.threatZ = p.z; dr.vx = 0; dr.vz = 0; dr.kind = dr.kind === "civ" ? "civ" : dr.kind;
      if (dr.kind === "cop") { dr.hostile = true; dr.state = "chase"; this.reportCrime(3, "carjack", dr); } else if (byPlayer && v.ai === "traffic") { this.reportCrime(1, "car theft", dr); }
      if (dr.kind === "civ" && dr.aggressive) { dr.state = "fight"; dr.target = p; }
      for (const q of v.passengers) { if (q.dead) continue; q.vehicle = null; v.model.lean.remove(q.group); this.scene.add(q.group); q.group.visible = true; q.x = dr.x + 1; q.z = dr.z; q.y = v.y; q.state = "flee"; q.fear = 8; q.threatX = p.x; q.threatZ = p.z; }
      v.passengers = [];
      this.audio.play("scream", 0.6);
      this.notify("Carjacked!", "bad");
    }
    p.vehicle = v; v.driver = p; v.isPlayer = byPlayer && p === this.player; v.ai = "none"; v.wps = []; v.engineOn = true;
    v.onHighway = v.y > 4;
    this.scene.remove(p.group); v.model.lean.add(p.group); p.group.position.copy(v.model.seat); p.group.rotation.set(0, 0, 0); p.group.scale.set(1, 1, 1);
    p.group.visible = true; p.crouch = false; p.aiming = false;
    this.audio.play("door", 0.5);
    this.camBehind = true; this.camBase = v.yaw; this.camOff = 0; this.camYaw = v.yaw; this.camPitch = 0.2; this.camSnapNext = true;
    if (v.kind === "heli") this.notify("W/S: pitch · A/D: yaw · Space: up · C: down", "info");
    if (v.def.id === "taxi" && v.ai === "none") this.missions.act.onEnterTaxi(v);
    if (v.ownerChar === null && v.personal === false && byPlayer && v.def.model === "police") this.reportCrime(1, "car theft");
    this.missions.onEnterVehicle?.(v);
  }
  exitVehicle() {
    if (this.player.vehicle?.loop && !this.player.vehicle.wreck) return; // not while upside down
    const p = this.player, v = p.vehicle;
    if (!v) return;
    if (v.kind === "heli" && v.y - this.world.groundAt(v.x, v.z, v.y) > 3) { this.notify("Land first!", "bad"); return; }
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const spots: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let placed = false;
    const res = { nx: 0, nz: 0, pen: 0 };
    for (const [sx, sz] of spots) {
      const off = sx !== 0 ? v.def.w / 2 + 1.0 : 0, offz = sz * (v.def.l / 2 + 1.0);
      const x = v.x + c * sx * off + s * offz, z = v.z - s * sx * off + c * offz;
      const q = { x: x, z: z };
      if (!this.world.collideCircle(q, 0.4, v.y, 1.7, res) && this.world.groundAt(x, z, v.y + 0.5) > -1) { p.x = x; p.z = z; placed = true; break; }
    }
    if (!placed) { p.x = v.x + c * (v.def.w / 2 + 1.2); p.z = v.z - s * (v.def.w / 2 + 1.2); }
    p.y = Math.max(this.world.groundAt(p.x, p.z, v.y + 1), v.kind === "heli" ? v.y : -9);
    p.vehicle = null; v.driver = null; v.isPlayer = false; v.input.throttle = 0; v.input.brake = 0.6; v.input.reverse = false; v.input.handbrake = true;
    if (v.personal || v.ownerChar) v.ai = "none";
    v.model.lean.remove(p.group); this.scene.add(p.group); p.group.rotation.set(0, 0, 0);
    p.yaw = v.yaw; p.vx = v.vx * 0.3; p.vz = v.vz * 0.3; p.vy = 0;
    this.audio.play("door", 0.5); this.audio.horn(false); this.audio.setEngine(false, 0, 0, "car");
    this.camYaw = p.yaw; this.camOff = 0; this.camPitch = 0.25;
    if (v.def.id === "taxi") this.missions.act.onExitTaxi(v);
    this.missions.onExitVehicle?.(v);
  }
  ejectDriver(v: Vehicle, imp: number) {
    const d = v.driver; if (!d) return;
    if (d === this.player) { this.exitVehicle(); d.vy = 3; d.ragVx = v.vx * 0.8; d.ragVz = v.vz * 0.8; d.ragVy = 4; d.stun = 1.5; damagePed(this, d, imp * 6, null); }
    else { d.vehicle = null; v.driver = null; v.model.lean.remove(d.group); this.scene.add(d.group); d.x = v.x; d.z = v.z; d.y = v.y + 1; d.ragVx = v.vx * 0.8; d.ragVz = v.vz * 0.8; d.ragVy = 4; d.stun = 2; damagePed(this, d, imp * 6, null); v.ai = "none"; }
  }

  onVehicleCrash(v: Vehicle, imp: number, x: number, y: number, z: number) {
    const d = loudness(this, x, z);
    this.audio.play(imp > 7 ? "crash" : "scrape", d * clamp(imp / 10, 0.3, 1), this.panFor(x, z));
    for (let i = 0; i < Math.min(8, imp); i++) this.fx.fire.spawn(x, y, z, rand(-3, 3), rand(0, 3), rand(-3, 3), rand(0.2, 0.5), 0.15, 0.03, [1, 0.85, 0.4, 1], [1, 0.3, 0.1, 0], 10, 1);
    if (imp > 6) { this.audio.play("glass", d * 0.6, this.panFor(x, z)); }
    if (v.isPlayer) { this.camShake += clamp(imp * 0.06, 0, 0.8); this.addAbility(0.002 * imp); }
    if (v.ai === "traffic" && imp > 4) v.panic = 3;
  }
  onVehicleLand(v: Vehicle, imp: number) {
    if (v.isPlayer) this.camShake += clamp(imp * 0.05, 0, 0.6);
    if (imp > 3) this.audio.play("crash", loudness(this, v.x, v.z) * 0.4, this.panFor(v.x, v.z));
    if (v.isPlayer && v.launchedFromRamp >= 0) {
      if (v.airT > 1.0) this.missions.act.onStunt(v.launchedFromRamp, v.airT, v);
      v.launchedFromRamp = -1;
    } else if (v.isPlayer && v.airT > 1.3) { this.stats.stunts += 0; this.notify(`Air time: ${v.airT.toFixed(1)}s`, "stunt"); this.addCash(Math.floor(v.airT * 40)); this.addAbility(0.02); }
    v.airT = 0;
  }
  onVehicleDrown(v: Vehicle) {
    this.audio.play("splash", 0.7, this.panFor(v.x, v.z));
    if (v.driver === this.player) { this.exitVehicle(); this.player.y = WATER_Y - 0.5; this.player.swim = true; }
    this.fx.smoke.spawn(v.x, WATER_Y, v.z, 0, 2, 0, 1, 2, 6, [0.8, 0.9, 1, 0.6], [0.8, 0.9, 1, 0], -1, 1);
    this.missions.onVehicleDestroyed?.(v);
  }
  onPedKilled(p: Ped, src: Ped | null) { this.missions.onPedKilled?.(p, src); }
  onPackage(k: any) { this.missions.act.collect(k); }
  phoneCall(id: string) {
    const p = this.player;
    this.audio.play("dial");
    if (id === "taxi") { this.notify("Cab on the way… (teleporting you to a safe corner)", "info"); }
    if (id === "mechanic") { const c = p.charId; const old = this.vehicles.find((v) => v.ownerChar === c && v.personal); if (old && !old.driver) { const nd = this.world.nearestNode(p.x, p.z); old.x = nd.x + 5; old.z = nd.z + 12; old.vx = old.vz = 0; old.y = this.world.groundAt(old.x, old.z, 5); old.hp = old.maxHp; old.dead = false; old.wreck = false; old.burnT = 0; old.exploded = false; this.notify("Your car has been delivered nearby.", "good"); } else if (!old) { const m = c === "ren" ? "sport" : c === "goro" ? "suv" : "scooter"; const nd = this.world.nearestNode(p.x, p.z); const v = spawnVehicle(this, m, nd.x + 5, nd.z + 12, 0); v.personal = true; v.ownerChar = c; v.ai = "none"; this.notify("Mechanic delivered a replacement.", "good"); } else this.notify("You are already driving it.", "info"); }
    if (id === "kuroi") { const a = this.missions.defs.filter((d) => this.missions.available(d)); this.notify(a.length ? `Madame Kuroi: "${a[0].name} is waiting for ${CHARACTERS.find((c) => c.id === a[0].char)!.short}."` : "Madame Kuroi: \"You have no more work. Enjoy the city.\"", "info"); if (a[0]) this.waypoint = a[0].start(); }
    if (id === "weather") { const w = ["clear", "cloudy", "rain", "storm", "fog"]; this.env.setWeather(w[Math.floor(Math.random() * w.length)] as any); this.notify("Weather forecast updated.", "info"); }
  }

  // ------------------------------------------------------------ VEHICLES UPDATE
  updateVehicles(dt: number) {
    const pl = this.player;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const near = Math.abs(v.x - pl.x) < 400 && Math.abs(v.z - pl.z) < 400;
      if (!near && !v.isPlayer) { v.group.visible = false; continue; }
      v.group.visible = true;
      if (!(v.ai === "parked" && v.totalSpeed < 0.05 && v.grounded && !v.dead && Math.abs(v.spin) < 0.01)) v.step(dt, this.world, this);
      else { v.vx = 0; v.vz = 0; }
      // burning
      if (v.dead && !v.wreck) {
        v.burnT += dt;
        if (v.kind === "heli") { /* falls */ if (v.y < this.world.groundAt(v.x, v.z, v.y + 5, true, 8) + 0.5 && !v.exploded) { this.blowUp(v); } }
        else {
          const hx = v.x + Math.sin(v.yaw) * v.def.l * 0.3, hz = v.z + Math.cos(v.yaw) * v.def.l * 0.3;
          if (Math.random() < 0.7) this.fx.fire.spawn(hx + rand(-0.4, 0.4), v.y + v.def.h * 0.6, hz + rand(-0.4, 0.4), rand(-0.5, 0.5), rand(1, 3), rand(-0.5, 0.5), rand(0.4, 0.8), 1.1, 0.3, [1, 0.6, 0.2, 0.9], [1, 0.2, 0.05, 0], -1, 0.5, 6);
          this.fx.smoke.spawn(hx, v.y + v.def.h, hz, rand(-0.5, 0.5), rand(2, 4), rand(-0.5, 0.5), 2.2, 0.8, 3.5, [0.1, 0.1, 0.1, 0.7], [0.3, 0.3, 0.3, 0], -0.5, 0.5);
          if (v.burnT > 4.0 && !v.exploded) this.blowUp(v);
        }
      } else if (v.hp < v.maxHp * 0.3 && !v.wreck && Math.random() < dt * 14) {
        const hx = v.x + Math.sin(v.yaw) * v.def.l * 0.3, hz = v.z + Math.cos(v.yaw) * v.def.l * 0.3;
        const dark = v.hp < v.maxHp * 0.15 ? 0.1 : 0.55;
        this.fx.smoke.spawn(hx, v.y + v.def.h * 0.7, hz, rand(-0.3, 0.3), rand(1, 2.5), rand(-0.3, 0.3), 1.6, 0.5, 2.2, [dark, dark, dark, 0.55], [dark + 0.2, dark + 0.2, dark + 0.2, 0], -0.4, 0.6);
      }
      // wheel smoke / skid
      if (v.grounded && v.kind === "car" || v.kind === "bike") {
        const slip = v.slip, sp = Math.abs(v.speed);
        const skidding = (slip > 4.5 && sp > 6) || (v.input.handbrake && sp > 8) || (v.input.brake > 0.5 && v.speed > 14 && v.speed > sp * 0.95 && sp > 16);
        if (skidding && v.y > -1 && !v.dead) {
          this.skidAcc += dt;
          if (this.skidAcc > 0.03) {
            this.skidAcc = 0;
            const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
            for (const wz of [-v.def.l * 0.3]) for (const sx of [-1, 1]) {
              const x = v.x + c * sx * v.def.w * 0.4 + s * wz, z = v.z - s * sx * v.def.w * 0.4 + c * wz;
              if (v.isPlayer || Math.hypot(x - pl.x, z - pl.z) < 80) { this.fx.skid.add(x, v.y, z, Math.atan2(v.vx, v.vz), 1.5); this.fx.smoke.spawn(x, v.y + 0.2, z, rand(-0.5, 0.5), rand(0.3, 1), rand(-0.5, 0.5), 0.8, 0.6, 2.2, [0.85, 0.85, 0.85, 0.35], [0.85, 0.85, 0.85, 0], -0.3, 1); }
            }
          }
        }
      }
      if (v.kind === "car" && v.driver && v.engineOn && !v.dead && Math.abs(v.x - pl.x) < 55 && Math.abs(v.z - pl.z) < 55 && Math.random() < dt * 7) {
        const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw), th = v.input.throttle;
        this.fx.smoke.spawn(v.x - sy * v.def.l * 0.52 + cy * v.def.w * 0.28, v.y + 0.32, v.z - cy * v.def.l * 0.52 - sy * v.def.w * 0.28, -sy * (1.2 + th) + rand(-0.2, 0.2), rand(0.2, 0.5), -cy * (1.2 + th) + rand(-0.2, 0.2), rand(1.0, 1.6), 0.12, 0.7, [0.75, 0.75, 0.78, 0.1 + th * 0.12], [0.8, 0.8, 0.82, 0], -0.1, 0.8, 7);
      }
      v.updateVisual(dt, this.env, this.time);
      // driver pose
      const d = v.driver;
      if (d) {
        d.human.pose(dt, { speed: 0, aim: !!d.aiming && d === this.player && d.def.type === "gun", aimPitch: 0, seated: true, driving: true, dead: d.dead, swim: false, crouch: false, melee: -1, twoHand: false, hasGun: d === this.player && !!d.weapon && d.def.type === "gun", lie: 0, roll: 0, bike: v.kind === "bike", sitIdle: v.kind === "heli" });
        d.human.hips.rotation.y = 0;
        d.x = v.x; d.z = v.z; d.y = v.y;
        d.group.visible = d === this.player ? this.camMode !== 2 || v.kind === "bike" : d.group.visible;
      }
    }
    // vehicle-vehicle collisions
    const n = this.vehicles.length;
    for (let i = 0; i < n; i++) {
      const a = this.vehicles[i]; if (!a.group.visible) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.vehicles[j]; if (!b.group.visible) continue;
        if (a.kind === "heli" || b.kind === "heli") continue;
        if (a.kind === "boat" !== (b.kind === "boat")) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const reach = (a.def.l + b.def.l) / 2 + 0.5;
        if (Math.abs(dx) > reach || Math.abs(dz) > reach || Math.abs(a.y - b.y) > 2.5) continue;
        this.collideVehicles(a, b);
      }
    }
  }
  collideVehicles(a: Vehicle, b: Vehicle) {
    const sa = Math.sin(a.yaw), ca = Math.cos(a.yaw), sb = Math.sin(b.yaw), cb = Math.cos(b.yaw);
    let best = 0, bnx = 0, bnz = 0, bpa = 0, bpb = 0;
    for (const oa of a.circles) for (const ob of b.circles) {
      const ax = a.x + sa * oa, az = a.z + ca * oa, bx = b.x + sb * ob, bz = b.z + cb * ob;
      const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz), rr = a.radius + b.radius + 1.0;
      if (d < rr) { const pen = rr - d; if (pen > best) { best = pen; bnx = d > 1e-4 ? dx / d : 1; bnz = d > 1e-4 ? dz / d : 0; bpa = oa; bpb = ob; } }
    }
    if (best <= 0) return;
    const ma = a.mass, mb = b.mass, tot = ma + mb;
    const aStatic = a.ai === "parked" && a.totalSpeed < 0.1 ? 0.35 : 1, bStatic = b.ai === "parked" && b.totalSpeed < 0.1 ? 0.35 : 1;
    // Enhanced separation with extra buffer and reduced friction to prevent multi-car pileups
    const pushA = best * (mb / tot) * 1.15;
    const pushB = best * (ma / tot) * 1.15;
    a.x -= bnx * pushA; a.z -= bnz * pushA; b.x += bnx * pushB; b.z += bnz * pushB;
    // Reduced inter-vehicle friction to prevent locking/stalling
    const rv = (b.vx - a.vx) * bnx + (b.vz - a.vz) * bnz;
    if (rv < 0) {
      const e = 0.25, j = -(1 + e) * rv / (1 / ma + 1 / mb);
      a.vx -= (j / ma) * bnx * aStatic * 0.8; a.vz -= (j / ma) * bnz * aStatic * 0.8;
      b.vx += (j / mb) * bnx * bStatic * 0.8; b.vz += (j / mb) * bnz * bStatic * 0.8;
      const imp = -rv;
      const la = bnx * ca - bnz * sa, lb = bnx * cb - bnz * sb;
      a.spin += bpa * la * imp * 0.05 * (mb / tot) * 2;
      b.spin -= bpb * lb * imp * 0.05 * (ma / tot) * 2;
      const soft = !a.isPlayer && !b.isPlayer && a.ai !== "mission" && b.ai !== "mission" ? 0.15 : 1;
        if (imp > 2.2) {
        a.damage(soft * (imp - 2) * 18 * (mb / tot) * 2, b.driver);
        b.damage(soft * (imp - 2) * 18 * (ma / tot) * 2, a.driver);
        this.onVehicleCrash(a.isPlayer ? a : b, imp, (a.x + b.x) / 2, a.y + 0.8, (a.z + b.z) / 2);
        for (const v of [a, b]) { if (v.ai === "traffic") v.panic = 3; if (v.ai === "parked") { v.ai = "traffic"; v.panic = 3; } }
        if ((a.isPlayer && b.ai === "police") || (b.isPlayer && a.ai === "police")) { if (imp > 6) this.reportCrime(1, "hit police", null, true); }
        if (a.driver && a.driver !== this.player && a.driver.kind === "civ" && Math.random() < 0.3) this.audio.play("beep", 0.3);
      }
    }
  }
  blowUp(v: Vehicle) {
    if (v.exploded) return;
    v.exploded = true; v.wreck = true;
    explode(this, v.x, v.y + 0.8, v.z, 8.5, 160, v.damagedBy || null);
    v.vy = 7; v.grounded = false; v.vx += rand(-2, 2); v.vz += rand(-2, 2);
    if (v.driver) { const d = v.driver; if (d === this.player) { this.exitVehicle(); damagePed(this, d, 250, null); } else killPed(this, d, v.damagedBy || null); v.driver = null; }
    for (const q of v.passengers) { if (!q.dead) killPed(this, q, v.damagedBy || null); }
    v.passengers = [];
    if (v.damagedBy === this.player && v.ai === "police") { this.reportCrime(3, "destroyed patrol car", null, true); }
    this.missions.onVehicleDestroyed?.(v);
  }

  // ------------------------------------------------------------ INTERACTION / PLACES
  interact() {
    const p = this.player;
    if (this.story.interact()) return;
    if (this.missions.tryInteract()) return;
    // vending
    for (const v of this.world.vending) {
      if (Math.hypot(v.x - p.x, v.z - p.z) < 1.9 && this.cash >= 150) { if (p.hp < p.maxHp) { this.addCash(-150); p.hp = Math.min(p.maxHp, p.hp + 30); this.audio.play("pickup"); this.notify("Bought a canned coffee (+HP)", "good"); } else this.notify("Health is full", "info"); return; }
    }
    const pl = this.nearPlace();
    if (pl) this.usePlace(pl);
  }
  nearPlace() {
    const p = this.player;
    let best: any = null, bd = 99;
    for (const pl of this.world.places) {
      if (pl.type === "landmark") continue;
      const d = Math.hypot(pl.x - p.x, pl.z - p.z);
      if (d < pl.r + 1.2 && d < bd) { bd = d; best = pl; }
    }
    return best;
  }
  placeLabel(pl: any) {
    switch (pl.type) {
      case "safehouse": return `Enter ${pl.name}`;
      case "gunshop": case "tailor": return `Browse ${pl.name}`;
      case "konbini": return `Shop at ${pl.name}`;
      case "hospital": return `Get treated at ${pl.name}`;
      case "paint": return `Respray & lose the heat (¥2,000)`;
      case "arcade": return `Play arcade`;
      case "pachinko": return `Play pachinko`;
      case "taxi": return `Start taxi shift`;
      case "heliport": return "Rent a helicopter (¥6,000)";
      case "marina": return "Rent a speedboat (¥3,000)";
      case "police": return "Police station";
      default: return pl.name;
    }
  }
  usePlace(pl: any) {
    const p = this.player;
    this.audio.play("ui");
    switch (pl.type) {
      case "safehouse": {
        const items = [{ id: "save", label: "Save Game", sub: "Store your progress", price: 0, kind: "action" }, { id: "sleep", label: "Sleep until morning", sub: "Skips to 07:00 and restores health", price: 0, kind: "action" }, { id: "wait", label: "Relax until evening", sub: "Skips to 19:00", price: 0, kind: "action" }];
        this.openShop(pl.name, items); break;
      }
      case "gunshop": {
        const items: any[] = WEAPONS.filter((w) => w.price > 0).map((w) => ({ id: "w_" + w.id, label: w.name, sub: p.weapons.some((s) => s.id === w.id) ? `Owned · Ammo ${w.ammoPrice ? "¥" + w.ammoPrice + " / refill" : ""}` : w.desc, price: p.weapons.some((s) => s.id === w.id) ? w.ammoPrice : w.price, kind: "weapon" }));
        items.push({ id: "armor", label: "Body Armor", sub: "+100 armor", price: 900, kind: "item" });
        this.openShop(pl.name, items); break;
      }
      case "konbini": this.openShop(pl.name, [{ id: "onigiri", label: "Onigiri & Green Tea", sub: "+40 health", price: 300, kind: "item" }, { id: "bento", label: "Deluxe Bento", sub: "Full health", price: 900, kind: "item" }, { id: "energy", label: "Energy Drink", sub: "+25% special ability", price: 500, kind: "item" }]); break;
      case "tailor": this.openShop(pl.name, [{ id: "o_jacket", label: "Random jacket color", sub: "Change your jacket", price: 400, kind: "outfit" }, { id: "o_top", label: "Random top color", sub: "Change your shirt", price: 250, kind: "outfit" }, { id: "o_bottom", label: "Random pants color", sub: "Change your pants", price: 250, kind: "outfit" }, { id: "o_hair", label: "New hair color", sub: "Barber", price: 300, kind: "outfit" }]); break;
      case "hospital": { const fee = 400; if (this.cash >= fee || p.hp >= p.maxHp) { if (p.hp < p.maxHp || p.armor < 100) { this.addCash(-fee); p.hp = p.maxHp; this.audio.play("pickup"); this.notify("Fully treated (-¥400)", "good"); } else this.notify("You're fine!", "info"); } else this.notify("Not enough cash", "bad"); break; }
      case "paint": {
        const v = p.vehicle; if (!v) { this.notify("Drive a car in to respray it", "info"); break; }
        break;
      }
      case "arcade": store.set({ screen: "arcade" }); this.pause("arcade"); break;
      case "pachinko": store.set({ screen: "pachinko" }); this.pause("pachinko"); break;
      case "taxi": this.missions.act.startTaxi(); break;
      case "heliport": if (this.cash >= 6000) { this.addCash(-6000); const v = spawnVehicle(this, "heli", pl.x + 6, pl.z, 0); v.y = this.world.groundAt(pl.x + 6, pl.z, 5); this.notify("Helicopter ready!", "good"); } else this.notify("Not enough cash", "bad"); break;
      case "marina": if (this.cash >= 3000) { this.addCash(-3000); const v = spawnVehicle(this, "boat", pl.x, pl.z - 14, 0); v.y = WATER_Y; this.notify("Speedboat ready at the dock!", "good"); } else this.notify("Not enough cash", "bad"); break;
    }
  }
  updatePlaces(rdt: number) {
    const p = this.player;
    let prompt = "";
    if (!p.dead && this.wheelMode === "none") {
      const veh = p.vehicle;
      if (veh) {
        for (const pl of this.world.places) if (pl.type === "paint" && Math.hypot(pl.x - veh.x, pl.z - veh.z) < 8) { prompt = `Hold still for Quick Paint (¥2,000)`; this.paintT = (this.paintT || 0) + (veh.totalSpeed < 2 ? rdt : 0); if (this.paintT > 2.2) { this.paintT = 0; if (this.cash >= 2000) { this.addCash(-2000); this.setWanted(0); veh.hp = veh.maxHp; veh.dead = false; veh.burnT = 0; veh.wreck = false; this.notify("Respray done. Heat gone.", "good"); this.audio.play("cash"); } else this.notify("Not enough cash", "bad"); } }
        if (!prompt) this.paintT = 0;
        if (!prompt && veh.def.id === "taxi" && veh.kind === "car") { const t = this.missions.act.taxiPrompt(); if (t) prompt = t; }
      } else {
        const m = this.story.prompt() || this.missions.prompt(); if (m) prompt = m;
        if (!prompt) { const pl = this.nearPlace(); if (pl) prompt = this.placeLabel(pl); }
        if (!prompt) for (const v of this.world.vending) if (Math.hypot(v.x - p.x, v.z - p.z) < 1.9) { prompt = "Buy a drink (¥150, +30 HP)"; break; }
        if (!prompt) { let bd = 99, bv: Vehicle | null = null; for (const v of this.vehicles) { const d = Math.hypot(v.x - p.x, v.z - p.z); if (d < 3.8 && d < bd && !v.wreck) { bd = d; bv = v; } } if (bv) prompt = bv.driver ? `Hijack ${bv.def.name}` : `Enter ${bv.def.name}`; }
      }
    }
    this.prompt = prompt;
  }
  paintT = 0;
  openShop(title: string, items: any[]) {
    store.set({ shop: { title, items }, screen: "shop" }); this.pause("shop");
  }
  shopBuy(id: string) {
    const p = this.player;
    const cur = store.get().shop;
    const find = (i: string) => cur?.items.find((q) => q.id === i);
    const it = find(id); if (!it) return;
    if (it.price > this.cash) { this.notify("Not enough cash", "bad"); this.audio.play("fail"); return; }
    const done = () => { this.audio.play("cash"); this.addCash(-it.price); };
    if (id === "save") { this.save(); this.notify("Game saved", "good"); this.audio.play("pickup"); return; }
    if (id === "sleep") { this.env.setHour(7); p.hp = p.maxHp; this.notify("You slept until morning", "info"); return; }
    if (id === "wait") { this.env.setHour(19); this.notify("It's evening in Tokyo", "info"); return; }
    if (id.startsWith("w_")) { const wid = id.slice(2); const w = WEAPON_BY_ID[wid]; done(); if (p.weapons.some((s) => s.id === wid)) { p.giveWeapon(wid, w.mag + w.reserve); } else { p.giveWeapon(wid); } this.notify(`${w.name} ready`, "good"); store.set({ shop: { ...cur!, items: cur!.items.map((q) => q.id === id ? { ...q, price: w.ammoPrice, sub: "Owned · refill ammo" } : q) } }); return; }
    if (id === "armor") { done(); p.armor = 100; return; }
    if (id === "onigiri") { done(); p.hp = Math.min(p.maxHp, p.hp + 40); return; }
    if (id === "bento") { done(); p.hp = p.maxHp; return; }
    if (id === "energy") { done(); this.ability = Math.min(1, this.ability + 0.25); return; }
    if (id.startsWith("o_")) { done(); const col = () => "#" + new THREE.Color().setHSL(Math.random(), 0.6, 0.45).getHexString(); const o = { ...p.human.outfit }; if (id === "o_jacket" || id === "o_top") o.tintTop = col(); if (id === "o_bottom") o.tintBottom = col(); if (id === "o_hair") o.tintHair = col(); this.rebuildHuman(p, o); return; }
  }
  rebuildHuman(p: Ped, o: any) {
    const parent = p.group.parent; const old = p.human;
    const h = new Human(o); h.root.position.copy(old.root.position); h.root.rotation.copy(old.root.rotation);
    parent?.remove(old.root); old.dispose(); parent?.add(h.root); p.human = h; p.group = h.root; h.setGun(p.weapon?.id ?? null);
    h.setShadows(true);
  }

  // ------------------------------------------------------------ DEATH / RESPAWN
  onPlayerDeath() {
    const p = this.player;
    this.stats.deaths++;
    this.deadT = 0; this.abilityActive = false; this.aiming = false;
    store.set({ wasted: "wasted" });
    this.audio.play("wasted");
    if (p.vehicle) { const v = p.vehicle; p.vehicle = null; v.driver = null; v.isPlayer = false; v.model.lean.remove(p.group); this.scene.add(p.group); p.x = v.x; p.z = v.z; p.y = v.y; }
    this.missions.onPlayerDeath?.();
  }
  onBusted() {
    const p = this.player;
    if (p.dead) return;
    this.stats.busted++;
    p.dead = true; p.state = "dead"; p.hp = 0; this.deadT = 0; this.bustT = 0;
    store.set({ wasted: "busted" });
    this.audio.play("fail");
    this.missions.onPlayerDeath?.();
  }
  respawn() {
    const p = this.player;
    const busted = store.get().wasted === "busted";
    const type = busted ? "police" : "hospital";
    let best: any = null, bd = 1e9;
    for (const pl of this.world.places) if (pl.type === type) { const d = Math.hypot(pl.x - p.x, pl.z - p.z); if (d < bd) { bd = d; best = pl; } }
    const fee = busted ? Math.min(Math.floor(this.cash * 0.1), 2500) : Math.min(Math.floor(this.cash * 0.05) + 200, 1500);
    this.addCash(-fee);
    p.dead = false; p.hp = p.maxHp; p.armor = 0; p.state = "player"; p.fallen = 0; p.stun = 0; p.reloadT = 0; p.swim = false; p.group.visible = true;
    p.x = best.x + 1.5; p.z = best.z + 1.5; p.y = this.world.groundAt(p.x, p.z, 5); p.vy = 0; p.vx = 0; p.vz = 0;
    p.human.tilt.rotation.x = 0; p.human.lieSmooth = 0;
    if (busted) { p.weapons = p.weapons.filter((w) => w.id === "fist"); p.cur = 0; this.ensureLoadout(p); p.selectWeapon("pistol"); }
    this.setWanted(0);
    for (const q of this.peds) if (q.kind === "cop" || q.kind === "swat") { q.hostile = false; }
    store.set({ wasted: "none" });
    this.notify(busted ? `Released from custody. Fees: ${fmtMoney(fee)}` : `Treated at ${best.name}. Fees: ${fmtMoney(fee)}`, "info");
    this.camYaw = p.yaw; this.camOff = 0;
    this.fadeTo(0);
    this.missions.onRespawn?.();
  }

  // ------------------------------------------------------------ MARKERS
  makeMarkers() {
    const geo = new THREE.CylinderGeometry(1.6, 1.6, 60, 14, 1, true);
    for (let i = 0; i < 22; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.visible = false; m.renderOrder = 6; this.scene.add(m); this.markerPool.push(m);
    }
  }
  updateMarkers(rdt: number) {
    const p = this.player;
    const list: { x: number; z: number; color: number; r?: number; y?: number }[] = [];
    for (const pl of this.world.places) {
      if (pl.type === "landmark" || pl.type === "police" || pl.type === "hospital") continue;
      if (Math.hypot(pl.x - p.x, pl.z - p.z) < 160) list.push({ x: pl.x, z: pl.z, color: this.placeColor(pl.type) });
    }
    for (const m of [...this.missions.markers(), ...this.story.markers()]) if (Math.hypot(m.x - p.x, m.z - p.z) < 400) list.push(m);
    if (this.waypoint) list.push({ x: this.waypoint.x, z: this.waypoint.z, color: 0xffee33 });
    this.markers = list;
    this.markerPool.forEach((mesh, i) => {
      const m = list[i];
      if (!m) { mesh.visible = false; return; }
      mesh.visible = true;
      mesh.position.set(m.x, (m.y ?? this.world.groundAt(m.x, m.z, 40)) + 30, m.z);
      (mesh.material as THREE.MeshBasicMaterial).color.setHex(m.color).multiplyScalar(1.4);
      const s = m.r ?? 1; mesh.scale.set(s, 1, s);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.07 * Math.sin(this.time * 4 + i);
      mesh.rotation.y += rdt;
    });
  }
  placeColor(t: string) { return ({ safehouse: 0x4dd2ff, gunshop: 0xff5a4a, konbini: 0x4aff7a, tailor: 0xff7ad8, paint: 0xffa030, arcade: 0xb06aff, pachinko: 0xffd24a, stunt: 0xff3df0, taxi: 0xf0c020, heliport: 0x9affff, marina: 0x4a9aff } as any)[t] ?? 0xffffff; }

  // ------------------------------------------------------------ FX
  updateFx(dt: number, rdt: number) {
    this.fx.smoke.update(dt); this.fx.fire.update(dt); this.fx.tracers.update(rdt);
    // rain ripples on the asphalt
    if (this.env.rainAmt > 0.25) {
      const p = this.player;
      const n = Math.floor(this.env.rainAmt * 3 + Math.random());
      for (let k = 0; k < n; k++) {
        const x = p.x + rand(-16, 16), z = p.z + rand(-16, 16);
        this.fx.smoke.spawn(x, this.world.groundAt(x, z, 3) + 0.06, z, 0, 0, 0, 0.5, 0.12, 0.55 as any, [0.8, 0.88, 1, 0.5] as any, [0.8, 0.88, 1, 0] as any, 0, 0, 4, 0);
      }
    }
    this.ambientFx(dt);
    // distant vehicles switch to lighter geometry
    for (const v of this.vehicles) v.model.setFar(v !== this.player?.vehicle && Math.hypot(v.x - this.camera.position.x, v.z - this.camera.position.z) * this.zoomK > 55);
    // police light flashes
    let k = 0;
    for (const v of this.vehicles) {
      if (v.sirenOn && v.model.siren && !v.dead && k < 2 && Math.hypot(v.x - this.camera.position.x, v.z - this.camera.position.z) < 70) {
        const l = this.env.policeLights[k++]; l.position.set(v.x, v.y + 3, v.z);
        const ph = Math.floor(this.time * 6) % 2; l.color.setHex(ph ? 0x2255ff : 0xff2222); l.intensity = 120;
      }
    }
    for (; k < 2; k++) this.env.policeLights[k].intensity = 0;
    void rdt;
  }

  // ------------------------------------------------------------ CAMERA
  get scoped() { return this.aiming && !this.player?.vehicle && this.player?.def.id === "sniper"; }
  updateCamera(rdt: number) {
    const p = this.player, cam = this.camera;
    const v = p.vehicle;
    let tx = p.x, ty = p.y + 1.55, tz = p.z;
    let dist = 4.3, fovT = settings.fov;
    let shoulder = 0;
    if (v) {
      tx = v.x; ty = v.y + v.def.h * 0.8 + 0.6; tz = v.z;
      const sp = v.totalSpeed;
      dist = (v.kind === "heli" ? 17 : v.def.l * 1.15 + 3.8) * (this.camMode === 1 ? 0.7 : 1) + sp * 0.03;
      fovT = settings.fov + clamp(sp * 0.35, 0, 22);
      // chase camera: LOCKED to the vehicle heading. The mouse only adds a temporary look-around offset that eases back.
      if (v.kind === "heli") this.camBase += wrapPi(v.yaw - this.camBase) * Math.min(1, rdt * 2.4);
      else {
        let target = v.yaw;
        if (sp > 6 && v.speed > 0) target = v.yaw + wrapPi(Math.atan2(v.vx, v.vz) - v.yaw) * 0.35; // lean into drifts
        this.camBase += wrapPi(target - this.camBase) * Math.min(1, rdt * 8);
      }
      if (this.lookBack) this.camOff = damp(this.camOff, this.camOff < 0 ? -Math.PI : Math.PI, 12, rdt);
      else if (this.lastMouseT > 0.9) { this.camOff = damp(this.camOff, 0, 3.2, rdt); this.camPitch = damp(this.camPitch, 0.2, 2.6, rdt); }
      this.camYaw = this.camBase + this.camOff;
    } else {
      if (this.aiming) { dist = 2.2; shoulder = 0.75; fovT = settings.fov / Math.min(def_zoom(p), 2.4); }
      else if (p.crouch) { ty -= 0.45; dist = 3.8; }
      if (p.def.id === "sniper" && this.aiming) { dist = 0.1; shoulder = 0; fovT = this.down("ShiftLeft") ? 3 : 7; ty = p.y + 1.6; }
      if (p.swim) { ty = p.y + 1.2; }
    }
    this.fovCur = damp(this.fovCur, fovT, 7, rdt);
    cam.fov = this.fovCur; cam.updateProjectionMatrix();
    this.zoomK = this.scoped ? Math.tan((this.fovCur * Math.PI) / 360) / Math.tan((settings.fov * Math.PI) / 360) : 1;
    if (this.scene.fog) { const f = this.scene.fog as THREE.FogExp2; if (this.scoped) { f.density = Math.min(f.density, 0.00025); } }
    if (this.gradePass) { const u = this.gradePass.material.uniforms; u.grain.value = this.scoped ? 0 : 0.02; u.chroma.value = this.scoped ? 0 : 0.002; u.vignette.value = this.scoped ? 0 : 0.22; }
    const cy = Math.cos(this.camPitch), sy = Math.sin(this.camPitch);
    // forward direction (looking from camera): yaw rotates around Y
    const fx = Math.sin(this.camYaw) * cy, fz = Math.cos(this.camYaw) * cy, fy = -sy;
    let px: number, py: number, pz: number;
    if (v && this.camMode === 2 && v.kind !== "heli") {
      // hood / cockpit camera
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
      px = v.x + s * v.def.l * 0.12 - c * 0.35; py = v.y + v.def.h * 0.78; pz = v.z + c * v.def.l * 0.12 + s * 0.35 * 0;
      cam.position.set(px, py, pz);
      { const yl = v.yaw + this.camOff; cam.lookAt(px + Math.sin(yl) * 10, py + 0.2 - this.camPitch * 4, pz + Math.cos(yl) * 10); }
      if (p.group) p.group.visible = false;
    } else {
      const rx = -Math.cos(this.camYaw), rz = Math.sin(this.camYaw);
      const ox = tx - fx * dist + rx * shoulder, oy = ty - fy * dist + 0.1, oz = tz - fz * dist + rz * shoulder;
      // collision: pull the camera in front of walls (instant in, smooth out) so it never clips through geometry
      const dx = ox - tx, dy = oy - ty, dz = oz - tz, dl = Math.hypot(dx, dy, dz) || 1;
      let tcl = this.world.rayStatic(tx, ty, tz, dx / dl, dy / dl, dz / dl, dl + 0.3, true);
      tcl = tcl < dl + 0.3 ? Math.max(0.5, tcl - 0.35) : dl;
      const wantFrac = tcl / dl;
      this.camFrac = wantFrac < this.camFrac ? wantFrac : damp(this.camFrac, wantFrac, 6, rdt);
      if (this.camSnap) this.camFrac = wantFrac;
      const use = dl * Math.min(1, this.camFrac);
      px = tx + (dx / dl) * use; pz = tz + (dz / dl) * use;
      py = Math.max(this.world.groundAt(px, pz, ty) + 0.4, ty + (dy / dl) * use);
      cam.position.set(px, py, pz);
      const sh = this.scoped ? 0 : this.camShake * 0.18;
      if (sh > 0.001) cam.position.add(new THREE.Vector3(rand(-sh, sh), rand(-sh, sh), rand(-sh, sh)));
      // the view direction is EXACTLY (yaw, pitch): mouse up/down/left/right always matches what the camera does,
      // and the crosshair ray (screen centre) is the same ray used for shooting
      cam.lookAt(px + fx * 50, py + fy * 50 + this.camKick * (this.scoped ? 0.3 : 2.5), pz + fz * 50);
      if (p.group && !v) p.group.visible = !(p.def.id === "sniper" && this.aiming);
    }
    // keep sun shadow centred
    this.camSnap = false;
    if (this.camSnapNext) { this.camSnap = true; this.camSnapNext = false; }
  }
  camSmooth = new THREE.Vector3(); camSnap = true; camSnapNext = false; camFrac = 1; camBase = 0; camOff = 0;

  // ------------------------------------------------------------ AUDIO
  updateAudio(rdt: number) {
    const a = this.audio; if (!a.ctx) return;
    const p = this.player, v = p.vehicle;
    if (v && !v.dead) {
      const ratio = clamp(Math.abs(v.speed) / v.def.maxSpeed, 0, 1.1);
      a.setEngine(true, v.kind === "heli" ? clamp(v.rotorSpin / 28, 0, 1) : ratio, v.input.throttle, v.kind, v.def.id === "super" ? 1.4 : v.def.id === "truck" || v.def.id === "bus" ? 0.7 : 1);
      a.setSkid(v.kind === "car" && v.grounded && (v.slip > 4 || (v.input.handbrake && Math.abs(v.speed) > 6)) ? clamp(v.slip / 10, 0.3, 1) : 0);
    } else { a.setEngine(false, 0, 0, "car"); a.setSkid(0); }
    // siren loudness = nearest police
    let near = 999; for (const q of this.vehicles) if (q.sirenOn && !q.dead) near = Math.min(near, Math.hypot(q.x - this.camera.position.x, q.z - this.camera.position.z));
    a.setSiren(near < 400 ? clamp(1 - near / 400, 0, 1) ** 1.5 : 0, this.wanted >= 3);
    let moving = 0; for (const q of this.vehicles) if (q.totalSpeed > 3) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < 60) moving += 1 - d / 60; }
    a.setAmbience(this.env.rainAmt, this.env.night, clamp(moving / 5, 0, 1), clamp(Math.abs(v ? v.speed : 0) / 40, 0, 1), 0);
    void rdt;
  }

  // ------------------------------------------------------------ HUD DATA
  updateHudData(rdt: number) {
    // notices
    for (const n of this.notices) n.ttl -= rdt;
    this.notices = this.notices.filter((n) => n.ttl > 0);
    if (this.subT > 0) { this.subT -= rdt; if (this.subT <= 0) this.subtitle = null; }
    if (this.bannerT > 0) { this.bannerT -= rdt; if (this.bannerT <= 0) this.banner = null; }
    this.districtT += rdt;
    this.accHud += rdt;
    if (this.accHud < 0.09) { this.drawMinimap(); return; }
    this.accHud = 0;
    const p = this.player, v = p.vehicle, def = p.def, w = p.weapon;
    const d = DISTRICTS[districtAtXZ(p.x, p.z)];
    const wantedFlash = this.wanted > 0 && (this.searching ? Math.floor(this.time * 3) % 2 === 0 : false);
    const station = this.radioIdx >= 0 ? STATIONS[this.radioIdx] : null;
    const m = this.missions;
    store.set({
      health: p.hp, maxHealth: p.maxHp, armor: p.armor, cash: this.cash, wanted: this.wanted, wantedFlash, searching: this.searching, fps: this.hudFps,
      clock: this.env.clockStr, weather: this.env.weatherName, day: this.env.day, district: d.name, districtJp: d.jp,
      weapon: def.name, weaponId: def.id, weaponType: def.type, ammoMag: w ? w.mag : 0, ammoRes: w ? w.res : 0,
      inVehicle: !!v, vehName: v?.def.name ?? "", speed: v ? Math.abs(v.speed) * 3.6 : 0, vehHp: v ? v.hp / v.maxHp : 1, flying: v?.kind === "heli", alt: v ? v.y : 0,
      radio: station ? station.name : "Radio Off", radioFreq: station?.freq ?? "", radioColor: station?.color ?? "#888", nowPlaying: this.nowPlaying,
      objective: m.objective(), objectiveSub: m.objectiveSub(), missionName: m.name(), timer: m.timer(), subtitle: this.subtitle, prompt: this.prompt, notices: this.notices.map((n) => ({ ...n })), banner: this.banner,
      ability: this.ability, abilityActive: this.abilityActive, charId: p.charId,
      chars: this.chars.map((c) => ({ id: c.charId, name: c.name, color: CHARACTERS.find((q) => q.id === c.charId)!.color, hp: c.hp / c.maxHp })),
      weapons: WEAPONS.map((wd) => { const s = p.weapons.find((q) => q.id === wd.id); return { id: wd.id, name: wd.name, mag: s?.mag ?? 0, res: s?.res ?? 0, owned: !!s, slot: wd.slot }; }),
      aiming: this.aiming, scope: this.scoped, aimLock: !!this.aimLock && !this.player.vehicle, hitMarker: this.hitMarker, race: m.act.raceHud(), collectibles: m.act.packagesFound, stunts: m.act.stuntsDone.size,
      fade: this.fade, focusFx: this.focusFx, rageFx: this.rageFx, damageFlash: this.damageFlash, waypoint: !!this.waypoint, hudVisible: settings.showHud, checkpointDist: 0,
    });
    this.drawMinimap();
  }

  drawMinimap() {
    const c = this.minimap; if (!c) return;
    const g = c.getContext("2d")!; const S = c.width;
    const p = this.player, base = this.world.mapCanvas;
    if (!base) return;
    const scale = 0.62 * (p.vehicle ? Math.max(0.5, 1 - p.vehicle.totalSpeed * 0.008) : 1) * (S / 190);
    const ext = 2700, k = base.width / ext; // px per metre
    g.save();
    g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = "#0d2036"; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    const rot = settings.minimapRot ? this.camYaw : Math.PI;
    g.rotate(rot - Math.PI + 0.0);
    g.scale(scale, scale);
    g.drawImage(base, -(p.x + ext / 2) * k / 1, -(p.z + ext / 2) * k / 1, base.width, base.height);
    // world to minimap helper in local: (x - p.x)*k
    const toL = (x: number, z: number) => [(x - p.x) * k, (z - p.z) * k];
    // markers
    g.font = "bold 22px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    const dot = (x: number, z: number, col: string, r = 6, ring = false) => { let [a, b] = toL(x, z); const dd = Math.hypot(a, b), lim = (S / 2 - 14) / scale; if (dd > lim) { a = a / dd * lim; b = b / dd * lim; } g.beginPath(); g.arc(a, b, r / scale * 0.9, 0, Math.PI * 2); if (ring) { g.strokeStyle = col; g.lineWidth = 3 / scale; g.stroke(); } else { g.fillStyle = col; g.fill(); } };
    for (const pl of this.world.places) { if (pl.type === "landmark" || pl.type === "police" || pl.type === "hospital") continue; dot(pl.x, pl.z, "#" + this.placeColor(pl.type).toString(16).padStart(6, "0"), 6); }
    for (const m of [...this.missions.markers(), ...this.story.markers()]) dot(m.x, m.z, "#" + m.color.toString(16).padStart(6, "0"), 9, false);
    if (this.waypoint) dot(this.waypoint.x, this.waypoint.z, "#ffee33", 8, true);
    for (const q of this.peds) if (!q.dead && (q.kind === "cop" || q.kind === "swat") && Math.hypot(q.x - p.x, q.z - p.z) < 160) dot(q.x, q.z, this.wanted ? (Math.floor(this.time * 4) % 2 ? "#ff3030" : "#3060ff") : "#4060d0", 4);
    for (const q of this.vehicles) if (q.ai === "police" && !q.dead && Math.hypot(q.x - p.x, q.z - p.z) < 220) dot(q.x, q.z, this.wanted ? (Math.floor(this.time * 4) % 2 ? "#ff3030" : "#3060ff") : "#4060d0", 5);
    for (const q of this.peds) if (q.objective && !q.dead) dot(q.x, q.z, "#ff4040", 6);
    for (const q of this.vehicles) if (q.tag === "target") dot(q.x, q.z, "#ff4040", 7);
    if (this.wanted > 0 && this.searching) { const [a, b] = toL(this.lastKnown.x, this.lastKnown.z); g.beginPath(); g.arc(a, b, 120 * k, 0, Math.PI * 2); g.strokeStyle = Math.floor(this.time * 3) % 2 ? "rgba(255,60,60,0.9)" : "rgba(60,90,255,0.9)"; g.lineWidth = 4 / scale; g.stroke(); }
    // player arrow
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.translate(S / 2, S / 2);
    const heading = p.vehicle ? p.vehicle.yaw : p.yaw;
    g.rotate(-(heading - rot + Math.PI) * 1 + Math.PI);
    g.rotate(0);
    g.fillStyle = "#fff"; g.strokeStyle = "#000"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  // ------------------------------------------------------------ SAVE / LOAD
  save() {
    try {
      const data = {
        v: 1, cash: this.cash, stats: this.stats, hour: this.env.hour, day: this.env.day, char: this.player.charId, ability: this.ability,
        chars: this.chars.map((c) => ({ id: c.charId, x: c.x, z: c.z, hp: c.hp, armor: c.armor, weapons: c.weapons, cur: c.cur, outfit: c.human.outfit })),
        missions: this.missions.serialize(),
        story: this.story.serialize(),
      };
      localStorage.setItem("neon-syndicate-save", JSON.stringify(data));
      store.set({ stats: this.statsView() });
    } catch { /* ignore */ }
  }
  hasSave() { try { return !!localStorage.getItem("neon-syndicate-save"); } catch { return false; } }
  loadSave(): boolean {
    try {
      const raw = localStorage.getItem("neon-syndicate-save"); if (!raw) return false;
      const d = JSON.parse(raw);
      this.cash = d.cash; this.stats = { ...this.stats, ...d.stats }; this.env.setHour(d.hour); this.env.day = d.day || 1; this.ability = d.ability || 0;
      for (const s of d.chars) { const c = this.chars.find((q) => q.charId === s.id); if (!c) continue; c.x = s.x; c.z = s.z; c.hp = c.maxHp; c.armor = s.armor; c.weapons = s.weapons; c.cur = s.cur; this.ensureLoadout(c); c.y = this.world.groundAt(c.x, c.z, 5); c.dead = false; c.syncGun(); if (s.outfit) this.rebuildHuman(c, { ...c.human.outfit, ...s.outfit }); }
      this.missions.load(d.missions);
      this.story.load(d.story);
      this.switchChar(d.char, true);
      this.spawnPersonalVehicle("ren", "sport", "#e4002b"); this.spawnPersonalVehicle("goro", "suv", "#1b1b20"); this.spawnPersonalVehicle("mika", "scooter", "#c84bff");
      return true;
    } catch { return false; }
  }
  statsView() {
    const s = this.stats;
    return { "Play time": Math.floor(s.playTime / 60) + " min", Kills: s.kills, "Cop kills": s.copKills, "Distance": Math.floor(s.distance / 1000 * 10) / 10 + " km", "Stunt jumps": this.missions.act.stuntsDone.size + "/10", "Lucky cats": this.missions.act.packagesFound + "/30", "Missions": this.missions.completedCount() + "/" + this.missions.total(), "Max wanted": s.maxWanted, Deaths: s.deaths, Busted: s.busted, Cash: fmtMoney(this.cash) };
  }
  quitToTitle() {
    this.story.abort();
    this.save();
    this.mode = "title"; this.paused = false; this.audio.stopAll(); this.audio.setEngine(false, 0, 0, "car"); this.audio.setSiren(0, false); this.audio.setSkid(0);
    for (const v of [...this.vehicles]) removeVehicle(this, v);
    for (const q of [...this.peds]) if (!this.chars.includes(q)) removePed(this, q);
    this.setWanted(0); this.camTitleT = 0;
    store.set({ screen: "title", wasted: "none" });
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
function def_zoom(p: Ped) { return p.def.zoom || 1; }

export const game = new Game();
void ZERO; void pick; void lerp; void bodyMat; void VEHICLES; void spawnPed; void makeCivOutfit; void makeGangOutfit; void dropPickup; void WEAPON_BY_ID;
