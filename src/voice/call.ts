import type { Settings } from "@/lib/settings";
import { openLive } from "@/voice/live";
import {
  CallFailed,
  type Ending,
  type FunctionCall,
  MedispeakSession,
} from "@/voice/medispeak";
import { openMicrophone } from "@/voice/microphones";

/**
 * A voice connection to the model. Nothing outside this folder knows which
 * provider or transport is behind it, or whether it is one model or two: each
 * takes and sends the events of OpenAI's Realtime API.
 */
export interface Call {
  send(event: object): void;
  close(): void;
}

export interface ServerEvent {
  type: string;
  [key: string]: unknown;
}

/** What the model is told and given before the conversation starts. */
export interface Brief {
  instructions: string;
  tools: unknown[];
  languages: string[];
}

export interface CallOptions {
  settings: Settings;
  medispeak: MedispeakSession;
  microphone: MediaStream;
  brief: Brief;
  /** What these words plainly ask for, so no model has to be asked. */
  foresee(words: string): FunctionCall | null;
  onEvent(event: ServerEvent): void;
  /** The call can't go on. */
  onLost(ending: Ending): void;
  signal: AbortSignal;
}

interface Opening extends Pick<
  CallOptions,
  "settings" | "foresee" | "onEvent" | "onLost" | "signal"
> {
  /** Asked for alongside the microphone, so neither waits for the other. */
  medispeak: Promise<MedispeakSession>;
  /** What to tell the model depends on the mode the call ends up in. */
  brief(settings: Settings): Brief;
}

/** An open call, and the settings it could be opened with. */
export interface Opened {
  call: Call;
  settings: Settings;
  /** null when Filly works from a recording. */
  microphone: MediaStream | null;
}

/** Plan mode has no voice, so there an answer can only be written. */
const inPlanMode = (settings: Settings): Settings => ({
  ...settings,
  mode: "plan",
  speaks: false,
});

const isNotSetUp = (error: unknown) =>
  error instanceof CallFailed && error.ending === "not_set_up";

export async function openCall({
  settings,
  brief,
  ...options
}: Opening): Promise<Opened> {
  const { signal } = options;
  const microphone = await openMicrophone();
  const release = () => microphone.getTracks().forEach((track) => track.stop());
  if (signal.aborted) release();
  signal.throwIfAborted();
  signal.addEventListener("abort", release);
  microphone.getAudioTracks()[0].onended = () => options.onLost("failed");

  const medispeak = await options.medispeak;
  const open = async (
    connect: (options: CallOptions) => Promise<Call>,
    settings: Settings,
  ) => {
    const ready = { ...options, settings, medispeak, microphone };
    const call = await connect({ ...ready, brief: brief(settings) });
    return { call, settings, microphone };
  };
  // Loaded only where it is used: it brings its own model to notice speech.
  const plan = async () =>
    open((await import("@/voice/plan")).openPlan, inPlanMode(settings));

  if (settings.mode === "plan") return plan();
  return open(openLive, settings).catch((error) => {
    if (isNotSetUp(error)) return plan();
    throw error;
  });
}

/** Always in plan mode, because a live model can only listen as time passes. */
export async function openRecorded({
  settings,
  brief,
  ...options
}: Opening & {
  recording: Blob;
  /** It is this long, and somebody speaks in it so many times. */
  onReadable(durationMs: number, segments: number): void;
}): Promise<Opened & { words: string }> {
  const [{ openRecording }, medispeak] = await Promise.all([
    import("@/voice/plan"),
    options.medispeak,
  ]);
  const planned = inPlanMode(settings);
  const { call, words } = await openRecording({
    ...options,
    settings: planned,
    medispeak,
    brief: brief(planned),
  });
  return { call, words, settings: planned, microphone: null };
}
