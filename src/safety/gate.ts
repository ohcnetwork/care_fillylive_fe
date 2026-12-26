import { throwIfInterrupted, wait } from "@/lib/abort";
import type { Host } from "@/lib/host";
import { Problem } from "@/lib/problem";
import { mentions, quotes, simplify } from "@/lib/text";
import { click, fill, focusOn, showFocus } from "@/page/act";
import { isDisabled, isField, isSecret, valueOf } from "@/page/controls";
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
type Undo = (signal: AbortSignal) => Promise<string>;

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

/** Something was filled in: what the field showed before, and what it should. */
interface Filled {
  control: Control;
  was: string;
  wanted: string;
  /** Went in without a problem, as far as filling it goes. */
  done: boolean;
  /** Where a date went that was typed in a box that has closed since. */
  shownBy?: HTMLElement | null;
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
        `Nothing was pressed: ${ref} is ${saidFully(found)}, not ${JSON.stringify(name)}. Look up the right reference.`,
      );
    if (isDisabled(found.element))
      throw new Problem(
        `Nothing was pressed: CARE has ${said(found)} switched off for now. Something else has to be filled in or chosen first.`,
      );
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

  async fill(fields: { ref: string; value: string }[], signal: AbortSignal) {
    this.dismiss();
    const filled: Filled[] = [];
    const problems: string[] = [];
    try {
      for (const { ref, value } of fields) {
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
        };
        filled.push(one);
        one.shownBy =
          (await this.#fill(element as HTMLElement, value, signal)) ?? null;
        one.done = true;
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
      if (!this.#approval) this.#rememberFields(filled);
    }
    if (this.#approval) return this.#approval.brief;
    const last = filled.at(-1)?.control.element;
    if (last?.isConnected && isField(last)) showFocus(last);

    for (const { ref } of fields.slice(filled.length))
      problems.push(`${ref} was not filled.`);
    const added: string[] = [];
    for (const { control, was, wanted, shownBy, done } of filled) {
      // A date was checked where it went.
      if (!done || shownBy) continue;
      const shown = this.#valueOf(control);
      if (shown === null)
        problems.push(
          `${said(control)} could not be read back. Look at the screen.`,
        );
      else if (control.role === "combobox" && !was && !shown)
        added.push(
          `${control.ref} ${said(control)} is empty again, as one that adds to a list is. Check that ${JSON.stringify(wanted)} is in the list now.`,
        );
      else if (!matches(control, shown, wanted))
        problems.push(
          `${control.ref} ${said(control)} shows ${JSON.stringify(shown)}, not ${JSON.stringify(wanted)}.`,
        );
    }
    return this.#report(
      problems.length ? "Check these fields:" : "Filled, and read back.",
      [...problems, ...added],
    );
  }

  /** The spoken yes. The model reports it; what was heard has to back it up. */
  async confirm(turn: Turn | null, signal: AbortSignal) {
    const approval = this.#approval;
    if (!approval) throw new Problem("Nothing is waiting for a yes.");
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
      throw new Problem("The screen has changed. Look again before pressing.");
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
    const undo = this.#undo.pop();
    if (!undo) throw new Problem("There is nothing left to undo.");
    this.dismiss();
    return undo(signal);
  }

  #find(ref: string) {
    const control = this.page.resolve(ref);
    if (!control)
      throw new Problem(`${ref} is not on the screen any more. Look again.`);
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

  #fill(element: HTMLElement, value: string, signal: AbortSignal) {
    const { queryClient } = this.host;
    return fill(element, value, signal, () => queryClient.isFetching() > 0);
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
        `Pressing ${said(control)} changed nothing twice. Tell the clinician instead of trying again.`,
      );
    throwIfInterrupted(signal);

    if (!saved) this.#begin(control, control.name);
    this.watcher.onTarget(control.element, "press");
    click(control.element as HTMLElement);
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

  #rememberFields(filled: Filled[]) {
    const changed = filled
      .map((one) => ({ ...one, now: this.#valueOf(one.control) }))
      .filter(({ was, now }) => now !== null && was !== now);
    if (!changed.length) return;

    this.remember(async (signal) => {
      const kept: string[] = [];
      for (const { control, was, now } of changed.reverse()) {
        // Whoever typed there since then meant it.
        if (this.#valueOf(control) !== now) {
          kept.push(`${said(control)} has changed since, so it was left.`);
          continue;
        }
        if (control.role === "combobox" && !was) {
          kept.push(`${said(control)} was empty; the clinician clears it.`);
          continue;
        }
        const element = control.element.isConnected
          ? control.element
          : this.#find(control.ref).element;
        const field = { ...control, element };
        this.#aim(field);
        this.#begin(field, `${control.name}: ${was}`);
        await this.#fill(element as HTMLElement, was, signal);
      }
      await settle(this.host, signal, () => this.#approval !== null);
      if (this.#approval) return this.#approval.brief;
      return this.#report("Undone.", kept);
    });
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
