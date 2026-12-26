import { type Config, MODES, type Mode } from "@/lib/config";

/** What the speech provider offers. Medispeak accepts no others. */
export const VOICES = [
  "alloy",
  "ash",
  "ballad",
  "cedar",
  "coral",
  "echo",
  "marin",
  "sage",
  "shimmer",
  "verse",
];

/** Seconds that notes and drawings can stay. 0: until they are cleared. */
export const NOTE_SECONDS = [10, 15, 30, 0];
const DEFAULT_NOTE_SECONDS = 15;

const COUNTDOWN_SECONDS = [3, 5, 10];

/** How large Filly can be, in percent. */
export const SIZE = { min: 75, max: 250, step: 25 };

/** Where Filly stands: 0 is as far left or up as it goes, 1 right or down. */
export interface Place {
  x: number;
  y: number;
}

/** Until they change it. */
export const STANDARD = { size: 100, place: { x: 1, y: 1 } };

/**
 * What "save it" leads to: a countdown of so many seconds, or a question that
 * is answered by voice, or only with the Yes button.
 */
export type Saving = number | "say_yes" | "press_yes";

/** What a clinician chose. Whatever is missing follows the site. */
export interface Choices {
  enabled?: boolean;
  shortcut?: boolean;
  mode?: Mode;
  language?: string | null;
  speaks?: boolean;
  voice?: string;
  saving?: Saving;
  noteSeconds?: number;
  history?: boolean;
  size?: number;
  place?: Place;
}

export type Settings = Required<Omit<Choices, "voice">> & {
  medispeakUrl: string;
  languages: string[];
  /** The one they speak. null: detected, and one of `languages`. */
  language: string | null;
  /** null: the voice that Medispeak is set to. */
  voice: string | null;
};

/**
 * From the site's own setting to the strictest. A clinician can be more
 * careful than the site asks for, never less.
 */
export function savingsAt({ spokenYes, countdown }: Config): Saving[] {
  if (!spokenYes) return ["press_yes"];
  if (!countdown) return ["say_yes", "press_yes"];
  const longer = COUNTDOWN_SECONDS.filter((seconds) => seconds > countdown);
  return [countdown, ...longer, "say_yes", "press_yes"];
}

const within = (value: unknown, min: number, max: number) =>
  typeof value === "number" && value >= min && value <= max;

/** The site's setup with the clinician's choices, where those are possible. */
export function settingsOf(config: Config, choices: Choices): Settings {
  const pick = <T>(options: readonly T[], choice: unknown, fallback: T) =>
    options.find((option) => option === choice) ?? fallback;
  const savings = savingsAt(config);
  const { size, place } = choices;
  return {
    medispeakUrl: config.medispeakUrl,
    enabled: choices.enabled !== false,
    shortcut: choices.shortcut !== false,
    mode: pick(MODES, choices.mode, config.mode),
    language: pick<string | null>(config.languages, choices.language, null),
    languages: config.languages,
    speaks: choices.speaks !== false,
    voice: pick<string | null>(VOICES, choices.voice, null),
    saving: pick(savings, choices.saving, savings[0]),
    noteSeconds: pick(NOTE_SECONDS, choices.noteSeconds, DEFAULT_NOTE_SECONDS),
    history: config.history && choices.history !== false,
    size: within(size, SIZE.min, SIZE.max) ? size! : STANDARD.size,
    place:
      place && within(place.x, 0, 1) && within(place.y, 0, 1)
        ? place
        : STANDARD.place,
  };
}
