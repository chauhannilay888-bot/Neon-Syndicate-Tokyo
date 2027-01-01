// Voice playback (with ducking and pause) and a small synthesised score with crossfaded moods.
import type { GameAudio } from "../audio";
import { settings } from "../store";

export class Voice {
  private cache = new Map<string, Promise<AudioBuffer | null>>();
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private buf: AudioBuffer | null = null;
  private startedAt = 0; private offset = 0; private token = 0; private paused = false;
  playing: string | null = null;
  constructor(private a: GameAudio) {}

  load(id: string) {
    const ctx = this.a.ctx; if (!ctx) return Promise.resolve(null);
    let p = this.cache.get(id);
    if (!p) {
      p = fetch(`${import.meta.env.BASE_URL}voice/${id}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => ctx.decodeAudioData(b)).catch(() => null);
      this.cache.set(id, p);
      if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value!);
    }
    return p;
  }
  /** calls onStart with the clip length (0 if the file is missing, so subtitles still work) */
  play(id: string, onStart: (dur: number) => void) {
    this.stop();
    const t = ++this.token; this.playing = id;
    void this.load(id).then((b) => {
      if (t !== this.token) return;
      this.buf = b; this.offset = 0; onStart(b ? b.duration : 0);
      if (b && !this.paused) this.begin();
    });
  }
  private begin() {
    const ctx = this.a.ctx; if (!ctx || !this.buf) return;
    if (!this.gain) { this.gain = ctx.createGain(); this.gain.connect(this.a.master); }
    this.gain.gain.value = settings.voice * 1.25;
    const s = ctx.createBufferSource(); s.buffer = this.buf; s.connect(this.gain); s.start(0, this.offset);
    this.src = s; this.startedAt = ctx.currentTime - this.offset;
  }
  private halt() { if (this.src) { try { this.src.stop(); } catch { /* already ended */ } this.src.disconnect(); this.src = null; } }
  pause() { if (this.paused) return; this.paused = true; if (this.src && this.a.ctx) { this.offset = this.a.ctx.currentTime - this.startedAt; this.halt(); } }
  resume() { if (!this.paused) return; this.paused = false; if (this.buf && this.playing && this.offset < this.buf.duration) this.begin(); }
  stop() { this.token++; this.halt(); this.buf = null; this.playing = null; this.paused = false; this.offset = 0; }
}

export type Mood = "prologue" | "ren" | "goro" | "mika" | "veil" | "final" | "dawn" | "king" | "betrayal";
interface Score { root: number; chords: number[][]; bar: number; wave: OscillatorType; cut: number; pulse: number; lead: number[] }
const m = [0, 3, 7, 10], M = [0, 4, 7, 11], s = [0, 5, 7, 12];
const SCORES: Record<Mood, Score> = {
  prologue: { root: 45, chords: [m, [-4, 0, 3, 7], [-2, 3, 5, 10], m], bar: 5.5, wave: "triangle", cut: 900, pulse: 0, lead: [12, 0, 15, 0, 10, 0] },
  ren: { root: 50, chords: [m, [-2, 2, 5, 9], [-4, 0, 3, 7], [-5, -1, 2, 7]], bar: 3.4, wave: "triangle", cut: 1500, pulse: 4, lead: [12, 14, 19, 17] },
  goro: { root: 40, chords: [[0, 7, 12], [1, 8, 13], [0, 7, 12], [-2, 5, 10]], bar: 2.8, wave: "sawtooth", cut: 600, pulse: 4, lead: [] },
  mika: { root: 52, chords: [m, [-4, 0, 3, 7], [3, 7, 10, 14], [-2, 2, 5, 9]], bar: 2.6, wave: "square", cut: 1100, pulse: 8, lead: [24, 19, 22, 0, 15, 19, 0, 12] },
  veil: { root: 38, chords: [[0, 1, 7], [0, 6, 7], [-1, 0, 6], [0, 1, 7]], bar: 4.5, wave: "sawtooth", cut: 500, pulse: 2, lead: [] },
  final: { root: 45, chords: [m, [-4, 0, 3, 8], [-2, 2, 5, 10], [-5, -1, 2, 7]], bar: 2.2, wave: "sawtooth", cut: 1400, pulse: 8, lead: [12, 12, 15, 17, 19, 17, 15, 14] },
  dawn: { root: 48, chords: [M, [5, 9, 12, 16], [7, 11, 14, 17], M], bar: 4, wave: "triangle", cut: 2200, pulse: 2, lead: [12, 16, 19, 24] },
  king: { root: 41, chords: [m, [1, 5, 8, 12], m, [-1, 2, 5, 8]], bar: 3.6, wave: "sawtooth", cut: 800, pulse: 4, lead: [12, 13, 0, 8] },
  betrayal: { root: 47, chords: [m, s, [-4, 0, 3, 7], [-5, 0, 2, 7]], bar: 5, wave: "sine", cut: 1600, pulse: 0, lead: [19, 0, 17, 15, 0, 0] },
};
const hz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class Music {
  mood: Mood | null = null;
  private bus: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = 0; private bar = 0; private duck = 1;
  constructor(private a: GameAudio) {}
  set(mood: Mood | null) {
    const ctx = this.a.ctx; if (!ctx || mood === this.mood) return;
    const t = ctx.currentTime;
    const old = this.bus;
    if (old) { old.gain.cancelScheduledValues(t); old.gain.setValueAtTime(old.gain.value, t); old.gain.linearRampToValueAtTime(0, t + 2); setTimeout(() => old.disconnect(), 2600); }
    this.bus = null; this.mood = mood;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (!mood) return;
    this.bus = ctx.createGain(); this.bus.gain.setValueAtTime(0, t); this.bus.gain.linearRampToValueAtTime(this.level(), t + 2); this.bus.connect(this.a.master);
    this.next = t + 0.05; this.bar = 0; this.tick();
    this.timer = setInterval(() => this.tick(), 200);
  }
  private level() { return settings.music * 0.55 * this.duck; }
  /** lower music (score and radio) while someone is speaking */
  setDuck(speaking: boolean) {
    const d = speaking ? 0.35 : 1; const ctx = this.a.ctx;
    if (!ctx || d === this.duck) return;
    this.duck = d;
    this.bus?.gain.setTargetAtTime(this.level(), ctx.currentTime, 0.25);
    this.a.music.gain.setTargetAtTime(settings.music * 0.9 * d, ctx.currentTime, 0.25);
  }
  private note(f: number, t: number, dur: number, type: OscillatorType, vol: number, cut: number, attack: number) {
    const ctx = this.a.ctx!; const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = cut;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp); lp.connect(g); g.connect(this.bus!); o.start(t); o.stop(t + dur + 0.05);
    o.onended = () => g.disconnect();
  }
  private tick() {
    const ctx = this.a.ctx; if (!ctx || !this.bus || !this.mood) return;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.6) {
      const sc = SCORES[this.mood], t = this.next, ch = sc.chords[this.bar++ % sc.chords.length];
      for (const iv of ch) this.note(hz(sc.root + iv), t, sc.bar * 1.15, sc.wave, 0.07, sc.cut, sc.bar * 0.35);
      this.note(hz(sc.root + ch[0] - 12), t, sc.bar, "sine", 0.22, 400, 0.1);
      for (let i = 0; i < sc.pulse; i++) this.note(hz(sc.root - 12 + ch[0]), t + (i * sc.bar) / sc.pulse, 0.28, "triangle", 0.16, 500, 0.01);
      sc.lead.forEach((n, i) => { if (n) this.note(hz(sc.root + n), t + (i * sc.bar) / sc.lead.length, sc.bar / sc.lead.length + 0.5, "triangle", 0.06, 2400, 0.03); });
      this.next += sc.bar;
    }
  }
}
