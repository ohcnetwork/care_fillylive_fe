import {
  CallFailed,
  type Ending,
  type FunctionCall,
  type Item,
  type MedispeakSession,
} from "@/voice/medispeak";

/** Letters of conversation above which its start is left out, and what stays. */
const MAX_LENGTH = 120_000;
const KEPT_LENGTH = 60_000;
/** Medispeak takes at most 500 items. */
const MAX_ITEMS = 400;

const LEFT_OUT =
  "The start of this conversation is left out. What you saw then is gone: look or read again when you need it.";
const NOT_WRITTEN =
  "The clinician said something that could not be written out. Ask them to say it again.";

/** What the models are told and given before the conversation starts. */
export interface Brief {
  instructions: string;
  tools: unknown[];
  languages: string[];
}

/** What the model wants next: to do these things, or else to say this. */
export interface Reply {
  status: "completed" | "cancelled" | "failed";
  calls: FunctionCall[];
  text: string;
}

export interface Options {
  medispeak: MedispeakSession;
  brief: Brief;
  /** What these words plainly ask for, so no model has to be asked. */
  foresee(words: string): FunctionCall | null;
  /**
   * The clinician started talking. What they said comes later, or null when it
   * could not be written out.
   */
  onSpeechStart(words: Promise<string | null>): void;
  onSpeechEnd(): void;
  /** The model is asked what is next. `onReply` always follows. */
  onAsk(): void;
  onReply(reply: Reply): void;
  /** The call can't go on. */
  onLost(ending: Ending): void;
  signal: AbortSignal;
}

/** What was said until a pause, written out in case that was all. */
interface Early {
  words: Promise<string>;
  stop: AbortController;
}

const endingOf = (error: unknown) =>
  error instanceof CallFailed ? error.ending : "failed";

/** Writes out one piece of speech. It can't be asked for again as a step can. */
export async function write(
  { medispeak, brief, signal }: Pick<Options, "medispeak" | "brief" | "signal">,
  piece: Blob,
) {
  const attempt = () => medispeak.transcribe(piece, brief.languages, signal);
  return attempt().catch((error) => {
    if (signal.aborted || endingOf(error) !== "failed") throw error;
    return attempt();
  });
}

const messageFrom = (role: "user" | "system", text: string): Item => ({
  type: "message",
  role,
  content: [{ type: "input_text", text }],
});

const isFromClinician = (item: Item) =>
  item.type === "message" && item.role === "user";

const isCall = (item: Item): item is FunctionCall =>
  item.type === "function_call";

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
 * A conversation over the Responses API: each thing the clinician says is
 * written out by one model, then another is asked for one step after another.
 * It keeps the conversation itself, because neither of them does.
 */
export class Conversation {
  #items: Item[] = [];
  /** The step being waited for. */
  #step: AbortController | null = null;
  /** Something was said or done that no step has answered yet. */
  #isOwed = false;
  #isHearing = false;
  /** Passes on what is being said, once that is known. */
  #settle: (words: string | null) => void = () => {};
  /** Things said that are still being written out. */
  #unwritten = 0;
  /** The last of them, so they go into the conversation in order. */
  #written = Promise.resolve();
  #early: Early | null = null;
  /** What was asked for so plainly that no step is needed to know it. */
  #foreseen: FunctionCall | null = null;

  constructor(private readonly options: Options) {}

  add(role: "user" | "system", text: string) {
    this.#items.push(messageFrom(role, text));
  }

  answer({ call_id }: FunctionCall, output: string) {
    this.#items.push({ type: "function_call_output", call_id, output });
  }

  /** Asks what is next, now that something was added. */
  ask() {
    this.#isOwed = true;
    // What they just said belongs in it.
    if (!this.#unwritten) void this.#ask();
  }

  /** Gives up on what was asked. */
  cancel() {
    this.#isOwed = false;
    this.#foreseen = null;
    this.#stop();
  }

  /** The clinician starts to say something. */
  hears() {
    this.#isHearing = true;
    this.options.onSpeechStart(
      new Promise((resolve) => (this.#settle = resolve)),
    );
    this.#stop();
  }

  /** They paused. Written out now, it is there when that was all. */
  writeEarly(recording: Blob) {
    const { medispeak, brief, signal } = this.options;
    const stop = new AbortController();
    const until = AbortSignal.any([signal, stop.signal]);
    const words = medispeak.transcribe(recording, brief.languages, until);
    // Whoever wants the words finds out as well.
    words.catch(() => {});
    this.#early = { words, stop };
  }

  /** It was not all. */
  dropEarly() {
    this.#early?.stop.abort();
    this.#early = null;
  }

  /** They are done, and this is what they said, in one or more pieces. */
  heard(recordings: Blob[]) {
    const settle = this.#settle;
    this.#isHearing = false;
    this.#unwritten++;
    this.options.onSpeechEnd();
    const words = this.#write(recordings, this.#early);
    this.#early = null;
    this.#written = this.#written.then(async () => {
      const said = await words;
      if (this.options.signal.aborted) return settle(null);
      settle(said);
      this.#take(said);
      this.#unwritten--;
      if (!this.#isHearing && !this.#unwritten) void this.#ask();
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

  #take(words: string | null) {
    if (words === "") return;
    // Together with something said before, it may mean something else.
    this.#foreseen =
      words === null || this.#isOwed ? null : this.options.foresee(words);
    if (words === null) this.add("system", NOT_WRITTEN);
    else this.add("user", words);
    this.#isOwed = true;
  }

  async #ask() {
    const { medispeak, brief, onAsk, signal } = this.options;
    if (signal.aborted) return;
    // It was only noise. Whoever listens may still want what it interrupted.
    if (!this.#isOwed) return this.#reply("completed");
    this.#stop();
    onAsk();

    const foreseen = this.#foreseen;
    this.#foreseen = null;
    if (foreseen) return this.#follow([foreseen]);

    const step = new AbortController();
    this.#step = step;
    this.#items = shorten(this.#items);
    try {
      const output = await medispeak.decide(
        { ...brief, items: this.#items },
        AbortSignal.any([signal, step.signal]),
      );
      if (step.signal.aborted) return;
      this.#step = null;
      this.#follow(output);
    } catch (error) {
      if (step.signal.aborted || signal.aborted) return;
      this.#step = null;
      if (!this.#isOver(error)) this.#reply("failed");
    }
  }

  /** Passes on what the model wants next. */
  #follow(output: Item[]) {
    const calls = output.filter(isCall);
    this.#isOwed = false;
    // Words before an action were chosen before its result, like "Done".
    this.#items.push(...(calls.length ? calls : output));
    const message = output.findLast((item) => item.type === "message");
    const text = message?.content.map(({ text }) => text).join("") ?? "";
    this.#reply("completed", calls, calls.length ? "" : text);
  }

  #stop() {
    if (!this.#step) return;
    this.#step.abort();
    this.#step = null;
    this.#reply("cancelled");
  }

  #reply(status: Reply["status"], calls: FunctionCall[] = [], text = "") {
    if (this.options.signal.aborted) return;
    this.options.onReply({ status, calls, text });
  }

  /** Ends the call where asking again would not help, like without credit. */
  #isOver(error: unknown) {
    const ending = endingOf(error);
    if (ending !== "failed") this.options.onLost(ending);
    return this.options.signal.aborted;
  }
}
