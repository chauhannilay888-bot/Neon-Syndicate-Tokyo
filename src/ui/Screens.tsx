import { useEffect, useRef, useState } from "react";
import { game } from "../game/game";
import { store, useHud, settings, saveSettings } from "../game/store";
import { ArchiveScreen, ChoiceScreen } from "./Story";
import { CHARACTERS, DISTRICTS, districtAt, cellLand, N, lineX, lineZ, P, WEAPONS } from "../game/config";

const fmt = (n: number) => "¥" + Math.round(n).toLocaleString("en-US");

function Title() {
  const h = useHud();
  const [panel, setPanel] = useState<"main" | "controls" | "settings" | "about">("main");
  const hasSave = game.initialized && game.hasSave();
  return (
    <div className="absolute inset-0 flex scan" style={{ background: "linear-gradient(90deg, rgba(5,6,14,.92) 0%, rgba(5,6,14,.55) 45%, rgba(5,6,14,0) 100%)" }}>
      <div className="flex flex-col justify-center pl-16 w-[620px]">
        <div className="font-orb text-sm tracking-[.5em] text-cyan-300 neon-text flick">東京 · OPEN WORLD CRIME</div>
        <h1 className="font-orb font-black leading-[.9] mt-2" style={{ fontSize: 76 }}>
          <span className="text-pink-500 neon-text">NEON</span><br /><span className="text-white" style={{ textShadow: "0 0 18px #00e5ff, 0 0 40px #00e5ff" }}>SYNDICATE</span>
        </h1>
        <div className="font-orb text-2xl tracking-[.3em] text-yellow-300 neon-text mt-3">THE FALL OF TOKYO</div>
        <div className="mt-2 text-lg opacity-80">Three lives. One conspiracy. A city built on lies.</div>
        {panel === "main" && (
          <div className="mt-7 flex flex-col gap-2 w-[300px]">
            <button className="btn" onClick={() => game.startGame(false)}>New Game</button>
            <button className="btn" disabled={!hasSave} onClick={() => game.startGame(true)}>Continue</button>
            <button className="btn" onClick={() => setPanel("controls")}>Controls</button>
            <button className="btn" onClick={() => setPanel("settings")}>Settings</button>
            <button className="btn" onClick={() => setPanel("about")}>About</button>
          </div>
        )}
        {panel === "controls" && <div className="mt-6 w-[520px]"><ControlsList /><button className="btn mt-4" onClick={() => setPanel("main")}>Back</button></div>}
        {panel === "settings" && <div className="mt-6 w-[520px]"><SettingsPanel /><button className="btn mt-4" onClick={() => setPanel("main")}>Back</button></div>}
        {panel === "about" && (
          <div className="mt-6 w-[540px] panel p-5 text-base leading-snug">
            <div className="font-orb text-sm text-cyan-300 mb-2">THE STORY</div>
            A body surfaces near Tokyo Bay and <b>Ren Takahashi</b> is told his father may not have died the way he was told. <b>Goro Mizuno</b> is looking for his sister. <b>Mika Kurosawa</b> found an account that should not exist. A five-act thriller with three endings, inside an open city.
            <div className="mt-3 text-sm opacity-70">Story, vehicles, weapons, brands and music are made for this game; the score is synthesised in code. Character models: Microsoft Rocketbox (MIT License, © Microsoft). Voices are AI-generated with Kokoro-82M (Apache-2.0), not human actors. Landmarks are loosely inspired by real Tokyo districts.</div>
            <button className="btn mt-4" onClick={() => setPanel("main")}>Back</button>
          </div>
        )}
      </div>
      <div className="absolute right-8 bottom-6 text-right text-sm opacity-70">WASD · Mouse · F to drive · M map · Tab switch character<br />Best experienced fullscreen with headphones.</div>
      <div className="absolute left-16 bottom-6 text-xs opacity-50">{h.day ? "" : ""}Original IP · Three.js procedural engine</div>
    </div>
  );
}

function ControlsList() {
  const rows: [string, string][] = [
    ["W A S D", "Move / drive"], ["Mouse", "Look / aim"], ["Shift", "Sprint / vehicle boost"], ["Space", "Jump / handbrake / heli up"], ["C", "Crouch / look back (car) / heli down"], ["Z", "Dodge roll"],
    ["LMB / RMB", "Fire / aim and lock on"], ["R", "Reload"], ["Q (hold)", "Weapon wheel (on foot)"], ["Wheel", "Pistol / Sniper / RPG"], ["RMB + Shift", "Sniper scope, extra zoom"], ["1-9", "Select weapon"], ["G", "Throw grenade"],
    ["F", "Enter / exit vehicle (hijack)"], ["E", "Interact · start jobs · shops · vending"], ["Tab (hold)", "Character wheel"], ["X", "Special ability"],
    ["H", "Horn"], ["E / Q (in car)", "Next / previous radio station"], ["N", "Radio next"], ["V", "Camera view"], ["M", "Map (click to set waypoint)"], ["T", "Phone"], ["J", "Story archive"], ["Enter", "Next story line"], ["Backspace", "Skip a scene"], ["Esc", "Pause"],
  ];
  return (
    <div className="panel p-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm max-h-[60vh] overflow-auto">
      {rows.map(([k, v]) => <div key={k} className="flex gap-2 items-center"><span className="font-orb text-[11px] px-2 py-0.5 bg-white/10 border border-white/20 min-w-[84px] text-center">{k}</span><span className="opacity-90">{v}</span></div>)}
      <div className="col-span-2 mt-2 text-xs opacity-70">Cheats (just type while playing): armory · lawyer · wanted · heli · fastcar · bike · boat · money · health · night · sunny · rain · super</div>
    </div>
  );
}

function SettingsPanel() {
  const [, force] = useState(0);
  const upd = (p: Partial<typeof settings>, apply = false) => { Object.assign(settings, p); saveSettings(); if (apply) game.applyQuality(); else game.audio.setVolumes(settings.master, settings.music, settings.sfx); force((x) => x + 1); };
  const Slider = ({ label, k, min = 0, max = 1, step = 0.05 }: { label: string; k: keyof typeof settings; min?: number; max?: number; step?: number }) => (
    <label className="flex items-center justify-between gap-4 text-sm"><span className="w-40">{label}</span><input type="range" min={min} max={max} step={step} value={settings[k] as number} onChange={(e) => upd({ [k]: parseFloat(e.target.value) } as any, k === "drawDist")} className="flex-1" /><span className="w-12 text-right font-orb text-xs">{(settings[k] as number).toFixed(2)}</span></label>
  );
  const Toggle = ({ label, k }: { label: string; k: keyof typeof settings }) => (
    <label className="flex items-center justify-between text-sm"><span>{label}</span><input type="checkbox" checked={settings[k] as boolean} onChange={(e) => upd({ [k]: e.target.checked } as any, k === "shadows" || k === "bloom" || k === "ssao" || k === "reflections")} className="w-5 h-5" /></label>
  );
  return (
    <div className="panel p-4 flex flex-col gap-2 max-h-[62vh] overflow-auto">
      <Slider label="Master volume" k="master" /><Slider label="Music volume" k="music" /><Slider label="Effects volume" k="sfx" />
      <Slider label="Voice volume" k="voice" /><Slider label="Subtitle size" k="subtitleSize" min={0.8} max={1.6} step={0.1} />
      <Toggle label="Cinematic dialogue advances by itself" k="autoplay" /><Toggle label="Skip cinematics automatically" k="skipCinematics" />
      <Slider label="Mouse sensitivity" k="sens" min={0.2} max={3} step={0.05} /><Slider label="Field of view" k="fov" min={55} max={100} step={1} />
      <Slider label="Draw distance" k="drawDist" min={0.5} max={2} step={0.1} /><Slider label="Traffic density" k="traffic" min={0} max={1.5} step={0.1} /><Slider label="Pedestrian density" k="peds" min={0} max={1.5} step={0.1} />
      <label className="flex items-center justify-between text-sm"><span>Graphics quality</span><select className="bg-black/60 border border-white/30 px-2 py-1" value={settings.quality} onChange={(e) => upd({ quality: e.target.value as any }, true)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      <Toggle label="Auto Optimize (target 30 FPS)" k="autoOptimize" />
      <Toggle label="Shadows" k="shadows" /><Toggle label="Bloom (neon glow)" k="bloom" /><Toggle label="Ambient occlusion (SSAO)" k="ssao" /><Toggle label="Planar reflections (sea + wet roads)" k="reflections" /><Toggle label="Invert Y axis" k="invertY" /><Toggle label="Rotate minimap with camera" k="minimapRot" /><Toggle label="Show HUD" k="showHud" />
    </div>
  );
}

function Pause() {
  const h = useHud();
  const [tab, setTab] = useState<"main" | "controls" | "settings" | "stats" | "missions">("main");
  useEffect(() => { store.set({ stats: game.statsView() }); }, []);
  const m = game.missions;
  return (
    <div className="absolute inset-0 bg-black/60 flex items-center justify-center scan">
      <div className="panel p-6 w-[620px] max-h-[86vh] overflow-auto">
        <div className="font-orb text-3xl text-pink-400 neon-text mb-4">PAUSED</div>
        {tab === "main" && (
          <div className="flex flex-col gap-2">
            <button className="btn" onClick={() => game.resume()}>Resume</button>
            <button className="btn" onClick={() => store.set({ screen: "map" })}>Map</button>
            <button className="btn" onClick={() => setTab("missions")}>Jobs & Progress</button>
            <button className="btn" onClick={() => store.set({ screen: "archive" })}>Story Archive</button>
            <button className="btn" onClick={() => { store.set({ stats: game.statsView() }); setTab("stats"); }}>Stats</button>
            <button className="btn" onClick={() => setTab("settings")}>Settings</button>
            <button className="btn" onClick={() => setTab("controls")}>Controls</button>
            <button className="btn" onClick={() => { game.save(); game.notify("Game saved", "good"); }}>Save Game (anywhere)</button>
            <button className="btn" onClick={() => game.quitToTitle()}>Quit to Title</button>
          </div>
        )}
        {tab === "controls" && <ControlsList />}
        {tab === "settings" && <SettingsPanel />}
        {tab === "stats" && <div className="grid grid-cols-2 gap-2 text-lg">{Object.entries(h.stats).map(([k, v]) => <div key={k} className="flex justify-between border-b border-white/10"><span className="opacity-70">{k}</span><span className="font-orb text-base">{String(v)}</span></div>)}</div>}
        {tab === "missions" && (
          <div className="flex flex-col gap-2">
            {m.defs.map((d) => {
              const c = CHARACTERS.find((q) => q.id === d.char)!;
              const done = m.done.has(d.id), avail = m.available(d);
              return <div key={d.id} className="p-3 border border-white/15 bg-black/30" style={{ borderLeft: `4px solid ${c.color}`, opacity: done ? 0.55 : avail ? 1 : 0.4 }}>
                <div className="flex justify-between"><span className="font-orb text-sm">{d.name}</span><span className="text-xs" style={{ color: c.color }}>{c.short}</span></div>
                <div className="text-sm opacity-80">{d.desc}</div><div className="text-xs mt-1 text-yellow-300">{done ? "✔ COMPLETE" : avail ? `Available · ${fmt(d.reward)}` : "Locked — finish earlier jobs"}</div>
                {avail && <button className="btn mt-2 !py-1 !text-xs" onClick={() => { game.waypoint = d.start(); game.notify("Waypoint set", "info"); }}>Set waypoint</button>}
              </div>;
            })}
            <div className="text-sm opacity-80 mt-2">Lucky cats: {m.act.packagesFound}/30 · Stunt jumps: {m.act.stuntsDone.size}/10 · Races won: {m.act.raceDone.size}/2</div>
          </div>
        )}
        {tab !== "main" && <button className="btn mt-4" onClick={() => setTab("main")}>Back</button>}
      </div>
    </div>
  );
}

function MapScreen() {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useRef({ zoom: 1.0, cx: 0, cz: 0, drag: false, moved: 0, lx: 0, ly: 0 });
  const [, setT] = useState(0);
  useEffect(() => {
    const s = st.current; s.cx = game.player.x; s.cz = game.player.z; s.zoom = 0.9;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = ref.current; if (!c) return;
      const W = c.width = c.clientWidth, H = c.height = c.clientHeight;
      const g = c.getContext("2d")!;
      g.fillStyle = "#07101c"; g.fillRect(0, 0, W, H);
      const base = game.world.mapCanvas; const ext = 2700, k = base.width / ext;
      const scale = (Math.min(W, H) / 1500) * s.zoom; // px per metre
      g.save(); g.translate(W / 2, H / 2); g.scale(scale, scale);
      g.translate(-s.cx, -s.cz);
      g.imageSmoothingEnabled = true;
      g.drawImage(base, -ext / 2, -ext / 2, ext, ext);
      // labels
      const acc: Record<string, { x: number; z: number; n: number }> = {};
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { if (!cellLand(i, j)) continue; const kd = districtAt(i, j); if (kd === "resi") continue; const a = acc[kd] || (acc[kd] = { x: 0, z: 0, n: 0 }); a.x += lineX(i) + P / 2; a.z += lineZ(j) + P / 2; a.n++; }
      g.textAlign = "center"; g.textBaseline = "middle";
      for (const [kd, a] of Object.entries(acc)) {
        const d = DISTRICTS[kd as keyof typeof DISTRICTS];
        g.font = `bold ${Math.max(14, 26 / Math.max(scale * 1.2, 0.4))}px Rajdhani`; g.lineWidth = 5 / scale * 0.6; g.strokeStyle = "rgba(0,0,0,.85)";
        g.fillStyle = "#e8f1ff"; const x = a.x / a.n, z = a.z / a.n; g.strokeText(d.name, x, z); g.fillText(d.name, x, z);
        g.font = `bold ${Math.max(10, 16 / Math.max(scale * 1.2, 0.4))}px "Noto Sans JP"`; g.fillStyle = "#9ad0ff"; g.fillText(d.jp, x, z + 30 / Math.max(scale * 1.2, 0.5));
      }
      const mk = (x: number, z: number, col: string, r = 10, txt = "") => { g.beginPath(); g.arc(x, z, r / Math.max(scale, 0.3) * 0.8, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2 / scale; g.strokeStyle = "#000"; g.stroke(); if (txt) { g.font = `bold ${14 / Math.max(scale, 0.3)}px Rajdhani`; g.fillStyle = "#000"; g.fillText(txt, x, z); } };
      for (const pl of game.world.places) { if (pl.type === "landmark") continue; const col = pl.type === "hospital" ? "#ff5a7a" : pl.type === "police" ? "#4a6aff" : "#" + game.placeColor(pl.type).toString(16).padStart(6, "0"); mk(pl.x, pl.z, col, 8, pl.type === "hospital" ? "+" : pl.type === "police" ? "P" : pl.type === "gunshop" ? "G" : pl.type === "safehouse" ? "H" : pl.type === "konbini" ? "C" : pl.type === "stunt" ? "S" : ""); }
      for (const m of game.missions.markers()) mk(m.x, m.z, "#" + m.color.toString(16).padStart(6, "0"), 12, "★");
      for (const pk of game.missions.act.packages) if (pk.found) { /* hidden */ }
      if (game.waypoint) mk(game.waypoint.x, game.waypoint.z, "#ffee33", 12, "◎");
      const p = game.player; const hd = p.vehicle ? p.vehicle.yaw : p.yaw;
      g.save(); g.translate(p.x, p.z); g.rotate(-hd + Math.PI); g.scale(1 / Math.max(scale, 0.3), 1 / Math.max(scale, 0.3)); g.fillStyle = "#fff"; g.strokeStyle = "#000"; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -14); g.lineTo(10, 10); g.lineTo(0, 5); g.lineTo(-10, 10); g.closePath(); g.fill(); g.stroke(); g.restore();
      g.restore();
      setT((x) => (x + 1) % 1000);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);
  const toWorld = (e: React.MouseEvent) => {
    const c = ref.current!, r = c.getBoundingClientRect(); const s = st.current; const scale = (Math.min(c.width, c.height) / 1500) * s.zoom;
    return { x: s.cx + (e.clientX - r.left - c.width / 2) / scale, z: s.cz + (e.clientY - r.top - c.height / 2) / scale };
  };
  return (
    <div className="absolute inset-0 bg-black/90 flex flex-col">
      <div className="flex items-center justify-between px-5 py-3 border-b border-white/15"><div className="font-orb text-xl text-cyan-300">TOKYO MAP</div><div className="text-sm opacity-70">Drag to pan · wheel to zoom · click to set waypoint</div>
        <div className="flex gap-2"><button className="btn !py-1" onClick={() => { game.waypoint = null; }}>Clear waypoint</button><button className="btn !py-1" onClick={() => game.resume()}>Close (M)</button></div></div>
      <canvas ref={ref} className="flex-1 w-full cursor-crosshair"
        onMouseDown={(e) => { const s = st.current; s.drag = true; s.moved = 0; s.lx = e.clientX; s.ly = e.clientY; }}
        onMouseMove={(e) => { const s = st.current; if (!s.drag) return; const c = ref.current!; const scale = (Math.min(c.width, c.height) / 1500) * s.zoom; s.cx -= (e.clientX - s.lx) / scale; s.cz -= (e.clientY - s.ly) / scale; s.moved += Math.abs(e.clientX - s.lx) + Math.abs(e.clientY - s.ly); s.lx = e.clientX; s.ly = e.clientY; }}
        onMouseUp={(e) => { const s = st.current; s.drag = false; if (s.moved < 6) { game.waypoint = toWorld(e); game.audio.play("ui"); } }}
        onWheel={(e) => { const s = st.current; s.zoom = Math.min(5, Math.max(0.4, s.zoom * (e.deltaY < 0 ? 1.15 : 0.87))); }} />
    </div>
  );
}

function Phone() {
  const h = useHud();
  const [tab, setTab] = useState<"home" | "cheats">("home");
  const contacts = [
    { id: "kuroi", name: "Madame Kuroi", desc: "Ask about available jobs" }, { id: "mechanic", name: "Mechanic Daisuke", desc: "Deliver your personal vehicle nearby" },
    { id: "weather", name: "Weather Service", desc: "Check / change the forecast" },
  ];
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/60">
      <div className="w-[340px] h-[560px] rounded-[34px] border-[6px] border-neutral-700 bg-gradient-to-b from-neutral-900 to-black p-4 shadow-[0_0_60px_rgba(0,229,255,.25)] flex flex-col">
        <div className="flex justify-between text-xs opacity-70 mb-2"><span>{h.clock}</span><span>📶 NEONet</span></div>
        <div className="font-orb text-lg text-cyan-300 mb-2">{tab === "home" ? "CONTACTS" : "CODES"}</div>
        <div className="flex-1 overflow-auto flex flex-col gap-2">
          {tab === "home" && contacts.map((c) => <button key={c.id} className="text-left p-3 rounded-xl bg-white/10 hover:bg-pink-500/30" onClick={() => { game.phoneCall(c.id); game.resume(); }}><div className="font-semibold">{c.name}</div><div className="text-xs opacity-70">{c.desc}</div></button>)}
          {tab === "home" && <button className="text-left p-3 rounded-xl bg-white/10 hover:bg-pink-500/30" onClick={() => { store.set({ screen: "map" }); }}><div className="font-semibold">🗺 Open Map</div></button>}
          {tab === "cheats" && <div className="text-sm leading-relaxed opacity-90">Type these words while playing:<br /><b>armory</b> – all weapons<br /><b>lawyer</b> – clear wanted<br /><b>wanted</b> – 5 stars<br /><b>heli</b>, <b>fastcar</b>, <b>bike</b>, <b>boat</b> – spawn rides<br /><b>money</b> – ¥50,000<br /><b>health</b> – restore<br /><b>super</b> – full ability<br /><b>night</b>, <b>sunny</b>, <b>rain</b> – time/weather</div>}
        </div>
        <div className="flex gap-2 mt-3"><button className="btn !py-1 flex-1" onClick={() => setTab(tab === "home" ? "cheats" : "home")}>{tab === "home" ? "Codes" : "Contacts"}</button><button className="btn !py-1 flex-1" onClick={() => game.resume()}>Close</button></div>
      </div>
    </div>
  );
}

function Shop() {
  const h = useHud();
  const s = h.shop; if (!s) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/65">
      <div className="panel p-5 w-[640px] max-h-[84vh] overflow-auto">
        <div className="flex justify-between items-center mb-3"><div className="font-orb text-2xl text-yellow-300 neon-text">{s.title}</div><div className="font-orb text-lg text-green-300">{fmt(h.cash)}</div></div>
        <div className="flex flex-col gap-2">
          {s.items.map((it) => (
            <button key={it.id} className="btn !normal-case !tracking-normal flex items-center justify-between" onClick={() => game.shopBuy(it.id)}>
              <span><span className="font-semibold block text-base">{it.label}</span><span className="text-xs opacity-70">{it.sub}</span></span>
              {it.price > 0 && <span className="font-orb text-sm text-green-300">{fmt(it.price)}</span>}
            </button>
          ))}
        </div>
        <button className="btn mt-4" onClick={() => { store.set({ shop: null }); game.resume(); }}>Leave</button>
      </div>
    </div>
  );
}

// ---------- Mini-games ----------
function Arcade() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [over, setOver] = useState<number | null>(null);
  useEffect(() => {
    const c = ref.current!, g = c.getContext("2d")!; const W = c.width, H = c.height;
    let x = W / 2, score = 0, lives = 3, t = 0, raf = 0, alive = true; const keys = new Set<string>(); const bullets: any[] = [], en: any[] = [], stars = Array.from({ length: 60 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: Math.random() * 2 + 0.5 }));
    let cd = 0;
    const kd = (e: KeyboardEvent) => { keys.add(e.code); if (e.code === "Escape") { alive = false; setOver(score); } e.stopPropagation(); e.preventDefault(); }, ku = (e: KeyboardEvent) => { keys.delete(e.code); e.stopPropagation(); };
    window.addEventListener("keydown", kd, true); window.addEventListener("keyup", ku, true);
    const loop = () => {
      raf = requestAnimationFrame(loop); if (!alive) return;
      t += 1 / 60; cd -= 1 / 60;
      if (keys.has("ArrowLeft") || keys.has("KeyA")) x -= 5; if (keys.has("ArrowRight") || keys.has("KeyD")) x += 5; x = Math.max(20, Math.min(W - 20, x));
      if ((keys.has("Space") || keys.has("KeyW")) && cd <= 0) { bullets.push({ x, y: H - 50 }); cd = 0.22; game.audio.play("beep"); }
      if (Math.random() < 0.03 + t * 0.0005) en.push({ x: Math.random() * (W - 40) + 20, y: -20, vx: (Math.random() - 0.5) * 2, hp: 1 });
      g.fillStyle = "#070714"; g.fillRect(0, 0, W, H);
      g.fillStyle = "#fff"; for (const s of stars) { s.y += s.s; if (s.y > H) s.y = 0; g.fillRect(s.x, s.y, s.s, s.s); }
      g.fillStyle = "#00e5ff"; g.beginPath(); g.moveTo(x, H - 60); g.lineTo(x + 18, H - 24); g.lineTo(x - 18, H - 24); g.fill();
      g.fillStyle = "#ffe600"; for (const b of bullets) { b.y -= 9; g.fillRect(b.x - 2, b.y, 4, 12); }
      for (const e of en) { e.y += 1.8 + t * 0.01; e.x += e.vx; g.fillStyle = "#ff2d95"; g.fillRect(e.x - 14, e.y - 10, 28, 20); g.fillStyle = "#000"; g.fillRect(e.x - 8, e.y - 4, 5, 5); g.fillRect(e.x + 3, e.y - 4, 5, 5); for (const b of bullets) if (Math.abs(b.x - e.x) < 16 && Math.abs(b.y - e.y) < 14) { e.hp = 0; b.y = -99; score += 100; } if (e.y > H) { e.hp = 0; lives--; } }
      for (let i = en.length - 1; i >= 0; i--) if (en[i].hp <= 0) en.splice(i, 1);
      for (let i = bullets.length - 1; i >= 0; i--) if (bullets[i].y < -10) bullets.splice(i, 1);
      g.fillStyle = "#fff"; g.font = "20px Orbitron"; g.fillText("SCORE " + score, 14, 28); g.fillText("♥".repeat(Math.max(0, lives)), W - 100, 28);
      if (lives <= 0) { alive = false; setOver(score); }
    };
    loop();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("keydown", kd, true); window.removeEventListener("keyup", ku, true); };
  }, []);
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/80">
      <div className="panel p-4"><div className="font-orb text-xl text-purple-300 mb-2">STARFALL DEFENDER</div>
        <canvas ref={ref} width={520} height={560} className="border border-white/30" />
        <div className="text-sm opacity-70 mt-1">← → move · Space fire · Esc to quit</div>
        {over !== null && <div className="mt-2"><div className="font-orb text-lg">Game over · Score {over} · Prize {fmt(over * 2)}</div><button className="btn mt-2" onClick={() => { game.addCash(over * 2); game.resume(); }}>Collect prize</button></div>}
        {over === null && <button className="btn mt-2 !py-1" onClick={() => game.resume()}>Leave</button>}
      </div>
    </div>
  );
}

function Pachinko() {
  const h = useHud();
  const [reels, setReels] = useState(["7", "7", "7"]); const [msg, setMsg] = useState("Bet ¥500 per spin"); const [spin, setSpin] = useState(false);
  const sym = ["🍒", "🔔", "🍋", "⭐", "7", "🐉"];
  const go = () => {
    if (spin) return; if (game.cash < 500) { setMsg("Not enough cash"); return; }
    game.addCash(-500); setSpin(true); game.audio.play("beep");
    let n = 0; const iv = setInterval(() => { setReels([0, 1, 2].map(() => sym[Math.floor(Math.random() * sym.length)])); n++; if (n > 14) { clearInterval(iv); const r = [0, 1, 2].map(() => sym[Math.random() < 0.18 ? 4 : Math.floor(Math.random() * sym.length)]); setReels(r); setSpin(false);
      const all = r[0] === r[1] && r[1] === r[2]; const two = r[0] === r[1] || r[1] === r[2] || r[0] === r[2];
      if (all) { const win = r[0] === "7" ? 25000 : r[0] === "🐉" ? 15000 : 6000; game.addCash(win); setMsg(`JACKPOT! ${fmt(win)}`); game.audio.play("stunt"); } else if (two) { game.addCash(700); setMsg("Pair! +¥700"); game.audio.play("cash"); } else setMsg("No luck…"); } }, 70);
  };
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/80">
      <div className="panel p-6 w-[460px] text-center"><div className="font-orb text-2xl text-yellow-300 neon-text">GOLDEN DRAGON パチンコ</div>
        <div className="flex justify-center gap-3 my-6">{reels.map((r, i) => <div key={i} className="w-24 h-28 text-6xl flex items-center justify-center bg-black border-2 border-yellow-400 shadow-[0_0_18px_#facc15]">{r}</div>)}</div>
        <div className="text-lg mb-2">{msg}</div><div className="font-orb text-green-300 mb-3">{fmt(h.cash)}</div>
        <div className="flex gap-2 justify-center"><button className="btn" disabled={spin} onClick={go}>Spin · ¥500</button><button className="btn" onClick={() => game.resume()}>Leave</button></div></div>
    </div>
  );
}

export function Screens() {
  const h = useHud();
  const screen = h.screen;
  return (
    <>
      {screen === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center scan" style={{ background: "radial-gradient(circle at 50% 40%, #1a0d33, #05060b 70%)" }}>
          <div className="font-orb text-6xl font-black text-pink-500 neon-text flick">NEON <span className="text-cyan-300">SYNDICATE</span></div>
          <div className="font-orb text-2xl tracking-[.3em] text-yellow-300 neon-text mt-2">THE FALL OF TOKYO</div>
          <div className="w-[420px] h-2 bg-white/10 mt-10 overflow-hidden"><div className="h-full" style={{ width: `${h.loadPct * 100}%`, background: "linear-gradient(90deg,#ff2d95,#00e5ff)", boxShadow: "0 0 14px #ff2d95", transition: "width .3s" }} /></div>
          <div className="mt-3 text-sm opacity-70 font-orb">{h.loadMsg}</div>
        </div>
      )}
      {screen === "title" && <Title />}
      {screen === "pause" && <Pause />}
      {screen === "map" && <MapScreen />}
      {screen === "phone" && <Phone />}
      {screen === "shop" && <Shop />}
      {screen === "arcade" && <Arcade />}
      {screen === "pachinko" && <Pachinko />}
      {screen === "choice" && <ChoiceScreen />}
      {screen === "archive" && <ArchiveScreen />}
    </>
  );
}
void WEAPONS;
