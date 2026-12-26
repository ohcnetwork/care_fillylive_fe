import { type RefObject, useEffect, useRef } from "react";

import { FLIGHT_MS, type View, isMotionReduced } from "@/agent/view";
import { isField } from "@/page/controls";
import { type Place, isInSight } from "@/page/places";
import { Timer } from "@/ui/Countdown";
import { Frame, surround } from "@/ui/Frame";
import { eachFrame } from "@/ui/frames";
import type { Point } from "@/ui/shapes";

const progress = (ms: number, total: number) =>
  total ? Math.max(0, Math.min(ms / total, 1)) : 1;

/** CARE already shows which field has the focus. */
const hasOwnStyle = (place: Place) =>
  place instanceof Element && isField(place);

const middleOf = (rect: DOMRect | undefined): Point | null =>
  rect?.width
    ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    : null;

/** From the tip of the mouse to the far side of its timer, and a little more. */
const TIMER_PX = 54;

/**
 * Filly's own mouse, which turns into a pen to write or draw on the screen. It
 * flies out of Filly to what is being worked on, hops from there to the next,
 * and flies back in when there is nothing left to do. A button it presses, shows
 * or asks about gets a box. Before a step that can still be stopped, a timer
 * runs down on it.
 */
export function Pointer({
  view: { target, approval },
  home,
}: {
  view: Pick<View, "target" | "approval">;
  home: RefObject<HTMLElement | null>;
}) {
  const pointer = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGGElement>(null);
  const ripple = useRef<HTMLSpanElement>(null);
  /** Where the pointer is. Null while it is inside Filly. */
  const at = useRef<Point | null>(null);
  /** What the box is around. */
  const framed = useRef<Place | null>(null);
  const isAsking = approval !== null;
  const countdownMs = approval?.countdownMs ?? 0;

  useEffect(() => {
    const place = target?.element ?? null;
    if (!place && !at.current) return;
    const isStill = isMotionReduced();
    const flightMs = target?.ms ?? (isStill ? 0 : FLIGHT_MS);
    const isDrawing = target?.why === "draw";
    const isRinged = !!place && !isDrawing && (isAsking || !hasOwnStyle(place));
    /** On what it rests at, the words have to stay readable. */
    const isResting = isAsking || target?.why === "show";
    const tipOn = (rect: DOMRect) => {
      if (isDrawing) return { x: rect.right + 2, y: rect.bottom - 4 };
      if (isResting && isRinged) {
        const room = isAsking ? TIMER_PX : 0;
        return {
          x: Math.min(rect.right - 12, innerWidth - room),
          y: Math.min(rect.bottom - 10, innerHeight - room),
        };
      }
      return middleOf(rect);
    };
    const isFramed = framed.current === place;
    const homeRect = () => home.current?.getBoundingClientRect();
    const from = at.current ?? middleOf(homeRect()) ?? { x: 0, y: 0 };
    const began = performance.now();
    let to = from;
    if (target) {
      const { dataset, style } = pointer.current!;
      dataset.tool = isDrawing ? "pen" : "mouse";
      style.setProperty("--fillylive-ink", target.colour);
    }

    return eachFrame(() => {
      const ms = performance.now() - began;
      // What Filly draws lets everything through, so it would seem covered.
      const inSight =
        !place ||
        isDrawing ||
        !(place instanceof Element) ||
        isInSight(place, place);
      let rect: DOMRect | null = null;
      if (!place) to = middleOf(homeRect()) ?? to;
      // What was pressed is often gone by now. The pointer stays where it was.
      else if (inSight) {
        rect = place.getBoundingClientRect();
        to = tipOn(rect) ?? to;
      }
      const isBoxed = isRinged && !!rect && (isFramed || ms >= flightMs);
      framed.current = isBoxed ? place : null;
      surround(ring.current!, isBoxed ? rect : null);

      const left = 1 - progress(ms, flightMs);
      const moved = 1 - left ** 5;
      const isHome = !place && !left;
      const x = from.x + (to.x - from.x) * moved;
      const y = from.y + (to.y - from.y) * moved;
      at.current = isHome ? null : { x, y };
      pointer.current!.style.translate = `${x}px ${y}px`;
      pointer.current!.style.visibility = isHome ? "hidden" : "visible";
      return !isHome;
    });
    // Also when the same element is worked on again.
  }, [target, isAsking, home]);

  useEffect(() => {
    if (target?.why !== "press" || isMotionReduced()) return;
    ripple.current!.animate(
      [
        { opacity: 1, scale: 0.3 },
        { opacity: 0, scale: 1.5 },
      ],
      { duration: 450, easing: "ease-out" },
    );
  }, [target]);

  return (
    <>
      <svg
        aria-hidden
        className="text-ring pointer-events-none fixed inset-0 z-[65] size-full print:hidden"
      >
        <Frame ref={ring} name="ring" />
      </svg>
      <div
        ref={pointer}
        aria-hidden
        className="group pointer-events-none invisible fixed top-0 left-0 z-[80] print:hidden"
      >
        <span
          ref={ripple}
          className="border-primary bg-primary/30 absolute -top-4.5 -left-4.5 size-9 rounded-full border-2 opacity-0"
        />
        <svg
          data-fillylive="mouse"
          viewBox="0 0 24 24"
          className="fill-primary absolute -top-0.5 -left-0.5 size-6 drop-shadow-[0_3px_4px_rgba(0,0,0,.3)] group-data-[tool=pen]:hidden"
        >
          <path
            d="M2 2 21 9.5 12 12 9.5 21Z"
            stroke="#fff"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
        <svg
          data-fillylive="pen"
          viewBox="0 0 64 64"
          strokeLinejoin="round"
          className="fill-ink absolute -top-[46px] [--light:color-mix(in_srgb,var(--fillylive-ink)_15%,white)] -left-0.5 size-12 drop-shadow-[0_4px_5px_rgba(15,30,80,.3)] group-data-[tool=mouse]:hidden"
        >
          <path
            d="M3 61L10 43L21 54Z"
            className="fill-(--light)"
            stroke="#fff"
            strokeWidth="2.5"
          />
          <path d="M3 61L5.6 54.2L9.8 58.4Z" />
          <path
            d="M10 43L42 11Q47 6 52.5 11.5Q58 17 53 22L21 54Z"
            stroke="#fff"
            strokeWidth="2.5"
          />
          <path d="M36 17L47 28" strokeWidth="3" className="stroke-(--light)" />
        </svg>
        {countdownMs > 0 && <Timer key={approval!.askedAt} ms={countdownMs} />}
      </div>
    </>
  );
}
