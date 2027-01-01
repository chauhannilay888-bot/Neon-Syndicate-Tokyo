// DialogueManager — voice-ready dialogue system using existing game.say() for subtitles.
// Supports future voice asset loading. Currently text + timing only (no voice assets present).

import type { DialogueLine } from "./data";

type G = any;

export class DialogueManager {
  g: G;
  queue: DialogueLine[] = [];
  current: DialogueLine | null = null;
  t = 0;
  playing = false;
  onComplete: (() => void) | null = null;
  skipped = false;

  constructor(g: G) { this.g = g; }

  play(lines: DialogueLine[], onComplete?: () => void) {
    this.stop();
    this.queue = [...lines];
    this.onComplete = onComplete || null;
    this.skipped = false;
    this.next();
  }

  next() {
    if (this.queue.length === 0) {
      this.playing = false;
      this.current = null;
      this.g.say("", "", "#fff", 0);
      const cb = this.onComplete;
      this.onComplete = null;
      cb?.();
      return;
    }
    this.current = this.queue.shift()!;
    this.t = 0;
    this.playing = true;
    const color = this.current.color || "#ffffff";
    this.g.say(this.current.speaker, this.current.text, color, this.current.dur || 4);
    // Voice playback would go here if assets were available:
    // if (this.current.voiceId && this.g.audio.playVoice) this.g.audio.playVoice(this.current.voiceId);
  }

  update(dt: number) {
    if (!this.playing || !this.current) return;
    this.t += dt;
    const dur = this.current.dur || 4;
    if (this.t >= dur) this.next();
  }

  skipLine() {
    if (this.playing) this.next();
  }

  skipAll() {
    this.skipped = true;
    this.queue = [];
    this.next();
  }

  stop() {
    this.playing = false;
    this.queue = [];
    this.current = null;
    this.g.say("", "", "#fff", 0);
  }

  isPlaying() { return this.playing; }
}
