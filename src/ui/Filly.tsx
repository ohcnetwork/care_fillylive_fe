import type { FillyState } from "@ohcnetwork/care-filly-character";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { isMotionReduced } from "@/agent/view";
import { whenIdle } from "@/lib/idle";
import type { Character } from "@/ui/character";

// Built from this script's own address, because CARE's page is on another one.
const IDLE = new URL("../assets/filly-idle.webp", import.meta.url).href;
const THINKING = new URL("../assets/filly-thinking.webp", import.meta.url).href;

/**
 * Filly, with a face for what it is doing. A picture stands in until the moving
 * one is there, which is too large to make CARE wait for, and where it cannot
 * be shown.
 */
export function Filly({
  mood,
  loudness = null,
}: {
  mood: FillyState;
  loudness?: number | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [character, setCharacter] = useState<Character | null>(null);

  useEffect(() => {
    if (isMotionReduced()) return;
    let hasLeft = false;
    let arrived: Character | null = null;
    const arrive = async () => {
      const { bringToLife } = await import("@/ui/character");
      if (hasLeft) return;
      arrived = await bringToLife(canvas.current!, () => setCharacter(null));
      if (hasLeft) arrived.leave();
      else setCharacter(arrived);
    };
    // Without 3D graphics there is still the picture.
    whenIdle(() => void arrive().catch(() => {}));
    return () => {
      hasLeft = true;
      arrived?.leave();
    };
  }, []);

  useEffect(() => {
    character?.feel(mood, loudness);
  }, [character, mood, loudness]);

  const place =
    "pointer-events-none absolute -inset-[9.375%] size-[118.75%] max-w-none select-none drop-shadow-[0_6px_10px_rgba(15,60,40,.25)]";
  return (
    <span className="relative block size-(--fillylive-size) shrink-0">
      <img
        src={mood === "thinking" ? THINKING : IDLE}
        alt=""
        draggable={false}
        className={clsx(place, character && "invisible")}
      />
      <canvas ref={canvas} className={clsx(place, !character && "invisible")} />
    </span>
  );
}
