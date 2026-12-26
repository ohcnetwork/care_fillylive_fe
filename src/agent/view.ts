import { createStore } from "@/lib/store";
import type { Place } from "@/page/places";
import type { Approval } from "@/safety/gate";
import type { Drawing } from "@/tools/draw";
import type { Ending } from "@/voice/medispeak";

export interface Target {
  element: Place;
  /** Filly is about to act on it, presses it now, draws on it, or shows it. */
  why: "act" | "press" | "draw" | "show";
  /** How long Filly's pointer takes to get there. */
  ms: number;
  /** The colour it draws in. Null for the usual one. */
  colour: string | null;
}

/** What the clinician sees of a call. */
export interface View {
  phase: "idle" | "connecting" | "live";
  activity: "listening" | "hearing" | "thinking" | "acting" | "speaking";
  muted: boolean;
  /** Filly works from a recording, so it does not listen. */
  recorded: boolean;
  /** Whether Filly can be heard, or only read. */
  speaks: boolean;
  /** Filly's latest words, as they are spoken. */
  caption: string;
  /** The clinician's latest words, as they were understood. */
  heard: string;
  approval: Approval | null;
  target: Target | null;
  drawings: Drawing[];
  /** Why the last call ended, when it was not the clinician's choice. */
  ending: Ending | null;
}

export const QUIET: View = {
  phase: "idle",
  activity: "listening",
  muted: false,
  recorded: false,
  speaks: true,
  caption: "",
  heard: "",
  approval: null,
  target: null,
  drawings: [],
  ending: null,
};

export const view = createStore<View>(QUIET);

/** From Filly to a control, or back. */
export const FLIGHT_MS = 160;
/** From one control to the next. */
const HOP_MS = 80;

export const isMotionReduced = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Sends Filly's pointer to an element. Returns how long that takes. */
export function pointAt(
  element: Place,
  why: Target["why"],
  colour: Target["colour"] = null,
) {
  const { target } = view.get();
  const isThere = target?.element === element || isMotionReduced();
  const ms = isThere ? 0 : target ? HOP_MS : FLIGHT_MS;
  view.set({ target: { element, why, ms, colour } });
  return ms;
}
