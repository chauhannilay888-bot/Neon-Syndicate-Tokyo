import { useEffect, useRef } from "react";
import { game } from "./game/game";
import { useHud } from "./game/store";
import { Hud } from "./ui/Hud";
import { Screens } from "./ui/Screens";
import { StoryOverlay } from "./ui/Story";

export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  const hud = useHud();
  useEffect(() => {
    (window as any).__game = game;
    if (ref.current && !game.initialized) game.init(ref.current).catch((e) => console.error(e));
  }, []);
  return (
    <div className="fixed inset-0 bg-black">
      <canvas ref={ref} className="absolute inset-0 w-full h-full block" />
      {hud.screen !== "loading" && hud.screen !== "title" && <Hud />}
      <StoryOverlay />
      <Screens />
    </div>
  );
}
