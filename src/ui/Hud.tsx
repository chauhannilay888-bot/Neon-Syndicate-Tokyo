import { useEffect, useRef } from "react";
import { game } from "../game/game";
import { useHud } from "../game/store";
import { CHARACTERS, WEAPONS } from "../game/config";

const fmt = (n: number) => "¥" + Math.round(n).toLocaleString("en-US");

function Stars({ n, flash, search }: { n: number; flash: boolean; search: boolean }) {
  return (
    <div className="flex gap-1 text-3xl hud-shadow">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={i < n ? (search && flash ? "opacity-30" : "") : "opacity-25"} style={{ color: i < n ? "#ffd84a" : "#999", textShadow: i < n ? "0 0 10px #ffb300" : undefined }}>★</span>
      ))}
    </div>
  );
}

function Minimap() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { game.minimap = ref.current; return () => { if (game.minimap === ref.current) game.minimap = null; }; }, []);
  return <canvas ref={ref} width={380} height={380} className="w-[190px] h-[190px] rounded-full border-4 border-black/70 shadow-[0_0_20px_rgba(0,0,0,.8),0_0_0_2px_rgba(255,255,255,.35)]" />;
}

function Bar({ v, color, h = 8, w = 190 }: { v: number; color: string; h?: number; w?: number }) {
  return <div className="bg-black/60 border border-white/20 overflow-hidden" style={{ width: w, height: h }}><div style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, height: "100%", background: color, boxShadow: `0 0 8px ${color}` }} /></div>;
}

function Wheel({ kind, sel }: { kind: "weapon" | "char"; sel: number }) {
  const h = useHud();
  const items = kind === "weapon" ? h.weapons : h.chars;
  const n = items.length;
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/55">
      <div className="relative" style={{ width: 460, height: 460 }}>
        <div className="absolute inset-0 rounded-full border border-white/20 bg-black/50" />
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
          <div className="font-orb text-lg neon-text text-cyan-300">{kind === "weapon" ? "WEAPONS" : "SWITCH CHARACTER"}</div>
          <div className="text-xs opacity-70">move the mouse · release to select</div>
          {kind === "weapon" && sel >= 0 && <div className="mt-2 text-xl">{WEAPONS[sel]?.name}</div>}
          {kind === "char" && sel >= 0 && <div className="mt-2 text-xl">{CHARACTERS[sel]?.name}</div>}
        </div>
        {items.map((it: any, i: number) => {
          const a = (i / n) * Math.PI * 2 - Math.PI / 2;
          const r = kind === "weapon" ? 185 : 170;
          const x = 230 + Math.cos(a) * r, y = 230 + Math.sin(a) * r;
          const owned = kind === "weapon" ? it.owned : true;
          const active = sel === i;
          const col = kind === "char" ? it.color : "#ff2d95";
          return (
            <div key={i} className="absolute -translate-x-1/2 -translate-y-1/2 text-center pop" style={{ left: x, top: y, width: kind === "char" ? 130 : 96 }}>
              <div className="px-2 py-2 border rounded-md" style={{ borderColor: active ? col : "rgba(255,255,255,.2)", background: active ? col + "55" : "rgba(0,0,0,.6)", opacity: owned ? 1 : 0.3, boxShadow: active ? `0 0 20px ${col}` : "none" }}>
                <div className="font-orb text-[11px] leading-tight">{it.name}</div>
                {kind === "weapon" && owned && it.id !== "fist" && it.id !== "katana" && <div className="text-xs opacity-80">{it.id === "grenade" ? it.res : `${it.mag}/${it.res}`}</div>}
                {kind === "char" && <div className="mt-1"><Bar v={it.hp} color="#4ade80" h={5} w={100} /></div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Hud() {
  const h = useHud();
  if (h.story.cine) return <div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: h.fade }} />;
  if (!h.hudVisible) return null;
  const rageStyle = h.rageFx > 0.02 ? { background: `radial-gradient(ellipse at center, rgba(255,0,0,0) 40%, rgba(255,20,20,${0.5 * h.rageFx}) 100%)` } : undefined;
  const focusStyle = h.focusFx > 0.02 ? { background: `radial-gradient(ellipse at center, rgba(120,160,255,0) 35%, rgba(60,40,200,${0.55 * h.focusFx}) 100%)`, backdropFilter: `saturate(${1 - 0.5 * h.focusFx}) contrast(${1 + 0.1 * h.focusFx})` } : undefined;
  const dmg = h.damageFlash > 0.02 ? { background: `radial-gradient(ellipse at center, rgba(255,0,0,0) 30%, rgba(255,0,0,${0.55 * h.damageFlash}) 100%)` } : undefined;
  const lowHp = h.health / h.maxHealth < 0.25;
  const ch = CHARACTERS.find((c) => c.id === h.charId)!;
  const showClick = !h.locked && !h.noLock && h.screen === "game";
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden select-none" style={{ fontFamily: "Rajdhani, sans-serif" }}>
      {rageStyle && <div className="absolute inset-0" style={rageStyle} />}
      {focusStyle && <div className="absolute inset-0" style={focusStyle} />}
      {dmg && <div className="absolute inset-0" style={dmg} />}
      {lowHp && <div className="absolute inset-0 pulse" style={{ background: "radial-gradient(ellipse at center, rgba(255,0,0,0) 55%, rgba(200,0,0,.35) 100%)" }} />}
      {h.scope && (
        <div className="absolute inset-0" style={{ background: "radial-gradient(circle at center, transparent 0, transparent 47vmin, #000 47.6vmin)" }}>
          <svg className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: "94vmin", height: "94vmin" }} viewBox="-100 -100 200 200" fill="none" stroke="#000">
            <circle r="99" strokeWidth="1.5" />
            <path d="M-99 0H-30M30 0H99M0 30V99" strokeWidth="1.2" />
            <path d="M-30 0H-2.5M2.5 0H30M0 -30V-2.5M0 2.5V30" strokeWidth="0.35" />
            <path d="M-24 -1.5v3M-16 -1.5v3M-8 -1.5v3M8 -1.5v3M16 -1.5v3M24 -1.5v3M-1.5 8h3M-1.5 16h3M-1.5 24h3" strokeWidth="0.35" />
            <circle r="0.6" fill="#ff2222" stroke="none" />
            {h.aimLock && <circle r="7" stroke="#ff2222" strokeWidth="0.7" />}
          </svg>
          <div className="absolute left-1/2 -translate-x-1/2 text-white text-sm hud-shadow" style={{ bottom: "6vmin" }}>Hold SHIFT for extra zoom</div>
          {h.hitMarker > 0 && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-red-500 text-2xl font-bold">✕</div>}
        </div>
      )}
      {/* crosshair / aim dot — always visible when holding a gun */}
      {!h.scope && h.screen === "game" && (h.weaponType === "gun" || h.weaponType === "launcher" || h.aiming) && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          {/* Aim dot - always visible when holding a gun or aiming */}
          <div className="w-1 h-1 rounded-full bg-red-500 shadow-[0_0_6px_#ff0000,0_0_2px_#fff]" style={{ marginLeft: -3.5, marginTop: -3.5 }} />
          {h.aimLock && <div className="absolute rounded-full border-2 border-red-500" style={{ width: 24, height: 24, left: "50%", top: "50%", transform: "translate(-50%,-50%)" }} />}
          {/* Crosshair ring when aiming with gun or sniper */}
          <div className="absolute rounded-full border-2 border-white/80" style={{ width: h.aiming ? 36 : 56, height: h.aiming ? 36 : 56, left: "50%", top: "50%", transform: "translate(-50%,-50%)", transition: "all .1s" }} />
          {h.hitMarker > 0 && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-red-500 text-3xl font-bold" style={{ opacity: Math.min(1, h.hitMarker) }}>✕</div>}
        </div>
      )}

      {/* top-left: FPS, health, wanted */}
      <div className="absolute left-5 top-4 flex flex-col gap-1 hud-shadow">
        <div className="font-orb text-sm text-cyan-300">FPS {h.fps ?? "--"}</div>
        <div className="flex items-center gap-2">
          <Bar v={h.health / h.maxHealth} color="#4ade80" h={10} w={160} />
          <span className="text-xs font-semibold">{Math.ceil(h.health)}</span>
        </div>
        <div className="flex items-center gap-2">
          <Bar v={h.armor / 100} color="#60a5fa" h={6} w={160} />
        </div>
        <div className="mt-1"><Stars n={h.wanted} flash={h.wantedFlash} search={h.searching} /></div>
        {h.wanted > 0 && <div className="text-xs text-red-300 font-semibold">{h.searching ? "EVADING" : "WANTED"}</div>}
      </div>

      {/* top-left mission (below status) */}
      <div className="absolute left-5 top-28 max-w-[420px]">
        {h.missionName && <div className="font-orb text-xs tracking-[.25em] text-yellow-300 hud-shadow">{h.missionName.toUpperCase()}</div>}
        {h.objective && <div className="mt-1 px-3 py-2 bg-black/55 border-l-4 border-yellow-300 pop"><div className="text-lg font-semibold leading-tight hud-shadow">{h.objective}</div>{h.objectiveSub && <div className="text-sm text-white/70">{h.objectiveSub}</div>}{h.timer !== null && <div className="font-orb text-xl text-cyan-300 mt-1">{Math.max(0, h.timer).toFixed(1)}s</div>}</div>}
        <div className="mt-3 flex flex-col gap-1">
          {h.notices.map((n) => (
            <div key={n.id} className="pop px-3 py-1 text-base font-semibold hud-shadow border-l-4" style={{ background: "rgba(0,0,0,.5)", borderColor: n.kind === "bad" ? "#ff4a4a" : n.kind === "good" ? "#4aff8a" : n.kind === "stunt" ? "#ff9a2e" : "#6ac8ff", color: n.kind === "stunt" ? "#ffd27a" : "#fff" }}>{n.text}</div>
          ))}
        </div>
      </div>

      {/* top-right */}
      <div className="absolute right-5 top-3 text-right hud-shadow">
        <div className="font-orb text-3xl text-green-300 neon-text" style={{ color: "#8dff9a" }}>{fmt(h.cash)}</div>

        <div className="mt-1 text-lg opacity-90">{h.clock} · {h.weather}</div>
        <div className="text-sm opacity-70"><span className="font-semibold text-cyan-200">{h.district}</span> <span className="font-[Noto_Sans_JP]">{h.districtJp}</span></div>
      </div>

      {/* race */}
      {h.race && <div className="absolute top-4 left-1/2 -translate-x-1/2 font-orb text-xl hud-shadow text-center"><div className="text-yellow-300">CHECKPOINT {h.race.cp + 1}/{h.race.cps}</div>{h.timer !== null && <div className="text-3xl text-cyan-300">{h.timer.toFixed(1)}</div>}</div>}

      {/* characters + ability */}
      <div className="absolute right-5 top-[40%] flex flex-col gap-2">
        {h.chars.map((c) => (
          <div key={c.id} className="flex items-center gap-2 justify-end" style={{ opacity: c.id === h.charId ? 1 : 0.55 }}>
            <div className="text-right"><div className="font-orb text-[11px]" style={{ color: c.color }}>{c.name.toUpperCase()}</div><Bar v={c.hp} color={c.color} h={4} w={70} /></div>
            <div className="w-9 h-9 rounded-full border-2 flex items-center justify-center font-orb text-sm bg-black/60" style={{ borderColor: c.color, color: c.color, boxShadow: c.id === h.charId ? `0 0 14px ${c.color}` : "none" }}>{c.name[0]}</div>
          </div>
        ))}
        <div className="text-right mt-1"><div className="text-[11px] font-orb text-white/80">{ch.ability.toUpperCase()} <span className="opacity-60">[X]</span></div><div className="flex justify-end"><Bar v={h.ability} color={h.abilityActive ? "#fff" : ch.color} h={6} w={110} /></div></div>
      </div>

      {/* bottom-left minimap */}
      <div className="absolute left-5 bottom-5">
        <div className="relative"><Minimap />
          <div className="absolute -right-1 top-1/2 -translate-y-1/2 flex flex-col items-end text-[10px] gap-0.5"></div>
        </div>
        <div className="mt-2 flex flex-col gap-1"><Bar v={h.health / h.maxHealth} color="#4ade80" h={9} /><Bar v={h.armor / 100} color="#60a5fa" h={6} /></div>
        <div className="mt-2 text-sm hud-shadow"><span className="font-orb text-xs" style={{ color: h.radioColor }}>♪ {h.radio} {h.radioFreq && `· ${h.radioFreq}`}</span>{h.nowPlaying && <div className="text-xs opacity-70 truncate max-w-[260px]">{h.nowPlaying}</div>}</div>
      </div>

      {/* bottom-right: weapon / vehicle */}
      <div className="absolute right-5 bottom-5 text-right hud-shadow">
        {h.inVehicle && (
          <div className="mb-3">
            <div className="font-orb text-5xl leading-none">{Math.round(h.speed)}<span className="text-base ml-1 opacity-70">km/h</span></div>
            {h.flying && <div className="font-orb text-lg text-cyan-300">ALT {Math.round(h.alt)} m</div>}
            <div className="text-sm opacity-80">{h.vehName}</div>
            <div className="flex justify-end mt-1"><Bar v={h.vehHp} color={h.vehHp < 0.3 ? "#ff4a4a" : "#facc15"} h={6} w={170} /></div>
          </div>
        )}
        <div className="px-3 py-2 bg-black/50 border border-white/15">
          <div className="font-orb text-sm">{h.weapon}</div>
          {h.weaponType !== "melee" && <div className="font-orb text-2xl">{h.weaponId === "grenade" ? h.ammoRes : h.ammoMag}<span className="text-sm opacity-60"> / {h.weaponId === "grenade" ? "" : h.ammoRes}</span></div>}
        </div>
      </div>

      {/* prompt / subtitles / tip */}
      {h.prompt && <div className="absolute left-1/2 bottom-[17%] -translate-x-1/2 px-4 py-2 bg-black/65 border border-yellow-300/60 text-lg font-semibold hud-shadow pop">{h.prompt.startsWith("[E]") ? <><span className="px-2 py-0.5 mr-2 bg-yellow-300 text-black rounded font-bold">E</span>{h.prompt.slice(4)}</> : <><span className="px-2 py-0.5 mr-2 bg-yellow-300 text-black rounded font-bold">{h.prompt.startsWith("Hold") ? "E" : "E / F"}</span>{h.prompt}</>}</div>}
      {h.subtitle && <div className="absolute left-1/2 bottom-[8%] -translate-x-1/2 max-w-[760px] text-center px-4 py-2 bg-black/60 text-xl hud-shadow pop"><span className="font-bold mr-2" style={{ color: h.subtitle.color }}>{h.subtitle.who}:</span>{h.subtitle.text}</div>}
      {h.tip && <div className="absolute left-1/2 top-4 -translate-x-1/2 max-w-[640px] px-4 py-2 bg-black/60 border border-cyan-300/50 text-center text-base pop">💡 {h.tip}</div>}
      {h.banner && (
        <div className="absolute left-0 right-0 top-[28%] text-center pop">
          <div className={`font-orb text-5xl neon-text ${h.banner.kind === "fail" ? "text-red-400" : h.banner.kind === "pass" ? "text-yellow-300" : "text-cyan-300"}`}>{h.banner.title}</div>
          <div className="mt-2 text-xl hud-shadow">{h.banner.sub}</div>
        </div>
      )}

      {h.wheel !== "none" && <Wheel kind={h.wheel} sel={h.wheelSel} />}
      {h.wasted !== "none" && (
        <div className="absolute inset-0 flex items-center justify-center" style={{ background: "radial-gradient(ellipse at center, rgba(0,0,0,.2), rgba(0,0,0,.7))", backdropFilter: "grayscale(1)" }}>
          <div className={`font-orb text-8xl font-black tracking-widest ${h.wasted === "wasted" ? "text-red-600" : "text-blue-400"}`} style={{ textShadow: "0 0 40px currentColor" }}>{h.wasted === "wasted" ? "WASTED" : "BUSTED"}</div>
        </div>
      )}
      {showClick && <div className="absolute inset-0 flex items-end justify-center pb-24"><div className="px-5 py-2 bg-black/70 border border-white/30 pulse font-orb text-sm">CLICK TO CAPTURE MOUSE</div></div>}
      <div className="absolute inset-0 bg-black" style={{ opacity: h.fade }} />
      <div className="absolute inset-0" style={{ boxShadow: "inset 0 0 160px rgba(0,0,0,.55)" }} />
    </div>
  );
}
