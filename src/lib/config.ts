/** CARE hands this over from the plugin's entry in its plugin config. */
export interface PluginMeta {
  config?: Record<string, unknown>;
}

/**
 * `plan`: one model writes down what was said, and one decides what to do about
 * it. `live`: one model hears and speaks. The first is what a site starts with.
 */
export const MODES = ["plan", "live"] as const;
export type Mode = (typeof MODES)[number];

/** What the administrator set up for everyone. */
export interface Config {
  /** For example https://medispeak.example.org/api/v2 */
  medispeakUrl: string;
  /** How Filly understands people here, unless they choose otherwise. */
  mode: Mode;
  /** ISO 639-1 codes of the languages clinicians can choose from. */
  languages: string[];
  /** Whether saying yes is enough, or Yes has to be pressed. */
  spokenYes: boolean;
  /** Seconds in which a save they asked for can be stopped. 0: always ask. */
  countdown: number;
  /** Whether recordings may stay on the computer for a while. */
  history: boolean;
}

/** The most Medispeak accepts. */
const MAX_LANGUAGES = 8;
const COUNTDOWN_SECONDS = 3;
const MAX_COUNTDOWN_SECONDS = 15;
const DEFAULT_LANGUAGES = "en,hi,ml,ta";

/** ISO 639-1 codes from a list like "en,ml". */
const codesIn = (list: unknown) =>
  String(list)
    .split(",")
    .map((code) => code.trim().toLowerCase())
    .filter((code) => /^[a-z]{2}$/.test(code))
    .slice(0, MAX_LANGUAGES);

export function readConfig(meta?: PluginMeta): Config | null {
  const {
    MEDISPEAK_API_URL: url,
    FILLY_MODE: mode,
    // As in care_filly_fe, a build can bring its own list.
    FILLY_LANGUAGES: list = import.meta.env.REACT_FILLY_LANGUAGES,
    FILLY_SPOKEN_YES: spokenYes,
    FILLY_COUNTDOWN: countdown = COUNTDOWN_SECONDS,
    FILLY_HISTORY: history,
  } = meta?.config ?? {};
  if (typeof url !== "string" || !url) return null;
  const languages = codesIn(list);
  // Where a voice may not say yes, it may not start a countdown either.
  const voiceCounts = String(spokenYes) !== "false";
  const seconds = voiceCounts ? Number(countdown) || 0 : 0;
  return {
    medispeakUrl: url.replace(/\/+$/, ""),
    mode: MODES.find((one) => one === mode) ?? MODES[0],
    languages: languages.length ? languages : codesIn(DEFAULT_LANGUAGES),
    spokenYes: voiceCounts,
    countdown: Math.min(Math.max(seconds, 0), MAX_COUNTDOWN_SECONDS),
    history: String(history) !== "false",
  };
}
