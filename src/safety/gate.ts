import { TAKEN_OVER, throwIfInterrupted, wait } from "@/lib/abort";
import type { Host } from "@/lib/host";
import { Problem } from "@/lib/problem";
import { mentions, quotes, simplify } from "@/lib/text";
import {
  checkNew,
  fill,
  focusOn,
  isListed,
  pressDown,
  showFocus,
} from "@/page/act";
import { isDisabled, isField, isSecret, valueOf } from "@/page/controls";
import type { Listed } from "@/page/entries";
import type { Control, Page } from "@/page/page";
import { bringIntoView } from "@/page/places";
import { settle } from "@/page/settle";
import { asksFor, isClearYes } from "@/safety/consent";
import { everydayVerbs, riskOf } from "@/safety/risk";
import { type SaveResult, Writes } from "@/safety/writes";

/** One question to the clinician. A yes counts for exactly this. */
export interface Approval {
  control: Control;
  /** What it is called on the card. */
  action: string;
  /** Where it was asked. Anywhere else, a yes no longer means the same. */
  place: string;
  askedAt: number;
  /** Pressed already, and CARE's request to save is waiting for the answer. */
  held: boolean;
  /** Goes ahead by itself after this long, unless they stop it. */
  countdownMs: number;
  /** What the model is told to do about it. */
  brief: string;
}

/** One thing the clinician said. `words` is null when it could not be heard. */
export interface Turn {
  startedAt: number;
  words: Promise<string | null>;
}

export interface Watcher {
  /** Moves Filly's pointer there. Returns how long that takes. */
  onTarget(element: Element, why: "act" | "press" | "show"): number;
  onApproval(approval: Approval | null): void;
}

export interface Rules {
  /** Whether saying yes is enough, or Yes has to be pressed. */
  spokenYes: boolean;
  /** How long a step they asked for can still be stopped. 0: always ask. */
  countdownMs: number;
  /** Aborts when the call ends. */
  ended: AbortSignal;
}

type Saved = () => SaveResult | null;
export type Undo = (signal: AbortSignal) => Promise<string>;
/** Takes the undo of a change, and the fields that it changes back. */
export type Keep = (undo: Undo, fields: Element[]) => void;

export const APPROVAL_MS = 30_000;
const MAX_UNDO = 20;
/** Speech reported this soon after a question began before it. */
const REACTION_MS = 700;

const SAVED: Record<SaveResult, string> = {
  accepted: "CARE accepted the change.",
  rejected: "CARE REJECTED the change. Read the message on the screen.",
  unknown:
    "CARE has not answered yet, so it is NOT known whether this worked. Do not press again; look first.",
};

export const SAVES = Object.values(SAVED);

const FILLED = "Filled, and read back.";
export const isFilled = (result: string) => result.startsWith(FILLED);

/** `kept` is what was left as it is. */
export const undone = (kept: string[]) =>
  kept.length ? "Not all of it was undone." : "Undone.";

/** Told when something else is undone. Taking it out can delete a record. */
export const stillInList = (name: string) =>
  `${JSON.stringify(name)} is still in its list. Take it out with the button in its row, or its menu.`;

const said = (control: Control) => JSON.stringify(control.name || "a button");

/** With what it is in, which may be all that tells it from the next one. */
const saidFully = (control: Control) =>
  control.row
    ? `${said(control)} in ${JSON.stringify(control.row)}`
    : said(control);

/** Whether the model means this one. It can slip by one in the reference. */
const isMeant = ({ name, row }: Control, given: string) =>
  !name || quotes(`${name} ${row}`, given) || quotes(given, name);

const keyOf = ({ role, name, row }: Control) => `${role} ${name} ${row}`;

/** What a field showed before something was filled in. */
interface Before {
  control: Control;
  was: string;
}

/** Something was filled in, and what the field should show now. */
interface Filled extends Before {
  wanted: string;
  /** Went in without a problem, as far as filling it goes. */
  done: boolean;
  /** Where it went, when the field itself does not show it. */
  by?: HTMLElement | null;
  /** What was chosen for it in a list. */
  chosen?: string;
  isEntry?: boolean;
}

export interface Field {
  ref: string;
  value: string;
  /** It adds an entry to a list, which is called this. */
  isEntry?: boolean;
  /** What is in that list. */
  entries?: Listed[];
}

/**
 * The only way to act on CARE's screen. The model proposes; this decides, by
 * fixed rules the model cannot talk its way around: what may be done at once,
 * what needs the clinician's yes, and what only the clinician may do. If
 * something done at once turns out to save, the request waits for a yes too.
 */
export class Gate {
  readonly #writes: Writes;
  /** What Filly did last, to name it if CARE then wants to save. */
  #last: Pick<Approval, "control" | "action"> | null = null;
  #approval: Approval | null = null;
  #expiry = 0;
  /** Ends when the open question is answered or withdrawn. */
  #open = new AbortController();
  /** The turn that last started a countdown. One request saves once. */
  #countedFor = 0;
  #undo: Undo[] = [];
  /** The last action that changed nothing, and how often it was tried. */
  #futile = { key: "", times: 0 };
  /** Which of the fields filled last do not show what they should, by place. */
  readonly unfilled = new Set<number>();
  /** What was last chosen in a list. */
  chosen = "";

  constructor(
    private readonly page: Page,
    private readonly host: Host,
    private readonly watcher: Watcher,
    private readonly rules: Rules,
  ) {
    this.#writes = new Writes(
      rules.ended,
      () => this.#onHeld(),
      () => host.i18n.t("fillylive__not_saved"),
    );
  }

  get approval() {
    return this.#approval;
  }

  /** `name` is what the model takes the control for. */
  async press(
    ref: string,
    name: string,
    turn: Turn | null,
    signal: AbortSignal,
  ) {
    const found = this.#find(ref);
    if (!isMeant(found, name))
      throw new Problem(
        `Nothing was pressed: ${ref} is ${saidFully(found)}, not ${JSON.stringify(name)}. What there is with that name:\n${this.page.look(name)}`,
      );
    if (isDisabled(found.element))
      throw new Problem(
        `Nothing was pressed: CARE has ${said(found)} switched off for now. Something else has to be filled in or chosen first.`,
      );
    if (found.role === "option") checkNew(found.element);
    this.dismiss();
    const control = await this.#reach(ref, signal);
    switch (riskOf(control, this.host.i18n)) {
      case "yours":
        control.element.scrollIntoView({ block: "center" });
        this.watcher.onTarget(control.element, "show");
        return `Not pressed. ${said(control)} is hard to take back, so only the clinician may press it. It is now highlighted for them.`;
      case "ask":
        this.#ask(control, control.name);
        return this.#countDown(control, turn, signal);
      case "free":
        return this.#press(control, signal);
    }
  }

  /** With `keep`, undoing it is up to whoever asked for it. */
  async fill(
    fields: Field[],
    signal: AbortSignal,
    keep: Keep = (undo) => this.remember(undo),
  ) {
    this.dismiss();
    this.chosen = "";
    this.unfilled.clear();
    fields.forEach((_, i) => this.unfilled.add(i));
    const before = this.#fieldsNow();
    const filled: Filled[] = [];
    const problems: string[] = [];
    try {
      for (const { ref, value, isEntry, entries } of fields) {
        const control = await this.#reach(ref, signal);
        const { element, name } = control;
        if (isSecret(element))
          throw new Problem("Passwords and codes are typed by the clinician.");
        this.#begin(control, `${name}: ${value}`);
        const one: Filled = {
          control,
          was: valueOf(element) ?? "",
          wanted: value,
          done: false,
          isEntry,
        };
        filled.push(one);
        const shown = await this.#fill(element as HTMLElement, value, signal, {
          isEntry,
          entries,
        });
        Object.assign(one, shown, { done: true });
        this.chosen = one.chosen ?? "";
        // A field that saves by itself does so right away.
        await wait(0, signal);
        if (this.#approval) break;
      }
    } catch (error) {
      // The fields filled so far still have to be checked and reported.
      if (!filled.length || !(error instanceof Problem)) throw error;
      problems.push(error.message);
    } finally {
      await settle(this.host, signal, () => this.#approval !== null);
      if (!this.#approval)
        this.#rememberFields(
          filled,
          // What the clinician changed by hand is theirs.
          signal.reason === TAKEN_OVER ? [] : before,
          keep,
        );
      filled.forEach((one, i) => {
        if (one.done && this.#isIn(one)) this.unfilled.delete(i);
      });
    }
    if (this.#approval) return this.#approval.brief;
    const last = filled.at(-1)?.control.element;
    if (last?.isConnected && isField(last)) showFocus(last);

    for (const { ref } of fields.slice(filled.length))
      problems.push(`${ref} was not filled.`);
    for (const one of filled) {
      if (!one.done || this.#isIn(one)) continue;
      const { control, wanted } = one;
      const shown = this.#valueOf(control);
      problems.push(
        shown === null
          ? `${said(control)} could not be read back. Look at the screen.`
          : `${control.ref} ${said(control)} shows ${JSON.stringify(shown)}, not ${JSON.stringify(wanted)}.`,
      );
    }
    const isAll = !problems.length;
    return this.#report(
      isAll ? FILLED : "Not all of it was filled in:",
      problems,
    );
  }

  /** Whether CARE shows it now. What went somewhere else was checked there. */
  #isIn({ control, was, wanted, by, isEntry, chosen = wanted }: Filled) {
    if (by) return true;
    const shown = this.#valueOf(control);
    if (shown === null) return false;
    // The box that adds to a list is empty again after it.
    if (isEntry) return !shown;
    if (control.role === "combobox" && !was && !shown)
      return isListed(control.element, chosen);
    return (
      matches(control, shown, wanted) || simplify(shown) === simplify(chosen)
    );
  }

  /** The spoken yes. The model reports it; what was heard has to back it up. */
  async confirm(turn: Turn | null, signal: AbortSignal) {
    const approval = this.#approval;
    if (!approval)
      throw new Problem(
        "Nothing is waiting for a yes any more. If they still want it, press the button again. There is no need to look first.",
      );
    if (!this.rules.spokenYes)
      throw new Problem(
        "A spoken yes does not count here. Ask them to press Yes on the screen.",
      );
    if (!turn || turn.startedAt < approval.askedAt + REACTION_MS)
      throw new Problem("The clinician has not answered yet. Wait for them.");
    const words = await turn.words;
    if (words === null)
      throw new Problem(
        "Their answer could not be checked. Ask them to press Yes on the screen.",
      );
    if (!isClearYes(words))
      throw new Problem(
        "That was not a plain yes. If they want a change, make it. Otherwise ask again, or ask them to press Yes on the screen.",
      );
    return this.approve(approval, signal);
  }

  /** The clinician agreed to this, on the card or in words. */
  async approve(approval: Approval, signal: AbortSignal) {
    if (this.#approval !== approval)
      throw new Problem("The question is no longer open. Press again.");
    // They spoke again before it went ahead, so the question stays open.
    throwIfInterrupted(signal);
    this.#close();
    const { control, held, place } = approval;
    if (held) {
      const saved = this.#writes.allow();
      this.#writes.answer(true);
      return this.#outcome("Sent.", control, signal, saved);
    }
    if (this.page.place(control.element) !== place)
      throw new Problem(
        "Nothing was pressed: the screen has changed. Look again before pressing.",
      );
    return this.#press(control, signal, this.#writes.allow());
  }

  /** Withdraws the question. What was waiting for it is not saved. */
  dismiss() {
    this.#close();
    this.#writes.answer(false);
  }

  /** The clinician took over. What CARE saves from here on is their doing. */
  handOver() {
    this.#writes.pass();
  }

  scrollTo(ref: string) {
    const control = this.#find(ref);
    control.element.scrollIntoView({ block: "center" });
    this.watcher.onTarget(control.element, "show");
    if (isField(control.element)) focusOn(control.element);
    return `Showing ${said(control)}.`;
  }

  /** Shows the clinician an answer that did not need the pointer to fill in. */
  async visit(element: HTMLElement, signal: AbortSignal) {
    await wait(this.#aim({ element }), signal);
    const control = this.page.controls().find((one) => one.element === element);
    if (!control || !isField(element) || signal.aborted) return;
    this.#begin(control, control.name);
    focusOn(element);
  }

  /** Lets other tools that change unsaved answers offer the same undo. */
  remember(undo: Undo) {
    this.#undo.push(undo);
    if (this.#undo.length > MAX_UNDO) this.#undo.shift();
  }

  async undo(signal: AbortSignal) {
    const undo = this.#undo.at(-1);
    if (!undo) throw new Problem("There is nothing left to undo.");
    this.dismiss();
    try {
      return await undo(signal);
    } finally {
      // One that was stopped half-way is what the next one goes on with.
      if (!signal.aborted)
        this.#undo = this.#undo.filter((one) => one !== undo);
    }
  }

  #find(ref: string) {
    const control = this.page.resolve(ref);
    // With what there is, the next step needs no look first.
    if (!control)
      throw new Problem(
        `Nothing was done with ${ref}: it is not on the screen any more. The screen now:\n${this.page.look()}`,
      );
    return control;
  }

  /** Puts a question on the screen, and returns what the model has to do. */
  #ask(control: Control, action: string, held = false) {
    if (!held) control.element.scrollIntoView({ block: "center" });
    this.watcher.onTarget(control.element, "act");
    const what = held
      ? `On hold: CARE wants to save something because of ${said(control)}, and nothing is sent until the clinician agrees.`
      : "Not pressed yet.";
    const answer = this.rules.spokenYes
      ? "Call confirm only after they answer yes."
      : "They have to press Yes on the screen, and you are told when they do.";
    this.#open = new AbortController();
    this.#show({
      control,
      action,
      held,
      countdownMs: 0,
      place: this.page.place(control.element),
      askedAt: performance.now(),
      brief: `${what} Filly is asking on the screen. Say in one short question what ${said(control)} will do, with the key values, then stop. ${answer}`,
    });
  }

  #show(approval: Approval) {
    clearTimeout(this.#expiry);
    this.#expiry = window.setTimeout(() => this.dismiss(), APPROVAL_MS);
    this.#approval = approval;
    this.watcher.onApproval(approval);
    return approval;
  }

  /**
   * An everyday step the clinician asked for in words goes ahead by itself,
   * unless they speak, move the mouse or cancel first. Then it is a question
   * like any other.
   */
  async #countDown(control: Control, turn: Turn | null, signal: AbortSignal) {
    const asked = this.#approval!;
    const { countdownMs } = this.rules;
    const verbs = everydayVerbs(control, this.host.i18n);
    if (!countdownMs || !verbs.length) return asked.brief;
    if (!turn || turn.startedAt === this.#countedFor) return asked.brief;
    const words = await turn.words;
    if (!words || !asksFor(verbs, words)) return asked.brief;

    if (this.#approval === asked && !signal.aborted) {
      this.#countedFor = turn.startedAt;
      const counting = this.#show({ ...asked, countdownMs });
      const { signal: closed } = this.#open;
      await wait(countdownMs, AbortSignal.any([signal, closed]));
      if (!signal.aborted && !closed.aborted)
        return this.approve(counting, signal);
      if (!closed.aborted) this.#show(asked);
    }
    return this.#approval
      ? `The clinician interrupted, so it did not go ahead by itself. Listen to them first. ${asked.brief}`
      : "The clinician took this over on the screen. Leave it, unless you are told that it went ahead.";
  }

  #onHeld() {
    // One question covers everything that a single press set off.
    if (this.#last && !this.#approval)
      this.#ask(this.#last.control, this.#last.action, true);
  }

  #close() {
    if (!this.#approval) return;
    clearTimeout(this.#expiry);
    this.#open.abort();
    this.#approval = null;
    this.watcher.onApproval(null);
  }

  /** Whatever this makes CARE save waits, until the clinician agrees. */
  #begin(control: Control, action: string) {
    this.#last = { control, action };
    this.#writes.hold();
  }

  #fill(
    element: HTMLElement,
    value: string,
    signal: AbortSignal,
    entry: Pick<Field, "isEntry" | "entries"> = {},
  ) {
    const isLoading = () => this.host.queryClient.isFetching() > 0;
    return fill(element, value, { signal, isLoading, ...entry });
  }

  /** The control, once the clinician has seen Filly's pointer arrive at it. */
  async #reach(ref: string, signal: AbortSignal) {
    throwIfInterrupted(signal);
    await wait(this.#aim(this.#find(ref)), signal);
    throwIfInterrupted(signal);
    // As it is now, because the screen may have changed meanwhile.
    return this.#find(ref);
  }

  /** Brings a control into view, and Filly's pointer to it. */
  #aim({ element }: Pick<Control, "element">) {
    bringIntoView(element, element);
    return this.watcher.onTarget(element, "act");
  }

  /** Presses. `saved` tells what came of it, if the clinician agreed to it. */
  async #press(control: Control, signal: AbortSignal, saved?: Saved) {
    const { times } = this.#futile;
    if (this.#futile.key === keyOf(control) && times >= 2)
      throw new Problem(
        `Not pressed again: ${said(control)} changed nothing twice. Tell the clinician instead of trying again.`,
      );
    throwIfInterrupted(signal);

    if (!saved) this.#begin(control, control.name);
    this.watcher.onTarget(control.element, "press");
    const letGo = pressDown(control.element as HTMLElement);
    // A menu closes if what was pressed is gone before it notices the focus.
    await wait(0, signal);
    letGo();
    return this.#outcome(
      `Pressed ${saidFully(control)}.`,
      control,
      signal,
      saved,
    );
  }

  async #outcome(
    summary: string,
    control: Control,
    signal: AbortSignal,
    saved?: Saved,
  ) {
    await settle(this.host, signal, () => this.#approval !== null);
    if (this.#approval) return this.#approval.brief;

    const save = saved?.() ?? null;
    const key = keyOf(control);
    const changes = this.page.changes();
    this.#futile =
      changes || save
        ? { key: "", times: 0 }
        : {
            key,
            times: this.#futile.key === key ? this.#futile.times + 1 : 1,
          };
    return this.#report(
      summary,
      [
        save && SAVED[save],
        signal.aborted &&
          "Interrupted before the result was clear. Look again.",
      ],
      changes,
    );
  }

  #report(
    summary: string,
    details: (string | false | null)[],
    changes = this.page.changes(),
  ) {
    return [
      summary,
      ...details,
      changes ? `Changed on the screen:\n${changes}` : "Nothing else changed.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** What a field shows now, also when choosing a value renamed it. */
  #valueOf({ element, ref }: Control) {
    const now = element.isConnected ? element : this.page.resolve(ref)?.element;
    return now ? (valueOf(now) ?? "") : null;
  }

  /** What each field on the screen shows now, from top to bottom. */
  #fieldsNow(): Before[] {
    return this.page
      .controls()
      .filter(({ element }) => isField(element) && !isSecret(element))
      .map((control) => ({ control, was: valueOf(control.element) ?? "" }));
  }

  /**
   * `before` is what the screen showed. CARE changes some fields because of
   * another one, like how long when how often changes, and those go back too.
   */
  #rememberFields(filled: Filled[], before: Before[], keep: Keep) {
    const all = [...before, ...filled].filter(
      ({ control }, i, every) =>
        every.findIndex((one) => one.control.element === control.element) === i,
    );
    const isOwn = ({ control }: Before) =>
      filled.some((one) => one.control.element === control.element);
    const changed = all
      .map((one) => ({ ...one, now: this.#valueOf(one.control) }))
      .filter(
        (one) => one.was !== one.now && (one.now !== null || !isOwn(one)),
      );
    // The box that adds to a list shows nothing before and after.
    const inLists = filled.filter(
      ({ control, was, chosen }) =>
        control.role === "combobox" &&
        chosen &&
        !was &&
        !this.#valueOf(control),
    );
    if (!changed.some(isOwn) && !inLists.length) return;

    const undo = async (signal: AbortSignal) => {
      const kept = inLists.map(({ chosen = "" }) => stillInList(chosen));
      const back = changed.filter(({ control, was, now }) => {
        const shown = this.#valueOf(control);
        if (shown === was) return false;
        // Whoever typed there since then meant it.
        if (shown !== now)
          kept.push(`${said(control)} has changed since, so it was left.`);
        else if (now !== null && control.role === "combobox" && !was)
          kept.push(`${said(control)} was empty; the clinician clears it.`);
        else return true;
        return false;
      });
      // Putting one back can change the next, so look again at the end.
      for (let round = 0; round < 2; round++)
        for (const { control, was } of back) {
          if (this.#approval) break;
          const field = this.page.resolve(control.ref);
          if (!field || valueOf(field.element) === was) continue;
          await wait(this.#aim(field), signal);
          throwIfInterrupted(signal);
          this.#begin(field, `${control.name}: ${was}`);
          try {
            await this.#fill(field.element as HTMLElement, was, signal);
          } catch (error) {
            // Told below, with what it shows instead.
            if (!(error instanceof Problem)) throw error;
          }
          await settle(this.host, signal, () => this.#approval !== null);
          throwIfInterrupted(signal);
        }
      if (this.#approval) return this.#approval.brief;
      for (const { control, was } of back) {
        const shown = this.#valueOf(control);
        if (shown !== was && (shown !== null || was))
          kept.push(
            `${said(control)} showed ${JSON.stringify(was)} before, and ${shown === null ? "is not on the screen any more" : `now shows ${JSON.stringify(shown)}`}. Tell the clinician.`,
          );
      }
      return this.#report(undone(kept), kept);
    };
    keep(
      undo,
      changed.map(({ control }) => control.element),
    );
  }
}

/** A picker may show more than was asked for; a typed value may not. */
function matches({ role }: Control, shown: string, wanted: string) {
  if (simplify(shown) === simplify(wanted)) return true;
  if (!shown.trim() || !wanted.trim()) return false;
  return role === "combobox"
    ? mentions(shown, wanted)
    : Number(shown) === Number(wanted);
}
