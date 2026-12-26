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
import { ANSWER, STAY_SILENT, Tools, attempt } from "@/tools/tools";
import {
  type Opened,
  type ServerEvent,
  openCall,
  openRecorded,
} from "@/voice/call";
import {
  CallFailed,
  type Ending,
  type FunctionCall,
  MedispeakSession,
} from "@/voice/medispeak";
import { type ResponseUsage, Usage } from "@/voice/usage";

const REPORT_EVERY_MS = 60_000;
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

interface ResponseDone {
  status: string;
  output?: FunctionCall[];
  usage?: ResponseUsage;
}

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

const messageFrom = (role: "system" | "user", text: string) => ({
  type: "conversation.item.create",
  item: { type: "message", role, content: [{ type: "input_text", text }] },
});

interface PendingTurn extends Turn {
  resolve(words: string | null): void;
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
  readonly #usage = new Usage();
  readonly #facts: Facts = {
    sessionId: "",
    mode: "plan",
    segments: 0,
    isDone: false,
  };
  readonly #gate: Gate;
  readonly #tools: Tools;
  readonly #settings: Settings;
  #opened: Opened | null = null;
  #medispeak: MedispeakSession | null = null;

  /** Stops the action under way, if there is one. */
  #acting: AbortController | null = null;
  #hearing = false;
  #responding = false;
  #needsReply = false;
  #turns = new Map<string, PendingTurn>();
  #lastTurn: PendingTurn | null = null;
  #idle = 0;
  #form = 0;
  #reports = 0;
  #retry = 0;
  #failures = 0;
  #foreseen = 0;
  /** What is spoken now is already on the screen, as an answer. */
  #answered = false;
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
        if (!isAnswer) return;
        this.#answered = true;
        view.set({ heard: "" });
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

    const setting = settingOf(this.host, facilityId);
    const medispeak = MedispeakSession.create(
      this.#settings,
      facilityId,
      signal,
    );
    let words = "";
    try {
      medispeak.then(
        (session) => {
          this.#medispeak = session;
          this.#facts.sessionId = session.id;
        },
        () => {},
      );
      const opening = {
        settings: this.#settings,
        medispeak,
        brief: (settings: Settings) => ({
          instructions: instructions(settings, setting),
          tools: this.#tools.definitions(),
          languages: settings.languages,
        }),
        foresee: (words: string) => this.#foresee(words),
        onEvent: (event: ServerEvent) => this.#onEvent(event),
        onLost: (ending: Ending) => this.end(ending),
        signal,
      };
      if (recording) {
        const opened = await openRecorded({
          ...opening,
          recording,
          onReadable: (durationMs, segments) => {
            this.#facts.segments = segments;
            onReadable(durationMs, this.#facts, signal);
          },
        });
        this.#opened = opened;
        words = opened.words;
      } else this.#opened = await openCall(opening);
    } catch (error) {
      return this.end(error instanceof CallFailed ? error.ending : "failed");
    }
    if (signal.aborted) return;
    const { microphone, settings } = this.#opened;
    this.#facts.mode = settings.mode;
    if (microphone) onListening?.(microphone, this.#facts, signal);
    this.#tell(`The screen now:\n${this.#page.look()}`);
    view.set({ phase: "live", speaks: this.#speaks });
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
    this.#send(messageFrom("user", words));
    this.#needsReply = true;
    this.#replyIfNeeded();
  }

  /** The recording is dealt with. What Filly wrote about it can still be read. */
  #leave() {
    const { caption, drawings } = view.get();
    this.#facts.isDone = true;
    this.end();
    view.set({ caption, drawings, speaks: false });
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
    clearInterval(this.#reports);
    this.#lastTurn?.resolve(null);
    // Medispeak hangs up by itself if this never arrives.
    this.#medispeak?.report(this.#usage, true).catch(() => {});
    view.set({ ...QUIET, ending });
  }

  setMuted(muted: boolean) {
    const tracks = this.#opened?.microphone?.getTracks() ?? [];
    for (const track of tracks) track.enabled = !muted;
    view.set({ muted });
  }

  /** The clinician pressed Yes on this card. */
  async approve(approval: Approval) {
    this.#hush();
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
    this.#hush();
    this.#gate.dismiss();
    this.#tell("The clinician pressed No on the screen. Leave it.");
  }

  /** Where live voice is not set up, a call can end up without a voice. */
  get #speaks() {
    return this.#opened?.settings.speaks ?? this.#settings.speaks;
  }

  #send(event: object) {
    this.#opened?.call.send(event);
  }

  #onEvent(event: ServerEvent) {
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        return this.#onSpeech(event.item_id as string);
      case "input_audio_buffer.speech_stopped":
        this.#hearing = false;
        view.set({ activity: "thinking" });
        return this.#stillHere();
      case "conversation.item.input_audio_transcription.completed": {
        const { transcript, usage } = event as unknown as {
          transcript: string;
          usage?: { seconds?: number };
        };
        this.#usage.addTranscription(usage?.seconds);
        this.#settleTurn(event.item_id as string, transcript);
        return view.set({ heard: transcript.trim() });
      }
      case "conversation.item.input_audio_transcription.failed":
        return this.#settleTurn(event.item_id as string, null);
      case "response.created":
        this.#responding = true;
        this.#needsReply = false;
        clearTimeout(this.#retry);
        return;
      case "response.output_audio_transcript.delta":
        if (this.#answered) return;
      // falls through
      case "response.output_text.delta":
        return view.set({ caption: view.get().caption + event.delta });
      case "response.output_item.added":
        return view.set({ caption: "" });
      case "output_audio_buffer.started":
        return view.set({ activity: "speaking" });
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        if (view.get().activity === "speaking")
          view.set({ activity: "listening" });
        return;
      case "response.done":
        return void this.#onResponse(event.response as ResponseDone);
      case "error": {
        const { code } = event.error as { code?: string };
        // Our request crossed one the provider made itself; ask again after it.
        if (code === "conversation_already_has_active_response")
          this.#needsReply = true;
      }
    }
  }

  /** The clinician started talking: stop, and catch the model up. */
  #onSpeech(id: string) {
    this.#hearing = true;
    this.#facts.segments++;
    this.#answered = false;
    this.#acting?.abort();
    this.#stillHere();

    let resolve: PendingTurn["resolve"] = () => {};
    const words = new Promise<string | null>((done) => (resolve = done));
    const turn = { startedAt: performance.now(), words, resolve };
    this.#turns.set(id, turn);
    this.#lastTurn = turn;
    view.set({ activity: "hearing", heard: "", caption: "" });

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

  #settleTurn(id: string, words: string | null) {
    this.#turns.get(id)?.resolve(words);
    this.#turns.delete(id);
  }

  async #onResponse({ status, output = [], usage }: ResponseDone) {
    this.#responding = false;
    this.#stillHere();
    if (usage) this.#meter(usage);

    const calls = output.filter(({ type }) => type === "function_call");
    if (calls.length) await this.#carryOut(calls, status !== "completed");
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

  async #carryOut(calls: FunctionCall[], cancelled: boolean) {
    const isLast = (name: string) =>
      // Silence chosen alongside an action was chosen before its result.
      name === STAY_SILENT || (name === ANSWER && !this.#speaks);
    const answer = ({ name, call_id }: FunctionCall, output: string) => {
      this.#send({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id, output },
      });
      if (!isLast(name)) this.#needsReply = true;
    };
    // One pair of hands: never two actions on the screen at once.
    if (this.#acting) return calls.forEach((call) => answer(call, BUSY));

    await this.#act(async (signal) => {
      for (const call of calls) {
        const stopped = cancelled || signal.aborted || this.#hearing;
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
    this.#send({ type: "response.create" });
  }

  #tell(text: string, answer = false) {
    this.#send(messageFrom("system", text));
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

  /** Stops Filly's voice mid-sentence. */
  #hush() {
    if (this.#responding) this.#send({ type: "response.cancel" });
    this.#send({ type: "output_audio_buffer.clear" });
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

  #meter(usage: ResponseUsage) {
    this.#usage.addResponse(usage);
    if (this.#reports) return;
    const report = async () => {
      const ending = await this.#medispeak
        ?.report(this.#usage)
        .catch(() => null);
      if (ending) this.end(ending);
    };
    this.#reports = window.setInterval(report, REPORT_EVERY_MS);
    void report();
  }

  #stillHere() {
    clearTimeout(this.#idle);
    this.#idle = window.setTimeout(() => this.end("idle"), IDLE_MS);
  }
}
