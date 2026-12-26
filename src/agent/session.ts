import { plainStep } from "@/agent/plain";
import { RECORDED, instructions } from "@/agent/prompt";
import { settingOf } from "@/agent/setting";
import { QUIET, pointAt, view } from "@/agent/view";
import type { Facts } from "@/history/recordings";
import type { Host } from "@/lib/host";
import type { Settings } from "@/lib/settings";
import { isPartOfPage } from "@/page/names";
import { Page } from "@/page/page";
import { type Approval, Gate, type Turn } from "@/safety/gate";
import type { Drawing } from "@/tools/draw";
import { openForm } from "@/tools/forms";
import { Tools, attempt, isLast } from "@/tools/tools";
import { openCall, openRecording } from "@/voice/call";
import {
  CallFailed,
  type Ending,
  type FunctionCall,
  MedispeakSession,
} from "@/voice/medispeak";
import type { Conversation, Reply } from "@/voice/responses";

const IDLE_MS = 120_000;
/** How long a spoken yes may wait for its transcript. */
const TRANSCRIPT_MS = 2_500;
/** A form that has just opened first puts back what was answered before. */
const FORM_MS = 300;
/** The first wait before asking again for a reply that failed. It doubles. */
const RETRY_MS = 1_000;
const MAX_RETRIES = 4;

const NOT_DONE =
  "Not done: the clinician started speaking. Listen to them first. Unless they take it back, it still has to be done, and before anything is saved.";
const BUSY = "Not done: the clinician's own Yes is still being carried out.";

/** What to do about history, and what to work from in place of a microphone. */
export interface Source {
  /** The clinician began to talk to Filly. */
  onListening?(
    microphone: MediaStream,
    facts: Facts,
    signal: AbortSignal,
  ): void;
  recording?: Blob;
  /** There is speech in that recording, which is this long. */
  onReadable?(durationMs: number, facts: Facts, signal: AbortSignal): void;
}

/**
 * One call with Filly: passes what the clinician says to the model, carries
 * out what the model asks for through the gate, and keeps both honest about
 * who is speaking. The clinician always wins: speaking, clicking or typing
 * stops whatever Filly is doing.
 */
export class Session {
  readonly #end = new AbortController();
  readonly #page = new Page();
  readonly #facts: Facts = { sessionId: "", segments: 0, isDone: false };
  readonly #gate: Gate;
  readonly #tools: Tools;
  readonly #settings: Settings;
  #conversation: Conversation | null = null;
  /** null when Filly works from a recording. */
  #microphone: MediaStream | null = null;

  /** Stops the action under way, if there is one. */
  #acting: AbortController | null = null;
  #hearing = false;
  #responding = false;
  #needsReply = false;
  #lastTurn: Turn | null = null;
  #idle = 0;
  #form = 0;
  #retry = 0;
  #failures = 0;
  #foreseen = 0;
  /** What is said in the recording, if that is what Filly works from. */
  #recorded?: string;

  constructor(
    private readonly host: Host,
    settings: Settings,
    private readonly source: Source = {},
  ) {
    // A yes in a recording was the answer to something else.
    const saving = source.recording ? "press_yes" : settings.saving;
    this.#settings = { ...settings, saving };
    const watcher = {
      onTarget: pointAt,
      onApproval: (approval: Approval | null) => {
        view.set({ approval });
        // CARE can also want to save a moment after the action was reported.
        if (approval && !this.#acting) this.#tell(approval.brief, true);
      },
    };
    this.#gate = new Gate(this.#page, host, watcher, {
      spokenYes: saving !== "press_yes",
      countdownMs: typeof saving === "number" ? saving * 1_000 : 0,
      ended: this.#end.signal,
    });
    const board = {
      pointAt,
      add: (drawing: Drawing) => {
        const isAnswer = drawing.shape === "answer";
        // One answer at a time. The last one is no longer what they asked.
        const others = view
          .get()
          .drawings.filter(({ shape }) => !isAnswer || shape !== "answer");
        view.set({ drawings: [...others, drawing] });
        if (isAnswer) view.set({ heard: "" });
      },
      clear: () => view.set({ drawings: [] }),
    };
    this.#tools = new Tools(
      this.#page,
      this.#gate,
      host,
      board,
      () => this.end(),
      !!source.recording,
    );
  }

  async start(facilityId: string) {
    const { signal } = this.#end;
    const { recording, onReadable = () => {}, onListening } = this.source;
    view.set({ ...QUIET, phase: "connecting", recorded: !!recording });
    addEventListener("pagehide", () => this.end(), { signal });
    for (const type of ["pointerdown", "keydown", "click"])
      addEventListener(type, this.#onTakeOver, { signal, capture: true });

    const medispeak = MedispeakSession.create(
      this.#settings,
      facilityId,
      signal,
    );
    let words = "";
    try {
      medispeak.then(
        ({ id }) => (this.#facts.sessionId = id),
        () => {},
      );
      const opening = {
        medispeak,
        brief: {
          instructions: instructions(
            this.#settings,
            settingOf(this.host, facilityId),
          ),
          tools: this.#tools.definitions(),
          languages: this.#settings.languages,
        },
        foresee: (words: string) => this.#foresee(words),
        onSpeechStart: (words: Turn["words"]) => this.#onSpeech(words),
        onSpeechEnd: () => this.#onSpeechEnd(),
        onAsk: () => this.#onAsk(),
        onReply: (reply: Reply) => void this.#onReply(reply),
        onLost: (ending: Ending) => this.end(ending),
        signal,
      };
      if (recording) {
        const opened = await openRecording({
          ...opening,
          recording,
          onReadable: (durationMs, segments) => {
            this.#facts.segments = segments;
            onReadable(durationMs, this.#facts, signal);
          },
        });
        this.#conversation = opened.conversation;
        words = opened.words;
      } else {
        const opened = await openCall(opening);
        this.#conversation = opened.conversation;
        this.#microphone = opened.microphone;
      }
    } catch (error) {
      return this.end(error instanceof CallFailed ? error.ending : "failed");
    }
    if (signal.aborted) return;
    if (this.#microphone) onListening?.(this.#microphone, this.#facts, signal);
    this.#tell(`The screen now:\n${this.#page.look()}`);
    view.set({ phase: "live" });
    if (words) await this.#passOn(words);
    else this.#introduceForm(0);
    signal.addEventListener(
      "abort",
      openForm.subscribe(() => this.#introduceForm()),
    );
    this.#stillHere();
  }

  /** Gives the model what is said in a recording, after what it needs for it. */
  async #passOn(words: string) {
    this.#recorded = words;
    view.set({ activity: "thinking" });
    const guide = await this.#tools.introduceForm();
    if (guide) this.#tell(guide);
    this.#tell(RECORDED);
    this.#conversation?.add("user", words);
    this.#needsReply = true;
    this.#replyIfNeeded();
  }

  /** The recording is dealt with. What Filly wrote about it can still be read. */
  #leave() {
    const { caption, drawings } = view.get();
    this.#facts.isDone = true;
    this.end();
    view.set({ caption, drawings });
  }

  end(ending: Ending | null = null) {
    if (this.#end.signal.aborted) return;
    // A call is over when they stop talking, a recording once it is used.
    const isOver = !ending || ending === "idle";
    if (!this.source.recording) this.#facts.isDone = isOver;
    this.#acting?.abort();
    this.#gate.dismiss();
    this.#end.abort();
    clearTimeout(this.#idle);
    clearTimeout(this.#form);
    clearTimeout(this.#retry);
    view.set({ ...QUIET, ending });
  }

  setMuted(muted: boolean) {
    for (const track of this.#microphone?.getTracks() ?? [])
      track.enabled = !muted;
    view.set({ muted });
  }

  /** The clinician pressed Yes on this card. */
  async approve(approval: Approval) {
    this.#conversation?.cancel();
    const outcome = await this.#act((signal) =>
      attempt(() => this.#gate.approve(approval, signal)),
    );
    this.#tell(`The clinician pressed Yes on the screen.\n${outcome}`, true);
  }

  /** The clinician reached for the mouse, so nothing goes ahead by itself. */
  pause() {
    this.#acting?.abort();
  }

  /** The clinician pressed No on the card. */
  decline() {
    if (this.#responding) this.#conversation?.cancel();
    this.#gate.dismiss();
    this.#tell("The clinician pressed No on the screen. Leave it.");
  }

  #onSpeechEnd() {
    this.#hearing = false;
    view.set({ activity: "thinking" });
    this.#stillHere();
  }

  /** The clinician started talking: stop, and catch the model up. */
  #onSpeech(words: Turn["words"]) {
    this.#hearing = true;
    this.#facts.segments++;
    this.#acting?.abort();
    this.#stillHere();

    this.#lastTurn = { startedAt: performance.now(), words };
    view.set({ activity: "hearing", heard: "", caption: "" });
    void words.then((heard) => heard !== null && view.set({ heard }));

    // They may have moved on by hand. Said now, it reaches the model before
    // the words they are still speaking, and saves it a look.
    const changes = this.#page.changes();
    if (changes) this.#tell(`Changed on the screen since:\n${changes}`);
  }

  /** A plain request needs no model, unless something else is still open. */
  #foresee(words: string): FunctionCall | null {
    if (this.#acting || this.#responding || this.#needsReply) return null;
    const step = plainStep(
      words,
      () => this.#page.controls(),
      this.#gate.approval,
      this.host.i18n,
    );
    if (!step) return null;
    const [name, args = {}] = step;
    return {
      type: "function_call",
      name,
      call_id: `plain_${++this.#foreseen}`,
      arguments: JSON.stringify(args),
    };
  }

  #onAsk() {
    this.#responding = true;
    this.#needsReply = false;
    clearTimeout(this.#retry);
  }

  async #onReply({ status, calls, text }: Reply) {
    this.#responding = false;
    this.#stillHere();
    if (text) view.set({ caption: text });
    if (calls.length) await this.#carryOut(calls);
    if (status === "failed") return this.#askAgain();
    this.#failures = 0;
    const over = !this.#needsReply && !this.#responding;
    if (over && this.source.recording) return this.#leave();
    if (over && view.get().activity === "thinking")
      view.set({ activity: "listening" });
    this.#replyIfNeeded();
  }

  /** The provider gave no reply, mostly because too much came at once. */
  #askAgain() {
    this.#needsReply = false;
    if (this.#failures === MAX_RETRIES) {
      if (this.source.recording) return this.end("failed");
      this.#failures = 0;
      const caption = this.host.i18n.t("fillylive__no_answer");
      return view.set({ activity: "listening", caption });
    }
    this.#retry = window.setTimeout(
      () => {
        this.#needsReply = true;
        this.#replyIfNeeded();
      },
      RETRY_MS * 2 ** this.#failures++,
    );
  }

  async #carryOut(calls: FunctionCall[]) {
    const answer = (call: FunctionCall, output: string) => {
      this.#conversation?.answer(call, output);
      if (!isLast(call.name, output)) this.#needsReply = true;
    };
    // One pair of hands: never two actions on the screen at once.
    if (this.#acting) return calls.forEach((call) => answer(call, BUSY));

    await this.#act(async (signal) => {
      for (const call of calls) {
        const stopped = signal.aborted || this.#hearing;
        const context = {
          signal,
          turn: this.#heardTurn(),
          recorded: this.#recorded,
        };
        answer(
          call,
          stopped
            ? NOT_DONE
            : await this.#tools.run(call.name, call.arguments, context),
        );
      }
    });
  }

  /** Runs one thing on the screen, stoppable by the clinician at any step. */
  async #act<T>(step: (signal: AbortSignal) => Promise<T>) {
    const acting = new AbortController();
    this.#acting?.abort();
    this.#acting = acting;
    view.set({ activity: "acting" });
    try {
      return await step(acting.signal);
    } finally {
      if (this.#acting === acting) this.#acting = null;
      if (view.get().activity === "acting") view.set({ activity: "thinking" });
    }
  }

  /** The latest turn, with a limit on how long its transcript may take. */
  #heardTurn(): Turn | null {
    if (!this.#lastTurn) return null;
    const { startedAt, words } = this.#lastTurn;
    const late = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), TRANSCRIPT_MS),
    );
    return { startedAt, words: Promise.race([words, late]) };
  }

  /** Asks for a reply, unless one is coming anyway or it isn't our turn. */
  #replyIfNeeded() {
    if (!this.#needsReply || this.#responding) return;
    if (this.#hearing || this.#acting) return;
    this.#needsReply = false;
    this.#conversation?.ask();
  }

  #tell(text: string, answer = false) {
    this.#conversation?.add("system", text);
    if (!answer) return;
    this.#needsReply = true;
    this.#replyIfNeeded();
  }

  /** Tells the model how to fill a form that the clinician has opened. */
  #introduceForm(ms = FORM_MS) {
    clearTimeout(this.#form);
    this.#form = window.setTimeout(async () => {
      // One that Filly opens itself is part of what it is told about that.
      if (this.#acting) return this.#introduceForm();
      const guide = await this.#tools.introduceForm();
      if (guide) this.#tell(guide);
    }, ms);
  }

  #onTakeOver = (event: Event) => {
    // Filly's own clicks and keys are not the clinician's.
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    if (!isPartOfPage(event.target)) return;
    this.#acting?.abort();
    this.#gate.handOver();
    // A finger that only scrolls to check something leaves the question open.
    if (event.type !== "pointerdown") this.#gate.dismiss();
    view.set({ target: null });
  };

  #stillHere() {
    clearTimeout(this.#idle);
    this.#idle = window.setTimeout(() => this.end("idle"), IDLE_MS);
  }
}
