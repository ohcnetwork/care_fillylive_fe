import type { Call, CallOptions } from "@/voice/call";
import { readRecording } from "@/voice/file";
import { CallFailed, type FunctionCall, type Item } from "@/voice/medispeak";
import { listenForSpeech } from "@/voice/speech";

/** Letters of conversation above which its start is left out, and what stays. */
const MAX_LENGTH = 120_000;
const KEPT_LENGTH = 60_000;
/** Medispeak takes at most 500 items. */
const MAX_ITEMS = 400;

/** Pieces of a recording that are written out at the same time. */
const AT_ONCE = 4;

const LEFT_OUT =
  "The start of this conversation is left out. What you saw then is gone: look or read again when you need it.";
const NOT_WRITTEN =
  "The clinician said something that could not be written out. Ask them to say it again.";

type Writer = Pick<CallOptions, "medispeak" | "brief" | "signal">;

/** What was said until a pause, written out in case that was all. */
interface Early {
  words: Promise<string>;
  stop: AbortController;
}

/** Writes out one piece of speech. It can't be asked for again as a step can. */
async function write({ medispeak, brief, signal }: Writer, piece: Blob) {
  const attempt = () => medispeak.transcribe(piece, brief.languages, signal);
  return attempt().catch((error) => {
    if (signal.aborted || endingOf(error) !== "failed") throw error;
    return attempt();
  });
}

const endingOf = (error: unknown) =>
  error instanceof CallFailed ? error.ending : "failed";

const messageFrom = (role: "user" | "system", text: string): Item => ({
  type: "message",
  role,
  content: [{ type: "input_text", text }],
});

const isFromClinician = ({ type, role }: Item) =>
  type === "message" && role === "user";

/** Leaves out the oldest turns of a long conversation, never the latest. */
function shorten(items: Item[]) {
  const lengths = items.map((item) => JSON.stringify(item).length);
  const lengthFrom = (start: number) =>
    lengths.slice(start).reduce((sum, length) => sum + length, 0);
  if (items.length <= MAX_ITEMS && lengthFrom(0) <= MAX_LENGTH) return items;
  const turns = items.flatMap((item, i) => (isFromClinician(item) ? [i] : []));
  const start = turns.find(
    (i) => items.length - i <= MAX_ITEMS / 2 && lengthFrom(i) <= KEPT_LENGTH,
  );
  const kept = items.slice(start ?? turns.at(-1) ?? 0);
  return [messageFrom("system", LEFT_OUT), ...kept];
}

/**
 * Does the work of a live model with two ordinary ones: each thing the
 * clinician says is written out, then the other model is asked for one step
 * after another. It keeps the conversation itself, because neither does.
 */
class Plan implements Call {
  #items: Item[] = [];
  /** The step being waited for. */
  #step: AbortController | null = null;
  /** Something was said or done that no step has answered yet. */
  #isOwed = false;
  #isHearing = false;
  /** Things said that are still being written out. */
  #unwritten = 0;
  /** The last of them, so they go into the conversation in order. */
  #written = Promise.resolve();
  #early: Early | null = null;
  /** What was asked for so plainly that no step is needed to know it. */
  #foreseen: FunctionCall | null = null;
  #ids = 0;

  constructor(private readonly options: Omit<CallOptions, "microphone">) {}

  send(event: object) {
    const { type, item } = event as { type: string; item: Item };
    if (type === "conversation.item.create") this.#items.push(item);
    if (type === "response.create") {
      this.#isOwed = true;
      // What they just said belongs in it.
      if (!this.#unwritten) void this.#respond();
    }
    if (type === "response.cancel") {
      this.#isOwed = false;
      this.#foreseen = null;
      this.#cancel();
    }
  }

  close() {
    this.#cancel();
  }

  onSpeechStart() {
    this.#isHearing = true;
    this.options.onEvent({
      type: "input_audio_buffer.speech_started",
      item_id: `said_${++this.#ids}`,
    });
    this.#cancel();
  }

  onPause(recording: Blob) {
    const { medispeak, brief, signal } = this.options;
    const stop = new AbortController();
    const until = AbortSignal.any([signal, stop.signal]);
    const words = medispeak.transcribe(recording, brief.languages, until);
    // Whoever wants the words finds out as well.
    words.catch(() => {});
    this.#early = { words, stop };
  }

  onGoOn() {
    this.#early?.stop.abort();
    this.#early = null;
  }

  onSpeechEnd(recordings: Blob[]) {
    const item_id = `said_${this.#ids}`;
    this.#isHearing = false;
    this.#unwritten++;
    this.options.onEvent({
      type: "input_audio_buffer.speech_stopped",
      item_id,
    });
    const words = this.#write(recordings, this.#early);
    this.#early = null;
    this.#written = this.#written.then(async () => {
      this.#add(item_id, await words);
      this.#unwritten--;
      if (!this.#isHearing && !this.#unwritten) void this.#respond();
    });
  }

  /** Resolves to null when it could not be written out. */
  async #write(recordings: Blob[], early: Early | null) {
    const known = await early?.words.catch(() => null);
    if (typeof known === "string") return known.trim();
    try {
      const texts = await Promise.all(
        recordings.map((piece) => write(this.options, piece)),
      );
      return texts.join(" ").trim();
    } catch (error) {
      this.#isOver(error);
      return null;
    }
  }

  #add(item_id: string, words: string | null) {
    const { onEvent, signal } = this.options;
    if (signal.aborted) return;
    const event = "conversation.item.input_audio_transcription";
    if (words === null) {
      onEvent({ type: `${event}.failed`, item_id });
      this.#items.push(messageFrom("system", NOT_WRITTEN));
      this.#foreseen = null;
    } else {
      onEvent({ type: `${event}.completed`, item_id, transcript: words });
      if (!words) return;
      // Together with something said before, it may mean something else.
      this.#foreseen = this.#isOwed ? null : this.options.foresee(words);
      this.#items.push(messageFrom("user", words));
    }
    this.#isOwed = true;
  }

  async #respond() {
    const { medispeak, brief, onEvent, signal } = this.options;
    if (signal.aborted) return;
    // It was only noise. Whoever listens may still want what it interrupted.
    if (!this.#isOwed) return this.#finish("completed");
    this.#cancel();
    onEvent({ type: "response.created" });

    const foreseen = this.#foreseen;
    this.#foreseen = null;
    if (foreseen) return this.#take([foreseen]);

    const step = new AbortController();
    this.#step = step;
    this.#items = shorten(this.#items);
    try {
      const items = await medispeak.decide(
        { ...brief, items: this.#items },
        AbortSignal.any([signal, step.signal]),
      );
      if (step.signal.aborted) return;
      const calls = items.filter(({ type }) => type === "function_call");
      // Words before an action were chosen before its result, like "Done".
      this.#step = null;
      this.#take(calls.length ? calls : items);
    } catch (error) {
      if (step.signal.aborted || signal.aborted) return;
      this.#step = null;
      if (!this.#isOver(error)) this.#finish("failed");
    }
  }

  /** Passes on what the next step is, or what to say. */
  #take(output: Item[]) {
    const { onEvent } = this.options;
    this.#isOwed = false;
    this.#items.push(...output);
    for (const { type, content = [] } of output) {
      if (type !== "message") continue;
      onEvent({ type: "response.output_item.added" });
      const delta = content.map(({ text }) => text).join("");
      onEvent({ type: "response.output_text.delta", delta });
    }
    this.#finish("completed", output);
  }

  #cancel() {
    if (!this.#step) return;
    this.#step.abort();
    this.#step = null;
    this.#finish("cancelled");
  }

  #finish(status: "completed" | "cancelled" | "failed", output: Item[] = []) {
    if (this.options.signal.aborted) return;
    this.options.onEvent({
      type: "response.done",
      response: { status, output },
    });
  }

  /** Ends the call where asking again would not help, like without credit. */
  #isOver(error: unknown) {
    const ending = endingOf(error);
    if (ending !== "failed") this.options.onLost(ending);
    return this.options.signal.aborted;
  }
}

export async function openPlan(options: CallOptions): Promise<Call> {
  const plan = new Plan(options);
  await listenForSpeech(options.microphone, {
    onStart: () => plan.onSpeechStart(),
    onPause: (recording) => plan.onPause(recording),
    onGoOn: () => plan.onGoOn(),
    onEnd: (recordings) => plan.onSpeechEnd(recordings),
    signal: options.signal,
  });
  return plan;
}

/**
 * Works from a recording instead of a microphone. Returns the words in it,
 * which whoever opens this has to pass on.
 */
export async function openRecording({
  recording,
  onReadable,
  ...options
}: Omit<CallOptions, "microphone"> & {
  recording: Blob;
  onReadable(durationMs: number, segments: number): void;
}) {
  const { pieces, durationMs } = await readRecording(recording, options.signal);
  onReadable(durationMs, pieces.length);
  const texts: string[] = [];
  const left = pieces.entries();
  const writeNext = async () => {
    for (const [i, piece] of left) texts[i] = await write(options, piece);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, writeNext));
  const words = texts.join(" ").trim();
  if (!words) throw new CallFailed("file_silent");
  return { call: new Plan(options) as Call, words };
}
