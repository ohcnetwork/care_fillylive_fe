import { plainStep } from "@/agent/plain";
import { RECORDED, instructions } from "@/agent/prompt";
import { settingOf } from "@/agent/setting";
import { QUIET, pointAt, view } from "@/agent/view";
import { TAKEN_OVER, TOLD_TO_STOP } from "@/lib/abort";
import type { Host } from "@/lib/host";
import type { Settings } from "@/lib/settings";
import { isUsable } from "@/page/controls";
import { isPartOfPage } from "@/page/names";
import { Page } from "@/page/page";
import { isStop } from "@/safety/consent";
import { type Approval, Gate, type Turn } from "@/safety/gate";
import type { Drawing } from "@/tools/draw";
import { openForm } from "@/tools/forms";
import { type Outcome, Tools, attempt, isLast, notDone } from "@/tools/tools";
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

const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "CapsLock"];

const NOT_DONE =
  "Not done: the clinician started speaking. Listen to them first. Unless they take it back, it still has to be done, and before anything is saved.";
const NOISE =
  "That was only noise: the clinician said nothing. Go on with what it stopped, without a word about it.";
const BUSY = "Not done: the clinician's own Yes is still being carried out.";

/** What Filly works from, and who wants to know what was said. */
export interface Source {
  /** Used in place of a microphone. */
  recording?: Blob;
  /** This was said, in the Medispeak session with this number. */
  onSpoken?(pieces: Blob[], sessionId: string): void;
  /** Whether Filly got to the end of it. More can still follow. */
  onEnd?(isDone: boolean): void;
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
  readonly #gate: Gate;
  readonly #tools: Tools;
  readonly #settings: Settings;
  #conversation: Conversation | null = null;
  /** null when Filly works from a recording. */
  #microphone: MediaStream | null = null;

  /** Stops the action under way, if there is one. */
  #acting: AbortController | null = null;
  /** It may go on while the clinician speaks. */
  #goesOn = false;
  /** Resolves when the action under way is over. */
  #done = Promise.resolve();
  #hearing = false;
  /**
   * What was said since the action under way began, except noises. undefined
   * while it is not known yet what it was.
   */
  readonly #said = new Map<Turn["words"], string | null | undefined>();
  #responding = false;
  #needsReply = false;
  /** What sounded like speech stopped an action. */
  #isStopped = false;
  #lastTurn: Turn | null = null;
  #idle = 0;
  #form = 0;
  #retry = 0;
  #failures = 0;
  /** Counts the calls that the model did not ask for. */
  #ownCalls = 0;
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
      () => this.end(null, true),
      !!source.recording,
    );
  }

  async start(facilityId: string) {
    const { signal } = this.#end;
    const { recording, onSpoken = () => {} } = this.source;
    view.set({ ...QUIET, phase: "connecting", recorded: !!recording });
    addEventListener("pagehide", () => this.end(null, false), { signal });
    for (const type of ["pointerdown", "keydown", "click"])
      addEventListener(type, this.#onTakeOver, { signal, capture: true });

    const medispeak = MedispeakSession.create(
      this.#settings,
      facilityId,
      signal,
    );
    let words = "";
    try {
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
        whenDone: () => this.#done,
        goesOn: (tool: string) => this.#tools.goesOn(tool),
        foresee: (words: string) => this.#foresee(words),
        onSpeechStart: (words: Turn["words"]) => this.#onSpeech(words),
        onSpeechEnd: () => this.#onSpeechEnd(),
        onNoise: () => this.#onNoise(),
        onAsk: () => this.#onAsk(),
        onReply: (reply: Reply) => void this.#onReply(reply),
        onLost: (ending: Ending) => this.end(ending),
        onSpoken,
        signal,
      };
      if (recording) {
        const opened = await openRecording({ ...opening, recording });
        this.#conversation = opened.conversation;
        words = opened.words;
      } else {
        const opened = await openCall(opening);
        this.#conversation = opened.conversation;
        this.#microphone = opened.microphone;
      }
    } catch (error) {
      if (error instanceof CallFailed) return this.end(error.ending);
      if (signal.aborted) return;
      // Nothing about the patient is in it, and the message can't say why.
      reportError(error);
      return this.end(recording ? "failed" : "not_listening");
    }
    if (signal.aborted) return;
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
    this.end(null, true);
    view.set({ caption, drawings });
  }

  end(
    ending: Ending | null = null,
    // A call is over once Filly has dealt with the last thing they said, and a
    // recording once it is used.
    isDone = !this.source.recording &&
      (!ending || ending === "idle") &&
      view.get().activity === "listening",
  ) {
    if (this.#end.signal.aborted) return;
    this.source.onEnd?.(isDone);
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
    const call = this.#callOf("confirm");
    const summary = this.#tools.summarise(call.name, call.arguments);
    // First of all, or the reply it cuts short would look like the last one.
    this.#needsReply = true;
    const outcome = await this.#act((signal) => {
      this.#conversation?.cancel();
      return attempt(() => this.#gate.approve(approval, signal));
    });
    this.#conversation?.note(
      call,
      `The clinician pressed Yes on the screen.\n${outcome.output}`,
      `The clinician pressed Yes. ${summary(outcome)}`,
    );
    this.#needsReply = true;
    this.#replyIfNeeded();
  }

  /** The clinician reached for the mouse, so nothing goes ahead by itself. */
  pause() {
    this.#acting?.abort();
  }

  /** The clinician pressed No on the card. */
  decline() {
    if (this.#responding) this.#conversation?.cancel();
    this.#gate.dismiss();
    this.#conversation?.note(
      this.#callOf("decline"),
      "The clinician pressed No on the screen. Leave it.",
      "The clinician pressed No.",
    );
  }

  #onSpeechEnd() {
    this.#hearing = false;
    view.set({ activity: this.#acting ? "acting" : "thinking" });
    this.#stillHere();
  }

  /** A cough or a door is no reason to leave something half done. */
  #onNoise() {
    if (this.#isStopped) this.#tell(NOISE);
    this.#isStopped = false;
  }

  /** The clinician started talking: stop, and catch the model up. */
  #onSpeech(words: Turn["words"]) {
    this.#hearing = true;
    const goesOn = this.#goesOn ? this.#acting : null;
    if (!goesOn) {
      // A second noise can come before it is known that the first was one.
      this.#isStopped ||= !!this.#acting;
      this.#acting?.abort();
    }
    this.#stillHere();

    this.#lastTurn = { startedAt: performance.now(), words };
    this.#said.set(words, undefined);
    view.set({ activity: "hearing", heard: "", caption: "" });
    void words.then((heard) => {
      if (heard !== null) view.set({ heard });
      if (heard === "") this.#said.delete(words);
      else {
        this.#isStopped = false;
        if (this.#said.has(words)) this.#said.set(words, heard);
        // What could not be written out may have been a stop.
        if (heard === null || isStop(heard)) this.#stopFilling();
      }
    });
    // What changes now is part of what Filly is doing, and told with that.
    if (goesOn) return;

    // They may have moved on by hand. Said now, it reaches the model before
    // the words they are still speaking, and saves it a look.
    const changes = this.#page.changes();
    if (changes) this.#tell(`Changed on the screen since:\n${changes}`);
  }

  /** Also what was about to be filled in while they were speaking. */
  #stopFilling() {
    if (this.#goesOn) this.#acting?.abort(TOLD_TO_STOP);
    if (this.#responding) this.#conversation?.cancel();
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
    return this.#callOf(...step);
  }

  #callOf(name: string, args: object = {}): FunctionCall {
    return {
      type: "function_call",
      name,
      call_id: `own_${++this.#ownCalls}`,
      arguments: JSON.stringify(args),
    };
  }

  #onAsk() {
    this.#responding = true;
    this.#needsReply = false;
    clearTimeout(this.#retry);
    // The step given up just before has set it to listening.
    view.set({ activity: "thinking" });
  }

  async #onReply({ status, calls, text }: Reply) {
    this.#responding = false;
    this.#stillHere();
    if (text) view.set({ caption: text, isProblem: false });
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
      return view.set({ activity: "listening", caption, isProblem: true });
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
    const carryOut = async (
      call: FunctionCall,
      run: () => Outcome | Promise<Outcome>,
    ) => {
      const { name, arguments: args } = call;
      const summary = this.#tools.summarise(name, args);
      const outcome = await run();
      this.#conversation?.answer(call, outcome.output, summary(outcome));
      if (!isLast(name, outcome.output)) this.#needsReply = true;
    };
    // One pair of hands: never two actions on the screen at once.
    if (this.#acting) {
      for (const call of calls) await carryOut(call, () => notDone(BUSY));
      return;
    }

    await this.#act(async (signal) => {
      for (const call of calls) {
        this.#goesOn = this.#tools.goesOn(call.name);
        // It was decided on before they said this, and they may have changed it.
        const isOld = this.#hearing || this.#said.size > 0;
        const stopped = signal.aborted || (isOld && !this.#goesOn);
        // If all of it turns out to be noise, this still has to be done.
        if (stopped && !signal.aborted)
          this.#isStopped = [...this.#said.values()].every(
            (words) => words === undefined,
          );
        const context = {
          signal,
          turn: this.#heardTurn(),
          recorded: this.#recorded,
        };
        await carryOut(call, () =>
          stopped
            ? notDone(NOT_DONE)
            : this.#tools.run(call.name, call.arguments, context),
        );
      }
    });
  }

  /** Runs one thing on the screen, stoppable by the clinician at any step. */
  async #act<T>(step: (signal: AbortSignal) => Promise<T>) {
    const acting = new AbortController();
    let finish = () => {};
    this.#acting?.abort();
    this.#acting = acting;
    this.#done = new Promise((resolve) => (finish = resolve));
    this.#said.clear();
    view.set({ activity: "acting" });
    try {
      return await step(acting.signal);
    } finally {
      if (this.#acting === acting) this.#acting = null;
      this.#goesOn = false;
      finish();
      if (view.get().activity === "acting")
        view.set({ activity: this.#hearing ? "hearing" : "thinking" });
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
    // Held down for something else, like taking a picture of the screen.
    if (event instanceof KeyboardEvent && MODIFIERS.includes(event.key)) return;
    this.#acting?.abort(TAKEN_OVER);
    this.#gate.handOver();
    // A finger that only scrolls to check something leaves the question open,
    // and so does a click on nothing.
    const { type, target } = event;
    if (type === "keydown" || (type === "click" && isUsable(target)))
      this.#gate.dismiss();
    view.set({ target: null });
  };

  #stillHere() {
    clearTimeout(this.#idle);
    this.#idle = window.setTimeout(() => this.end("idle"), IDLE_MS);
  }
}
