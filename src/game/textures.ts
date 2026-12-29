import * as THREE from "three";
import { SIGN_WORDS } from "./config";
import * as N from "./noise";

export const FACADE_W = 32, FACADE_H = 28; // metres covered by one facade tile (8 columns x 8 floors)
const JP_FONT = '"Noto Sans JP","Hiragino Sans","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';

export async function ensureFonts() {
  try {
    const fonts = (document as any).fonts;
    if (!fonts) return;
    const p = Promise.all([fonts.load('900 64px "Noto Sans JP"', "ラーメン居酒屋東京新宿"), fonts.load('700 40px "Orbitron"', "NEON")]);
    await Promise.race([p, new Promise((r) => setTimeout(r, 2500))]);
  } catch { /* ignore */ }
}

export function mkCanvas(w: number, h = w) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
export function finishTex(t: THREE.Texture, srgb: boolean, repeat = true, aniso = 8) {
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso; t.needsUpdate = true; return t;
}
const toTex = (c: HTMLCanvasElement, srgb: boolean, repeat = true) => finishTex(new THREE.CanvasTexture(c), srgb, repeat);

export interface PBRSet { map: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture; emi?: THREE.Texture }

const b8 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

/**
 * Float-precision PBR surface. Layers:
 *   alb (sRGB 0..1, 3ch) · hgt (0..1) · rgh (0..1) · met (0..1) · ao (0..1) · emi (sRGB 0..1, 3ch)
 * Generators fill the layers (using the noise library), then build() derives a Sobel normal map from the float height
 * (no 8-bit banding), bakes cavity AO, and packs the ORM texture: R = ambient occlusion, G = roughness, B = metalness.
 * The same ORM texture feeds aoMap + roughnessMap + metalnessMap in the material.
 */
export class PBRSurface {
  alb: Float32Array; hgt: Float32Array; rgh: Float32Array; met: Float32Array; ao: Float32Array; emi: Float32Array;
  constructor(public W: number, public H: number = W) {
    const n = W * H;
    this.alb = new Float32Array(n * 3).fill(0.5); this.hgt = new Float32Array(n).fill(0.5); this.rgh = new Float32Array(n).fill(0.85);
    this.met = new Float32Array(n); this.ao = new Float32Array(n).fill(1); this.emi = new Float32Array(n * 3);
  }
  /** read structure that was drawn with 2D-canvas primitives (windows, bricks, tiles…) into the float layers */
  ingest(src: { col: HTMLCanvasElement; hgt: HTMLCanvasElement; orm: HTMLCanvasElement; emi?: HTMLCanvasElement }) {
    const { W, H } = this, n = W * H;
    const rd = (c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, W, H).data;
    const a = rd(src.col), h = rd(src.hgt), o = rd(src.orm), e = src.emi ? rd(src.emi) : null;
    for (let i = 0; i < n; i++) {
      this.alb[i * 3] = a[i * 4] / 255; this.alb[i * 3 + 1] = a[i * 4 + 1] / 255; this.alb[i * 3 + 2] = a[i * 4 + 2] / 255;
      this.hgt[i] = h[i * 4] / 255; this.ao[i] = o[i * 4] / 255; this.rgh[i] = o[i * 4 + 1] / 255; this.met[i] = o[i * 4 + 2] / 255;
      if (e) { this.emi[i * 3] = e[i * 4] / 255; this.emi[i * 3 + 1] = e[i * 4 + 1] / 255; this.emi[i * 3 + 2] = e[i * 4 + 2] / 255; }
    }
    return this;
  }
  private blur(src: Float32Array, r: number): Float32Array {
    const { W, H } = this, tmp = new Float32Array(W * H), out = new Float32Array(W * H), inv = 1 / (2 * r + 1);
    const m = (a: number, n: number) => ((a % n) + n) % n;
    for (let y = 0; y < H; y++) {
      let s = 0; for (let k = -r; k <= r; k++) s += src[y * W + m(k, W)];
      for (let x = 0; x < W; x++) { tmp[y * W + x] = s * inv; s += src[y * W + m(x + r + 1, W)] - src[y * W + m(x - r, W)]; }
    }
    for (let x = 0; x < W; x++) {
      let s = 0; for (let k = -r; k <= r; k++) s += tmp[m(k, H) * W + x];
      for (let y = 0; y < H; y++) { out[y * W + x] = s * inv; s += tmp[m(y + r + 1, H) * W + x] - tmp[m(y - r, H) * W + x]; }
    }
    return out;
  }
  /** cavity ambient occlusion from the height field at two scales (fine pits + coarse recesses such as window reveals) */
  bakeCavityAO(r1 = 2, k1 = 5, r2 = 7, k2 = 2.2) {
    const n = this.W * this.H, b1 = this.blur(this.hgt, r1), b2 = this.blur(this.hgt, r2);
    for (let i = 0; i < n; i++) {
      const c1 = N.clamp01(1 - Math.max(0, b1[i] - this.hgt[i]) * k1), c2 = N.clamp01(1 - Math.max(0, b2[i] - this.hgt[i]) * k2);
      this.ao[i] = N.clamp01(this.ao[i] * (0.25 + 0.75 * c1) * (0.35 + 0.65 * c2) + 0.04);
    }
    return this;
  }
  normalCanvas(strength: number): HTMLCanvasElement {
    const { W, H, hgt } = this, c = mkCanvas(W, H), g = c.getContext("2d")!, img = g.createImageData(W, H), d = img.data;
    const Hh = (x: number, y: number) => hgt[((y + H) % H) * W + ((x + W) % W)];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (Hh(x + 1, y - 1) + 2 * Hh(x + 1, y) + Hh(x + 1, y + 1)) - (Hh(x - 1, y - 1) + 2 * Hh(x - 1, y) + Hh(x - 1, y + 1));
      const dy = (Hh(x - 1, y + 1) + 2 * Hh(x, y + 1) + Hh(x + 1, y + 1)) - (Hh(x - 1, y - 1) + 2 * Hh(x, y - 1) + Hh(x + 1, y - 1));
      let nx = -dx * strength, ny = dy * strength; const nz = 1, l = Math.hypot(nx, ny, nz); nx /= l; ny /= l;
      const i = (y * W + x) * 4; d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0); return c;
  }
  build(normalStrength: number, aoOpts?: [number, number, number, number]): PBRSet {
    this.bakeCavityAO(...(aoOpts || []) as any);
    const { W, H } = this, n = W * H;
    const mk = (fn: (d: Uint8ClampedArray, i: number) => void) => { const c = mkCanvas(W, H), g = c.getContext("2d")!, img = g.createImageData(W, H); for (let i = 0; i < n; i++) { fn(img.data, i); img.data[i * 4 + 3] = 255; } g.putImageData(img, 0, 0); return c; };
    const alb = mk((d, i) => { d[i * 4] = b8(this.alb[i * 3]); d[i * 4 + 1] = b8(this.alb[i * 3 + 1]); d[i * 4 + 2] = b8(this.alb[i * 3 + 2]); });
    const orm = mk((d, i) => { d[i * 4] = b8(this.ao[i]); d[i * 4 + 1] = b8(this.rgh[i]); d[i * 4 + 2] = b8(this.met[i]); });
    let anyEmi = false; for (let i = 0; i < this.emi.length; i += 7) if (this.emi[i] > 0.02) { anyEmi = true; break; }
    const emi = anyEmi ? mk((d, i) => { d[i * 4] = b8(this.emi[i * 3]); d[i * 4 + 1] = b8(this.emi[i * 3 + 1]); d[i * 4 + 2] = b8(this.emi[i * 3 + 2]); }) : null;
    return { map: toTex(alb, true), normal: toTex(this.normalCanvas(normalStrength), false), orm: toTex(orm, false), emi: emi ? toTex(emi, true) : undefined };
  }
}

/** quick Sobel normal map from an 8-bit height canvas (used for the sign atlas) */
export function normalFromHeightCanvas(h: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const w = h.width, hh = h.height, src = h.getContext("2d")!.getImageData(0, 0, w, hh).data, out = mkCanvas(w, hh), og = out.getContext("2d")!, img = og.createImageData(w, hh);
  const H = (x: number, y: number) => src[((Math.min(hh - 1, Math.max(0, y)) * w) + Math.min(w - 1, Math.max(0, x))) * 4] / 255;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x - 1, y) + H(x - 1, y + 1));
    const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1)) - (H(x - 1, y - 1) + 2 * H(x, y - 1) + H(x + 1, y - 1));
    let nx = -dx * strength, ny = dy * strength; const l = Math.hypot(nx, ny, 1); nx /= l; ny /= l;
    const i = (y * w + x) * 4; img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  og.putImageData(img, 0, 0); return out;
}

// =====================================================================================================================
//  SIGN ATLAS — Japanese-style street signage. Paired maps: albedo (lacquer panels, plastic, tube glass), emissive
//  (backlit light-boxes + neon tubes with halo / saturated body / hot white core), height → normal (frames, tube relief).
// =====================================================================================================================
export interface SignAtlas { tex: THREE.Texture; emi: THREE.Texture; normal: THREE.Texture; vert: number[][]; horiz: number[][] }
const NEON = ["#ff2d95", "#00e5ff", "#ffe600", "#7cff3a", "#ff6a00", "#b04bff", "#ff3030", "#3a8bff"];
const BOX_BG = ["#ffd21f", "#e8e8f0", "#ff4a3a", "#38b6ff", "#7be04a", "#ff8fc8", "#f4efe0", "#b46bff"];
const mixHex = (a: string, b: string, t: number) => { const ca = new THREE.Color(a), cb = new THREE.Color(b); return "#" + ca.lerp(cb, t).getHexString(); };
const scaleHex = (a: string, k: number) => "#" + new THREE.Color(a).multiplyScalar(k).getHexString();

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { g.beginPath(); if ((g as any).roundRect) (g as any).roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }

/** neon tube: wide soft halo, saturated body, hot near-white core (emissive canvas) */
function tube(g: CanvasRenderingContext2D, color: string, width: number, path: () => void) {
  g.save(); g.lineJoin = "round"; g.lineCap = "round";
  g.shadowColor = color; g.shadowBlur = width * 3.4; g.strokeStyle = color; g.globalAlpha = 0.5; g.lineWidth = width * 2.4; path(); g.stroke();
  g.shadowBlur = width * 1.2; g.globalAlpha = 1; g.lineWidth = width; path(); g.stroke();
  g.shadowBlur = 0; g.strokeStyle = mixHex(color, "#ffffff", 0.8); g.lineWidth = width * 0.36; path(); g.stroke();
  g.restore();
}
function stack(g: CanvasRenderingContext2D, chars: string[], cx: number, y0: number, fs: number, draw: (ch: string, x: number, y: number) => void) {
  chars.forEach((c, i) => draw(c, cx, y0 + (i + 0.5) * fs * 1.04));
}

export function makeSignAtlas(): SignAtlas {
  const W = 2048, H = 1024;
  const ca = mkCanvas(W, H), ce = mkCanvas(W, H), ch = mkCanvas(W, H);
  const A = ca.getContext("2d")!, E = ce.getContext("2d")!, Hh = ch.getContext("2d")!;
  A.fillStyle = "#08070c"; A.fillRect(0, 0, W, H); E.fillStyle = "#000"; E.fillRect(0, 0, W, H); Hh.fillStyle = "rgb(128,128,128)"; Hh.fillRect(0, 0, W, H);
  const vert: number[][] = [], horiz: number[][] = [];
  const rnd = N.ihash;
  const clip = (x: number, y: number, w: number, h: number) => { for (const g of [A, E, Hh]) { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); } };
  const unclip = () => { for (const g of [A, E, Hh]) g.restore(); };
  const setFont = (g: CanvasRenderingContext2D, px: number, family = JP_FONT, weight = 900) => { g.font = `${weight} ${px}px ${family}`; g.textAlign = "center"; g.textBaseline = "middle"; };

  // ---------------- vertical tenant signs (128 x 512): stacked cells, each either a neon cell or a backlit light-box ----------------
  for (let i = 0; i < 16; i++) {
    const x = i * 128, y = 0, w = 128, h = 512;
    clip(x, y, w, h);
    // lacquered metal housing with gradient + brushed noise
    const gr = A.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, "#15131c"); gr.addColorStop(0.5, "#241f30"); gr.addColorStop(1, "#120f19");
    A.fillStyle = gr; A.fillRect(x, y, w, h);
    Hh.fillStyle = "rgb(150,150,150)"; Hh.fillRect(x + 3, y + 3, w - 6, h - 6);
    A.strokeStyle = "#5a5f6b"; A.lineWidth = 3; A.strokeRect(x + 3, y + 3, w - 6, h - 6); A.strokeStyle = "#9aa0ac"; A.lineWidth = 1; A.strokeRect(x + 5, y + 5, w - 10, h - 10);
    const n = 3 + (i % 2), cellH = (h - 18) / n;
    for (let k = 0; k < n; k++) {
      const cy = y + 9 + k * cellH, kind = (i * 7 + k * 3) % 4, col = NEON[(i * 3 + k * 5) % NEON.length], bg = BOX_BG[(i + k * 3) % BOX_BG.length];
      const word = SIGN_WORDS[(i * 5 + k * 3 + 1) % SIGN_WORDS.length], chars = Array.from(word[0]).slice(0, 4);
      const fs = Math.min(54, ((cellH - 16) / chars.length) * 0.96);
      const px = x + 12, pw = w - 24, py = cy + 3, ph = cellH - 6;
      // cell recess in height
      Hh.fillStyle = "rgb(112,112,112)"; rr(Hh, px, py, pw, ph, 5); Hh.fill();
      if (kind === 0 || kind === 3) { // neon on dark glass
        A.fillStyle = "#07060b"; rr(A, px, py, pw, ph, 5); A.fill();
        setFont(A, fs); setFont(E, fs); setFont(Hh, fs);
        stack(A, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { A.fillStyle = scaleHex(col, 0.45); A.fillText(c, cx, yy); });
        stack(E, chars, x + w / 2, py + 6, fs, (c, cx, yy) => tube(E, col, 4.2, () => { E.beginPath(); E.strokeText(c, cx, yy); }));
        // strokeText path trick: strokeText draws immediately, so draw directly inside tube() layers
        stack(E, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { E.save(); E.lineJoin = "round"; E.strokeStyle = mixHex(col, "#fff", 0.8); E.lineWidth = 1.6; E.strokeText(c, cx, yy); E.restore(); });
        stack(Hh, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { Hh.fillStyle = "rgb(190,190,190)"; Hh.fillText(c, cx, yy); });
        if (kind === 3) tube(E, mixHex(col, "#ffffff", 0.2), 3, () => { rr(E, px + 3, py + 3, pw - 6, ph - 6, 4); });
      } else { // backlit acrylic light-box
        const dark = kind === 1;
        A.fillStyle = scaleHex(bg, 0.82); rr(A, px, py, pw, ph, 5); A.fill();
        E.fillStyle = scaleHex(bg, 0.62); rr(E, px, py, pw, ph, 5); E.fill();
        const grad = E.createLinearGradient(0, py, 0, py + ph); grad.addColorStop(0, "rgba(255,255,255,0.18)"); grad.addColorStop(1, "rgba(0,0,0,0.12)"); E.fillStyle = grad; rr(E, px, py, pw, ph, 5); E.fill();
        setFont(A, fs); setFont(E, fs); setFont(Hh, fs);
        stack(A, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { A.fillStyle = dark ? "#1a1420" : "#c0102f"; A.fillText(c, cx, yy); });
        stack(E, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { E.fillStyle = dark ? "#0a0610" : "#5a0a16"; E.fillText(c, cx, yy); });
        stack(Hh, chars, x + w / 2, py + 6, fs, (c, cx, yy) => { Hh.fillStyle = "rgb(135,135,135)"; Hh.fillText(c, cx, yy); });
      }
      // dividing rib
      A.fillStyle = "#6a6f7b"; A.fillRect(x + 8, cy + cellH - 2, w - 16, 3); Hh.fillStyle = "rgb(210,210,210)"; Hh.fillRect(x + 8, cy + cellH - 2, w - 16, 3);
    }
    // small rooftop-style neon end cap + brushed streaks
    tube(E, NEON[(i * 3) % NEON.length], 2.6, () => { E.beginPath(); E.moveTo(x + 20, y + 6); E.lineTo(x + w - 20, y + 6); });
    for (let s = 0; s < 40; s++) { A.fillStyle = `rgba(255,255,255,${0.02 + rnd(i, s, 5) * 0.04})`; A.fillRect(x + rnd(i, s, 6) * w, y, 1, h); }
    unclip();
    vert.push([x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H]);
  }

  // ---------------- horizontal shop signs (512 x 128) ----------------
  for (let i = 0; i < 16; i++) {
    const c4 = i % 4, row = Math.floor(i / 4), x = c4 * 512, y = 512 + row * 128, w = 512, h = 128;
    const type = i % 4, col = NEON[(i * 2 + 1) % NEON.length], col2 = NEON[(i * 5) % NEON.length], bg = BOX_BG[(i * 3) % BOX_BG.length];
    const word = SIGN_WORDS[(i * 3 + 4) % SIGN_WORDS.length];
    clip(x, y, w, h);
    const fsJ = word[0].length > 4 ? 58 : 74;
    // housing
    A.fillStyle = "#14121c"; A.fillRect(x, y, w, h);
    Hh.fillStyle = "rgb(150,150,150)"; Hh.fillRect(x + 3, y + 3, w - 6, h - 6);
    A.strokeStyle = "#5a5f6b"; A.lineWidth = 4; A.strokeRect(x + 3, y + 3, w - 6, h - 6); A.strokeStyle = "#a0a6b2"; A.lineWidth = 1; A.strokeRect(x + 6, y + 6, w - 12, h - 12);
    const px = x + 10, py = y + 10, pw = w - 20, ph = h - 20;
    Hh.fillStyle = "rgb(112,112,112)"; rr(Hh, px, py, pw, ph, 8); Hh.fill();
    if (type === 0 || type === 2) { // light box: white w/ red text, or yellow w/ black text
      const panel = type === 0 ? "#f4f0e6" : "#ffd21f", ink = type === 0 ? "#c0102f" : "#16110a";
      A.fillStyle = scaleHex(panel, 0.9); rr(A, px, py, pw, ph, 8); A.fill();
      E.fillStyle = scaleHex(panel, 0.6); rr(E, px, py, pw, ph, 8); E.fill();
      const gg = E.createLinearGradient(0, py, 0, py + ph); gg.addColorStop(0, "rgba(255,255,255,0.2)"); gg.addColorStop(1, "rgba(0,0,0,0.15)"); E.fillStyle = gg; rr(E, px, py, pw, ph, 8); E.fill();
      setFont(A, fsJ); setFont(E, fsJ); setFont(Hh, fsJ);
      A.fillStyle = ink; A.fillText(word[0], x + w / 2 - 44, y + h / 2 + 3); E.fillStyle = type === 0 ? "#4a0a14" : "#0a0804"; E.fillText(word[0], x + w / 2 - 44, y + h / 2 + 3); Hh.fillStyle = "rgb(138,138,138)"; Hh.fillText(word[0], x + w / 2 - 44, y + h / 2 + 3);
      setFont(A, 24, "Orbitron," + JP_FONT, 700); setFont(E, 24, "Orbitron," + JP_FONT, 700);
      A.textAlign = "right"; E.textAlign = "right"; A.fillStyle = ink; E.fillStyle = type === 0 ? "#4a0a14" : "#0a0804"; A.fillText(word[1], x + w - 26, y + h - 30); E.fillText(word[1], x + w - 26, y + h - 30);
    } else { // dark glass with neon tubes
      A.fillStyle = "#06050a"; rr(A, px, py, pw, ph, 8); A.fill();
      setFont(A, fsJ); setFont(E, fsJ); setFont(Hh, fsJ);
      A.fillStyle = scaleHex(col, 0.45); A.fillText(word[0], x + w / 2 - 40, y + h / 2 + 3);
      E.save(); const tx = x + w / 2 - 40, ty = y + h / 2 + 3;
      E.shadowColor = col; E.shadowBlur = 20; E.strokeStyle = col; E.globalAlpha = 0.5; E.lineWidth = 11; E.lineJoin = "round"; E.strokeText(word[0], tx, ty);
      E.shadowBlur = 7; E.globalAlpha = 1; E.lineWidth = 4.6; E.strokeText(word[0], tx, ty);
      E.shadowBlur = 0; E.strokeStyle = mixHex(col, "#fff", 0.8); E.lineWidth = 1.7; E.strokeText(word[0], tx, ty); E.restore();
      Hh.fillStyle = "rgb(195,195,195)"; Hh.fillText(word[0], x + w / 2 - 40, y + h / 2 + 3);
      setFont(E, 24, "Orbitron," + JP_FONT, 700); E.textAlign = "right"; E.save(); E.shadowColor = col2; E.shadowBlur = 10; E.fillStyle = mixHex(col2, "#fff", 0.35); E.fillText(word[1], x + w - 26, y + h - 30); E.restore();
      A.textAlign = "right"; setFont(A, 24, "Orbitron," + JP_FONT, 700); A.textAlign = "right"; A.fillStyle = scaleHex(col2, 0.5); A.fillText(word[1], x + w - 26, y + h - 30);
      tube(E, type === 1 ? col2 : col, 3.4, () => { rr(E, px + 7, py + 7, pw - 14, ph - 14, 7); });
      if (type === 3) tube(E, col2, 3, () => { E.beginPath(); E.moveTo(px + 24, py + ph - 14); E.lineTo(px + pw - 24, py + ph - 14); });
    }
    // rivets
    for (const [rx, ry] of [[x + 8, y + 8], [x + w - 8, y + 8], [x + 8, y + h - 8], [x + w - 8, y + h - 8]]) { A.fillStyle = "#8a909c"; A.beginPath(); A.arc(rx, ry, 2.2, 0, 7); A.fill(); Hh.fillStyle = "rgb(220,220,220)"; Hh.beginPath(); Hh.arc(rx, ry, 2.2, 0, 7); Hh.fill(); }
    unclip();
    horiz.push([x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H]);
  }
  const tex = finishTex(new THREE.CanvasTexture(ca), true, false), emi = finishTex(new THREE.CanvasTexture(ce), true, false), normal = finishTex(new THREE.CanvasTexture(normalFromHeightCanvas(ch, 2.6)), false, false);
  return { tex, emi, normal, vert, horiz };
}

// Animated LED billboard
export function makeLedScreen() {
  const W = 512, H = 288, c = mkCanvas(W, H), g = c.getContext("2d")!;
  const t = toTex(c, true, false);
  const ads = [["ネオン・コーラ", "NEON COLA", "#ff2d95", "#ffe600"], ["東京ドライブ", "DRIVE TOKYO", "#00e5ff", "#1a0a40"], ["ラーメン天国", "RAMEN HEAVEN", "#ff6a00", "#300a0a"], ["サクラ銀行", "SAKURA BANK", "#ff9ac8", "#2a1020"], ["夜のパチンコ", "LUCKY777", "#ffe600", "#101040"]];
  return {
    tex: t,
    update(time: number) {
      const k = Math.floor(time / 4) % ads.length, ph = (time % 4) / 4;
      const [jp, en, a, b] = ads[k];
      const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, b); gr.addColorStop(1, a);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 12; i++) {
        g.fillStyle = `rgba(255,255,255,${0.08 + 0.05 * Math.sin(time * 2 + i)})`;
        const r = 20 + 22 * i + 10 * Math.sin(time + i);
        g.beginPath(); g.arc(W * (0.2 + 0.6 * ((i * 0.37 + time * 0.05) % 1)), H * 0.5 + Math.sin(time + i) * 60, r, 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
      g.shadowColor = "#000"; g.shadowBlur = 8;
      g.font = `900 ${60 + 8 * Math.sin(ph * Math.PI)}px ${JP_FONT}`; g.fillText(jp, W / 2, H * 0.42);
      g.font = `700 34px Orbitron, ${JP_FONT}`; g.fillText(en, W / 2, H * 0.68);
      g.shadowBlur = 0;
      for (let i = 0; i < 24; i++) { const hh = 8 + 26 * Math.abs(Math.sin(time * 3 + i * 0.7)); g.fillStyle = "rgba(255,255,255,0.7)"; g.fillRect(14 + i * 20, H - 12 - hh, 12, hh); }
      // LED pixel grid
      g.fillStyle = "rgba(0,0,0,0.28)"; for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1); for (let x = 0; x < W; x += 3) g.fillRect(x, 0, 1, H);
      t.needsUpdate = true;
    },
  };
}

export function makeGlowTexture(size = 128, inner = 0.0) {
  const c = mkCanvas(size), g = c.getContext("2d")!;
  const gr = g.createRadialGradient(size / 2, size / 2, size * inner, size / 2, size / 2, size / 2);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,0.45)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  return toTex(c, true, false);
}

/** vertical alpha gradient used for ambient-occlusion skirts (1 at the wall → 0 at the outer edge) */
export function makeAOSkirtTexture() {
  const c = mkCanvas(8, 64), g = c.getContext("2d")!;
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "rgba(0,0,0,0.78)"); gr.addColorStop(0.25, "rgba(0,0,0,0.42)"); gr.addColorStop(0.6, "rgba(0,0,0,0.12)"); gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 8, 64);
  const t = toTex(c, true, false); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

export function makeSand() {
  const S = 128, sf = new PBRSurface(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x, n = N.fbm(x / S * 6, y / S * 6, 6, 6, 4, 31), w = N.worley(x / S * 40, y / S * 40, 40, 40, 5).f1; sf.alb[i * 3] = 0.8 * (0.82 + 0.3 * n) - w * 0.05; sf.alb[i * 3 + 1] = 0.72 * (0.82 + 0.3 * n) - w * 0.05; sf.alb[i * 3 + 2] = 0.54 * (0.82 + 0.3 * n); sf.hgt[i] = 0.5 + (n - 0.5) * 0.2; }
  return sf.build(2).map;
}
