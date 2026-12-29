import { STATIONS } from "./config";
import { pick, rand, clamp } from "./util";

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const CH: Record<string, number[]> = { maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], dom7: [0, 4, 7, 10], min: [0, 3, 7], maj: [0, 4, 7], min9: [0, 3, 7, 10, 14], sus: [0, 5, 7, 10] };
const TITLES = ["Neon Rain", "Midnight Taxi", "Skyline Dreams", "Last Train Home", "Crossing at 3AM", "Lantern Street", "Bay Lights", "Electric Koi", "Velvet Tokyo", "Chrome Sakura", "Moonlit Overpass", "Static Hearts", "Paper Umbrella", "Neon Ronin", "Rush Hour Blues", "Tower Lights", "Underpass", "Shinkansen Sky", "City Never Sleeps", "Afterglow District"];
const ARTISTS = ["Aoi Hoshino", "The Paper Lanterns", "Kaito & Moon", "DJ Tanuki", "Mizuki Rei", "Night Koi", "Sakura Circuit", "Yuzu Park", "Tokyo Static", "The Ramen Kings", "Hana Voltage", "Ginza Ghost"];

export class GameAudio {
  ctx: AudioContext | null = null;
  master!: GainNode; sfx!: GainNode; music!: GainNode; amb!: GainNode;
  noise!: AudioBuffer;
  echo!: DelayNode; echoGain!: GainNode;
  eng1!: OscillatorNode; eng2!: OscillatorNode; engGain!: GainNode; engFilt!: BiquadFilterNode;
  skidG!: GainNode; sirenOsc!: OscillatorNode; sirenGain!: GainNode; sirenLfo!: OscillatorNode;
  rainG!: GainNode; cityG!: GainNode; bugG!: GainNode; trafficG!: GainNode; windG!: GainNode;
  hornOsc: OscillatorNode[] = []; hornG!: GainNode;
  station = -1; nextT = 0; step = 0; bar = 0; timer: any = null;
  bpm = 100; key = 57; prog: [number, string][] = []; motif: (number | null)[] = []; trackName = ""; trackStart = 0;
  onTrack: ((s: string) => void) | null = null;
  ready = false;
  vols = { master: 0.8, music: 0.7, sfx: 0.9 };
  lastSfx: Record<string, number> = {};

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = (window.AudioContext || (window as any).webkitAudioContext);
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
    this.master.disconnect(); this.master.connect(comp); comp.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.music = ctx.createGain(); this.amb = ctx.createGain();
    this.sfx.connect(this.master); this.music.connect(this.master); this.amb.connect(this.master);
    this.echo = ctx.createDelay(1); this.echo.delayTime.value = 0.19; this.echoGain = ctx.createGain(); this.echoGain.gain.value = 0.2;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1800;
    this.sfx.connect(this.echo); this.echo.connect(lp); lp.connect(this.echoGain); this.echoGain.connect(this.master); this.echoGain.connect(this.echo);
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;
    // engine
    this.eng1 = ctx.createOscillator(); this.eng1.type = "sawtooth"; this.eng2 = ctx.createOscillator(); this.eng2.type = "square";
    this.engFilt = ctx.createBiquadFilter(); this.engFilt.type = "lowpass"; this.engFilt.frequency.value = 500;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.eng1.connect(this.engFilt); this.eng2.connect(this.engFilt); this.engFilt.connect(this.engGain); this.engGain.connect(this.sfx);
    this.eng1.start(); this.eng2.start();
    // skid
    const skid = ctx.createBufferSource(); skid.buffer = nb; skid.loop = true;
    const sf = ctx.createBiquadFilter(); sf.type = "bandpass"; sf.frequency.value = 2200; sf.Q.value = 3;
    this.skidG = ctx.createGain(); this.skidG.gain.value = 0; skid.connect(sf); sf.connect(this.skidG); this.skidG.connect(this.sfx); skid.start();
    // siren
    this.sirenOsc = ctx.createOscillator(); this.sirenOsc.type = "square"; this.sirenLfo = ctx.createOscillator(); this.sirenLfo.frequency.value = 0.55;
    const lg = ctx.createGain(); lg.gain.value = 260; this.sirenLfo.connect(lg); lg.connect(this.sirenOsc.frequency); this.sirenOsc.frequency.value = 850;
    const sirenF = ctx.createBiquadFilter(); sirenF.type = "lowpass"; sirenF.frequency.value = 1800;
    this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0; this.sirenOsc.connect(sirenF); sirenF.connect(this.sirenGain); this.sirenGain.connect(this.sfx);
    this.sirenOsc.start(); this.sirenLfo.start();
    // horn
    this.hornG = ctx.createGain(); this.hornG.gain.value = 0; this.hornG.connect(this.sfx);
    for (const f of [392, 494]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; const hf = ctx.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 1500; o.connect(hf); hf.connect(this.hornG); o.start(); this.hornOsc.push(o); }
    // ambience beds
    const mkNoise = (type: BiquadFilterType, freq: number, q = 0.7) => {
      const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ctx.createGain(); g.gain.value = 0;
      s.connect(f); f.connect(g); g.connect(this.amb); s.start(Math.random()); return g;
    };
    this.rainG = mkNoise("highpass", 1800); this.cityG = mkNoise("lowpass", 380); this.trafficG = mkNoise("bandpass", 220, 0.6); this.windG = mkNoise("bandpass", 600, 0.4);
    // insects
    const bug = ctx.createOscillator(); bug.frequency.value = 4300; const bugAM = ctx.createOscillator(); bugAM.frequency.value = 14; const bam = ctx.createGain(); bam.gain.value = 0.5;
    this.bugG = ctx.createGain(); this.bugG.gain.value = 0; const bg2 = ctx.createGain(); bg2.gain.value = 0.5;
    bugAM.connect(bam); bam.connect(bg2.gain); bug.connect(bg2); bg2.connect(this.bugG); this.bugG.connect(this.amb); bug.start(); bugAM.start();
    this.setVolumes(this.vols.master, this.vols.music, this.vols.sfx);
    this.ready = true;
  }
  setVolumes(m: number, mu: number, s: number) {
    this.vols = { master: m, music: mu, sfx: s };
    if (!this.ctx) return;
    this.master.gain.value = m; this.music.gain.value = mu * 0.9; this.sfx.gain.value = s; this.amb.gain.value = s * 0.8;
  }
  private env(g: GainNode, t: number, a: number, peak: number, d: number) {
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  private nz(t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, vol: number, dest: AudioNode, pan = 0, q = 1) {
    const ctx = this.ctx!; const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); f.Q.value = q;
    const g = ctx.createGain(); this.env(g, t, 0.003, vol, dur);
    s.connect(f); f.connect(g);
    if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); p.connect(dest); } else g.connect(dest);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  private tone(t: number, freq: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode, f1 = freq, pan = 0) {
    const ctx = this.ctx!; const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain(); this.env(g, t, 0.004, vol, dur); o.connect(g);
    if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); p.connect(dest); } else g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }
  /** 3D-ish one shot: vol 0..1, pan -1..1 */
  play(name: string, vol = 1, pan = 0) {
    if (!this.ctx || vol < 0.01) return;
    const ctx = this.ctx, t = ctx.currentTime, d = this.sfx;
    const now = performance.now();
    if (this.lastSfx[name] && now - this.lastSfx[name] < 35 && name !== "explosion") return;
    this.lastSfx[name] = now;
    switch (name) {
      case "pistol": this.nz(t, 0.14, "bandpass", 2600, 500, 0.8 * vol, d, pan, 0.8); this.tone(t, 180, 0.1, "sine", 0.5 * vol, d, 60, pan); break;
      case "smg": this.nz(t, 0.09, "bandpass", 3000, 700, 0.6 * vol, d, pan, 0.9); this.tone(t, 220, 0.07, "sine", 0.35 * vol, d, 80, pan); break;
      case "rifle": this.nz(t, 0.16, "bandpass", 2000, 400, 0.85 * vol, d, pan, 0.7); this.tone(t, 150, 0.14, "sine", 0.6 * vol, d, 50, pan); break;
      case "shotgun": this.nz(t, 0.35, "lowpass", 2400, 160, 1.0 * vol, d, pan, 0.6); this.tone(t, 110, 0.25, "sine", 0.9 * vol, d, 35, pan); break;
      case "sniper": this.nz(t, 0.55, "bandpass", 1600, 200, 1.0 * vol, d, pan, 0.5); this.tone(t, 90, 0.5, "sine", 1.0 * vol, d, 28, pan); break;
      case "rpg": this.nz(t, 0.7, "lowpass", 2000, 200, 0.7 * vol, d, pan); break;
      case "explosion": this.nz(t, 2.2, "lowpass", 1400, 50, 1.4 * vol, d, pan * 0.5, 0.5); this.tone(t, 70, 1.8, "sine", 1.3 * vol, d, 22, pan * 0.5); this.nz(t + 0.08, 0.9, "bandpass", 600, 100, 0.6 * vol, d, pan); break;
      case "punch": this.nz(t, 0.09, "lowpass", 900, 200, 0.7 * vol, d, pan); this.tone(t, 130, 0.08, "sine", 0.5 * vol, d, 60, pan); break;
      case "slash": this.nz(t, 0.2, "bandpass", 3500, 900, 0.5 * vol, d, pan, 2); break;
      case "hit": this.nz(t, 0.05, "bandpass", 1200, 600, 0.5 * vol, d, pan); break;
      case "ricochet": this.nz(t, 0.12, "highpass", 5000, 3000, 0.35 * vol, d, pan, 4); this.tone(t, 2400, 0.1, "triangle", 0.1 * vol, d, 1600, pan); break;
      case "glass": for (let i = 0; i < 5; i++) this.nz(t + i * 0.03, 0.15, "highpass", 5000 + Math.random() * 3000, 3000, 0.25 * vol, d, pan, 3); break;
      case "crash": this.nz(t, 0.35, "lowpass", 1500, 120, 1.0 * vol, d, pan); this.tone(t, 90, 0.25, "square", 0.5 * vol, d, 40, pan); break;
      case "scrape": this.nz(t, 0.25, "bandpass", 2400, 1200, 0.3 * vol, d, pan, 3); break;
      case "pickup": this.tone(t, 880, 0.1, "square", 0.18, d, 880); this.tone(t + 0.08, 1320, 0.14, "square", 0.18, d, 1320); break;
      case "cash": this.tone(t, 1200, 0.08, "triangle", 0.25, d); this.tone(t + 0.07, 1800, 0.18, "triangle", 0.25, d); break;
      case "reload": this.nz(t, 0.05, "bandpass", 2000, 1500, 0.4 * vol, d); this.nz(t + 0.35, 0.06, "bandpass", 1500, 1000, 0.5 * vol, d); break;
      case "empty": this.nz(t, 0.03, "highpass", 3000, 2500, 0.3 * vol, d); break;
      case "throw": this.nz(t, 0.18, "bandpass", 1500, 600, 0.3, d); break;
      case "door": this.nz(t, 0.1, "lowpass", 800, 300, 0.5 * vol, d, pan); this.tone(t, 160, 0.08, "square", 0.2 * vol, d, 90, pan); break;
      case "scream": { const o = ctx.createOscillator(); o.type = "sawtooth"; const f0 = rand(500, 800); o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * 1.5, t + 0.25); o.frequency.linearRampToValueAtTime(f0 * 1.1, t + 0.5); const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1100; bp.Q.value = 2; const g = ctx.createGain(); this.env(g, t, 0.02, 0.18 * vol, 0.5); o.connect(bp); bp.connect(g); g.connect(d); o.start(t); o.stop(t + 0.6); break; }
      case "thunder": this.nz(t, 3.5, "lowpass", 600, 40, 1.2, d, 0, 0.5); break;
      case "beep": this.tone(t, 1000, 0.08, "square", 0.12, d); break;
      case "ui": this.tone(t, 700, 0.05, "square", 0.1, d); break;
      case "stunt": this.tone(t, 523, 0.12, "triangle", 0.3, d); this.tone(t + 0.1, 659, 0.12, "triangle", 0.3, d); this.tone(t + 0.2, 784, 0.25, "triangle", 0.3, d); break;
      case "mission": this.tone(t, 392, 0.2, "triangle", 0.3, d); this.tone(t + 0.18, 523, 0.2, "triangle", 0.3, d); this.tone(t + 0.36, 659, 0.2, "triangle", 0.3, d); this.tone(t + 0.54, 784, 0.5, "triangle", 0.3, d); break;
      case "fail": this.tone(t, 330, 0.3, "sawtooth", 0.25, d, 160); this.tone(t + 0.25, 220, 0.6, "sawtooth", 0.25, d, 90); break;
      case "wasted": this.tone(t, 110, 1.6, "sawtooth", 0.4, d, 40); this.nz(t, 1.5, "lowpass", 500, 60, 0.5, d); break;
      case "train": this.tone(t, 523, 0.6, "square", 0.08 * vol, d, 523, pan); break;
      case "splash": this.nz(t, 0.5, "bandpass", 1500, 300, 0.5 * vol, d, pan); break;
      case "dial": this.tone(t, 440, 0.15, "sine", 0.2, d); this.tone(t + 0.2, 480, 0.15, "sine", 0.2, d); break;
    }
  }
  setEngine(on: boolean, ratio: number, throttle: number, kind: string, rpmBase = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (!on) { this.engGain.gain.setTargetAtTime(0, t, 0.08); return; }
    const heli = kind === "heli", boat = kind === "boat", bike = kind === "bike";
    const base = heli ? 38 : boat ? 42 : bike ? 62 : 36 * rpmBase;
    const gear = Math.min(5, Math.floor(ratio * 5.2));
    const gr = (ratio * 5.2) % 1;
    const f = heli ? base + ratio * 14 : base + (gear * 0.3 + gr) * (bike ? 120 : 70) * 0.8 + throttle * 12;
    this.eng1.frequency.setTargetAtTime(f, t, 0.05); this.eng2.frequency.setTargetAtTime(f * (heli ? 0.5 : 2.01), t, 0.05);
    this.engFilt.frequency.setTargetAtTime(heli ? 300 : 280 + f * 3 + throttle * 600, t, 0.08);
    this.engGain.gain.setTargetAtTime((heli ? 0.28 : 0.1) + throttle * 0.1 + ratio * 0.05, t, 0.08);
  }
  setSkid(v: number) { if (this.ctx) this.skidG.gain.setTargetAtTime(clamp(v, 0, 1) * 0.25, this.ctx.currentTime, 0.05); }
  setSiren(level: number, yelp: boolean) { if (!this.ctx) return; const t = this.ctx.currentTime; this.sirenGain.gain.setTargetAtTime(level * 0.08, t, 0.1); this.sirenLfo.frequency.setTargetAtTime(yelp ? 3.2 : 0.55, t, 0.2); }
  horn(on: boolean) { if (this.ctx) this.hornG.gain.setTargetAtTime(on ? 0.09 : 0, this.ctx.currentTime, 0.02); }
  setAmbience(rain: number, night: number, traffic: number, wind: number, indoors = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rainG.gain.setTargetAtTime(rain * 0.12, t, 0.3); this.cityG.gain.setTargetAtTime(0.18 * (1 - indoors), t, 0.5);
    this.trafficG.gain.setTargetAtTime(clamp(traffic, 0, 1) * 0.16, t, 0.3); this.windG.gain.setTargetAtTime(wind * 0.1 + 0.01, t, 0.5);
    this.bugG.gain.setTargetAtTime(night > 0.6 && rain < 0.2 ? 0.012 : 0, t, 1);
  }

  // ---------------- RADIO ----------------
  setStation(i: number) {
    if (!this.ctx) return;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.station = i;
    if (i < 0) { this.onTrack?.(""); return; }
    this.newTrack();
    this.nextT = this.ctx.currentTime + 0.1; this.step = 0; this.bar = 0;
    this.timer = setInterval(() => this.schedule(), 30);
  }
  newTrack() {
    const id = STATIONS[this.station].id;
    this.key = 45 + Math.floor(Math.random() * 12);
    this.bpm = { citypop: 106 + Math.floor(rand(0, 10)), synth: 112 + Math.floor(rand(0, 12)), lofi: 70 + Math.floor(rand(0, 10)), techno: 130 + Math.floor(rand(0, 8)), rock: 168 + Math.floor(rand(0, 10)) }[id] || 110;
    const progs: Record<string, [number, string][][]> = {
      citypop: [[[5, "maj7"], [4, "min7"], [2, "min7"], [0, "maj7"]], [[0, "maj7"], [9, "min7"], [2, "min7"], [7, "dom7"]], [[2, "min7"], [7, "dom7"], [0, "maj7"], [9, "dom7"]]],
      synth: [[[0, "min"], [8, "maj"], [3, "maj"], [10, "maj"]], [[0, "min"], [5, "min"], [8, "maj"], [7, "maj"]], [[9, "min"], [5, "maj"], [0, "maj"], [7, "maj"]]],
      lofi: [[[2, "min9"], [7, "dom7"], [0, "maj7"], [9, "min7"]], [[5, "maj7"], [4, "min7"], [2, "min9"], [7, "sus"]]],
      techno: [[[0, "min"], [0, "min"], [3, "min"], [8, "maj"]], [[0, "min"], [10, "maj"], [8, "maj"], [7, "min"]]],
      rock: [[[0, "maj"], [7, "maj"], [9, "min"], [5, "maj"]], [[9, "min"], [5, "maj"], [0, "maj"], [7, "maj"]]],
    };
    this.prog = pick(progs[id]);
    const scale = id === "citypop" || id === "lofi" ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10];
    this.motif = Array.from({ length: 16 }, (_, i) => (i % 4 === 0 || Math.random() < 0.3 ? scale[Math.floor(Math.random() * scale.length)] + (Math.random() < 0.3 ? 12 : 0) : null));
    this.trackName = `${pick(TITLES)} — ${pick(ARTISTS)}`;
    this.onTrack?.(this.trackName);
    this.trackStart = this.bar;
  }
  schedule() {
    if (!this.ctx || this.station < 0) return;
    const spb = 60 / this.bpm / 4; // 16th
    while (this.nextT < this.ctx.currentTime + 0.14) {
      const swing = STATIONS[this.station].id === "citypop" || STATIONS[this.station].id === "lofi" ? (this.step % 2 === 1 ? spb * 0.28 : 0) : 0;
      this.playStep(this.step, this.nextT + swing, spb);
      this.nextT += spb; this.step++;
      if (this.step % 16 === 0) { this.bar++; if (this.bar - this.trackStart > 48) { this.newTrack(); } }
    }
  }
  playStep(step: number, t: number, spb: number) {
    const id = STATIONS[this.station].id, s = step % 16, bar = Math.floor(step / 16);
    const ch = this.prog[bar % this.prog.length], root = this.key + ch[0], notes = CH[ch[1]];
    const m = this.music;
    const kick = (v = 1) => { this.tone(t, 150, 0.16, "sine", 0.9 * v, m, 42); };
    const snare = (v = 1) => { this.nz(t, 0.16, "highpass", 1800, 900, 0.5 * v, m); this.tone(t, 220, 0.08, "triangle", 0.3 * v, m, 140); };
    const hat = (v = 1, o = false) => this.nz(t, o ? 0.12 : 0.04, "highpass", 7000, 6000, 0.17 * v, m);
    const clap = () => { for (let i = 0; i < 3; i++) this.nz(t + i * 0.012, 0.1, "bandpass", 1500, 1200, 0.3, m, 0, 1.5); };
    const dur = spb;
    if (id === "citypop") {
      if (s === 0 || s === 8 || s === 11) kick(0.9); if (s === 4 || s === 12) snare(0.8); if (s % 2 === 0) hat(0.6); if (s === 14) hat(0.8, true);
      // slap bass
      const bp = [0, null, 12, null, 7, null, 12, 0, null, null, 12, null, 7, 5, 7, null][s];
      if (bp !== null) this.tone(t, mtof(root - 12 + bp), dur * 1.6, "triangle", 0.34, m);
      if (s === 0 || s === 6 || s === 10 || s === 13) for (const n of notes) { this.tone(t, mtof(root + n + 12), dur * 3, "sine", 0.09, m); this.tone(t, mtof(root + n + 24), dur * 1.2, "sine", 0.04, m); }
      const ml = this.motif[s]; if (ml !== null && bar % 2 === 1) this.tone(t, mtof(this.key + 24 + ml), dur * 2.2, "sawtooth", 0.06, m);
    } else if (id === "synth") {
      if (s % 4 === 0) kick(); if (s === 4 || s === 12) { snare(0.9); clap(); } if (s % 2 === 1) hat(0.5); 
      const bn = root - 24; this.tone(t, mtof(bn + (s % 8 === 6 ? 7 : 0)), dur * 0.9, "sawtooth", 0.2, m);
      if (s === 0) for (const n of notes) { this.tone(t, mtof(root + n), dur * 15, "sawtooth", 0.035, m); this.tone(t, mtof(root + n) * 1.006, dur * 15, "sawtooth", 0.03, m); }
      this.tone(t, mtof(root + 12 + notes[(s * 3) % notes.length] + (s % 8 > 4 ? 12 : 0)), dur * 0.8, "square", 0.05, m);
      const ml = this.motif[s]; if (ml !== null && bar % 4 >= 2) this.tone(t, mtof(this.key + 24 + ml), dur * 2.5, "sawtooth", 0.07, m);
    } else if (id === "lofi") {
      if (s === 0 || s === 10 || (s === 7 && bar % 2)) kick(0.8); if (s === 4 || s === 12) snare(0.5); if (s % 2 === 0) hat(0.4);
      if (Math.random() < 0.12) this.nz(t, 0.02, "highpass", 4000, 3000, 0.1, m);
      if (s === 0 || s === 6 || s === 11) for (const n of notes) this.tone(t, mtof(root + n + 12), dur * 4, "triangle", 0.07, m);
      if (s === 0 || s === 8) this.tone(t, mtof(root - 12), dur * 6, "sine", 0.3, m);
      const ml = this.motif[s]; if (ml !== null && s % 4 === 2 && Math.random() < 0.7) this.tone(t, mtof(this.key + 24 + ml), dur * 4, "sine", 0.09, m);
    } else if (id === "techno") {
      if (s % 4 === 0) kick(1.15); if (s % 4 === 2) hat(0.9, true); if (s === 4 || s === 12) clap(); if (s % 2 === 1) hat(0.35);
      const acid = [0, 0, 12, 0, 0, 7, 0, 10, 0, 0, 12, 0, 5, 0, 7, 0][s];
      const ctx = this.ctx!; const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = mtof(root - 12 + acid);
      const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.Q.value = 12; const cut = 300 + 1600 * (0.5 + 0.5 * Math.sin(step * 0.07)); f.frequency.setValueAtTime(cut * 2, t); f.frequency.exponentialRampToValueAtTime(cut * 0.4, t + dur * 0.9);
      const g = ctx.createGain(); this.env(g, t, 0.003, 0.17, dur * 0.9); o.connect(f); f.connect(g); g.connect(m); o.start(t); o.stop(t + dur);
      if (s === 3 || s === 11) for (const n of notes) this.tone(t, mtof(root + 12 + n), dur * 1.2, "square", 0.03, m);
    } else {
      if (s === 0 || s === 8 || (s === 6 && bar % 2) || s === 10) kick(); if (s === 4 || s === 12) snare(1.2); if (s % 2 === 0) hat(0.7);
      const pm = s % 2 === 0 ? 0.9 : 0.5;
      if (s % 2 === 0 || s === 15) { const ctx = this.ctx!; const ws = ctx.createWaveShaper(); const c = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = (i / 128) - 1; c[i] = Math.tanh(x * 6); } ws.curve = c; const g = ctx.createGain(); this.env(g, t, 0.004, 0.11 * pm, dur * (s % 4 === 0 ? 2.4 : 1.1)); const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2800; ws.connect(lp); lp.connect(g); g.connect(m); for (const n of [0, 7, 12]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = mtof(root - 12 + n); o.connect(ws); o.start(t); o.stop(t + dur * 2.6); } }
      this.tone(t, mtof(root - 24), dur * 1.8, "sawtooth", 0.12, m);
      const ml = this.motif[s]; if (ml !== null && bar % 2 === 1) this.tone(t, mtof(this.key + 24 + ml), dur * 2, "sawtooth", 0.05, m);
    }
  }
  stopAll() { if (this.timer) clearInterval(this.timer); this.timer = null; this.station = -1; }
}
