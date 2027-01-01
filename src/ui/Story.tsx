// Story presentation: letterbox, dialogue box, cards, choices and the story archive.
import { useState } from "react";
import { game } from "../game/game";
import { settings, store, useHud } from "../game/store";
import { CHARACTERS } from "../game/config";
import { ACTS, ARCHIVE, ENDINGS, LINES, SPEAKERS } from "../game/story/data";
import { STORY_IDS } from "../game/story/campaign";

export function StoryOverlay() {
  const h = useHud();
  const s = h.story;
  if (h.screen !== "game") return null;
  const size = settings.subtitleSize || 1;
  return (
    <div className="absolute inset-0 pointer-events-none z-20">
      {s.cine && <><div className="absolute top-0 inset-x-0 h-[9vh] bg-black" /><div className="absolute bottom-0 inset-x-0 h-[9vh] bg-black" /></>}
      {s.card && (
        <div className={`absolute inset-x-0 text-center px-4 pop ${s.cine ? "top-[38%]" : "top-[16%]"}`}>
          <div className="font-orb tracking-[.4em] text-sm text-yellow-300 hud-shadow">{s.card.kicker}</div>
          <div className="font-orb font-black text-4xl md:text-6xl mt-2 hud-shadow" style={{ textShadow: "0 0 18px #ff2d95, 0 2px 6px #000" }}>{s.card.title}</div>
          <div className="mt-3 text-lg md:text-xl hud-shadow">{s.card.sub}</div>
        </div>
      )}
      {s.line && (
        <div className="absolute left-1/2 -translate-x-1/2 flex gap-3 items-start w-[min(860px,94vw)] bg-black/75 border border-white/15 p-3" style={{ bottom: s.cine ? "10vh" : "17vh" }}>
          {s.line.portrait
            ? <img src={s.line.portrait} alt="" className="w-16 h-16 md:w-20 md:h-20 object-cover border-2 shrink-0" style={{ borderColor: s.line.color }} />
            : <div className="w-16 h-16 md:w-20 md:h-20 shrink-0 border-2 grid place-items-center font-orb text-2xl" style={{ borderColor: s.line.color, color: s.line.color }}>{s.line.who[0]}</div>}
          <div className="min-w-0">
            <div className="font-orb text-sm tracking-widest" style={{ color: s.line.color }}>{s.line.who}</div>
            <div className="leading-snug mt-1" style={{ fontSize: `${1.25 * size}rem` }}>{s.line.text}</div>
          </div>
        </div>
      )}
      {s.newEntry && <div className="absolute right-4 top-[11vh] bg-black/70 border border-yellow-300/50 px-3 py-2 text-sm pop">Story archive updated: <b>{s.newEntry}</b> <span className="opacity-60">[J]</span></div>}
      {s.cine && (
        <div className="absolute inset-x-0 bottom-0 h-[9vh] flex items-center justify-end gap-4 px-4 pointer-events-auto">
          <span className="text-xs opacity-60">Enter: next · Esc: pause</span>
          {s.skippable && <button className="btn !py-1 !px-3 !text-xs" onClick={() => game.story.skip()}>[ {s.card?.title === "THE FALL OF TOKYO" || !game.story.state.prologue ? "SKIP INTRO" : "SKIP SCENE"} ] <span className="opacity-60">Backspace</span></button>}
        </div>
      )}
    </div>
  );
}

export function ChoiceScreen() {
  const h = useHud();
  const c = h.story.choice;
  if (!c) return null;
  return (
    <div className="absolute inset-0 bg-black/75 grid place-items-center z-30 p-4">
      <div className="panel p-6 w-[min(640px,94vw)] max-h-[92vh] overflow-auto">
        <div className="font-orb text-xs tracking-[.4em] text-yellow-300">DECIDE</div>
        <div className="font-orb text-2xl mt-2 mb-4">{c.prompt}</div>
        <div className="grid gap-2">
          {c.options.map((o, i) => (
            <button key={o.label} className="btn" onClick={() => game.story.pick(i)}>
              {o.label}<div className="text-sm normal-case tracking-normal opacity-70 mt-1" style={{ fontFamily: "Rajdhani, sans-serif" }}>{o.sub}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const TABS = ["Progress", "People", "Evidence", "Recordings", "Relationships", "Events"] as const;

export function ArchiveScreen() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Progress");
  const st = game.story.state, m = game.missions;
  const defs = m.defs.filter((d) => STORY_IDS.includes(d.id));
  const entries = st.unlocked.map((k) => ARCHIVE[k]).filter((e) => e && e.kind === tab);
  const replayFinal = () => {
    store.set({ screen: "game", paused: false }); game.paused = false;
    const opts = [
      { label: "Release everything", sub: "Every name, tonight.", id: "release" },
      { label: "Take control of the network", sub: "Hold it so nobody else can.", id: "take" },
      { label: "Let Mika keep it", sub: "No one gets it. Not even you.", id: "keep" }];
    game.story.choose("Project Zero is in your hands.", opts, (i) => { st.decisions.final = opts[i].id; game.story.reachEnding(game.story.resolve(opts[i].id)); });
  };
  return (
    <div className="absolute inset-0 bg-black/85 grid place-items-center z-30 p-4">
      <div className="panel p-5 w-[min(900px,96vw)] h-[min(640px,92vh)] flex flex-col">
        <div className="flex items-center justify-between gap-3">
          <div className="font-orb text-xl text-cyan-300">STORY ARCHIVE</div>
          <button className="btn !py-1" onClick={() => game.resume()}>Close</button>
        </div>
        <div className="flex flex-wrap gap-2 my-3">{TABS.map((t) => <button key={t} className={`btn !py-1 !px-3 !text-xs ${t === tab ? "!border-pink-500" : ""}`} onClick={() => setTab(t)}>{t}</button>)}</div>
        <div className="overflow-auto flex-1 pr-2">
          {tab === "Progress" && (
            <div className="grid gap-4">
              <div className="font-orb text-lg">{ACTS[game.story.act()]}</div>
              <div className="text-sm opacity-70">{defs.filter((d) => m.done.has(d.id)).length} of {defs.length} story missions completed · {st.unlocked.length} discoveries</div>
              {CHARACTERS.map((c) => (
                <div key={c.id}>
                  <div className="font-orb text-sm mb-1" style={{ color: c.color }}>{c.name}</div>
                  {defs.filter((d) => d.char === c.id && (m.done.has(d.id) || m.available(d))).map((d) => (
                    <div key={d.id} className="flex justify-between gap-3 border-b border-white/10 py-1">
                      <span>{d.name}</span>
                      {m.done.has(d.id) ? <span className="text-green-400">Completed</span> : <button className="text-yellow-300 underline" onClick={() => { game.waypoint = d.start(); game.resume(); }}>Available · set waypoint</button>}
                    </div>
                  ))}
                </div>
              ))}
              {st.endings.length > 0 && (
                <div>
                  <div className="font-orb text-sm mb-1 text-yellow-300">Endings seen</div>
                  {st.endings.map((e) => <div key={e}>{ENDINGS[e].title}</div>)}
                  <button className="btn mt-2" onClick={replayFinal}>Replay the final choice</button>
                </div>
              )}
            </div>
          )}
          {tab !== "Progress" && (entries.length === 0
            ? <div className="opacity-60">Nothing here yet. Play the story to fill it in.</div>
            : entries.map((e) => (
              <div key={e.title} className="border-b border-white/10 py-3">
                <div className="font-semibold text-lg">{e.title}</div>
                <div className="opacity-80">{e.text}</div>
                {e.lines && <button className="btn !py-1 !px-3 !text-xs mt-2" onClick={async () => { for (const id of e.lines!) await new Promise<void>((res) => { void game.story.voice.play(id, (d) => setTimeout(res, (d || 2) * 1000 + 200)); }); }}>▶ Play</button>}
                {e.lines && <div className="text-sm opacity-60 mt-1">{e.lines.map((id) => <div key={id}>{SPEAKERS[LINES[id][0]].name}: “{LINES[id][1]}”</div>)}</div>}
              </div>
            )))}
        </div>
      </div>
    </div>
  );
}
