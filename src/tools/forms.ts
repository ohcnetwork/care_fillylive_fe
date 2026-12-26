import { throwIfInterrupted, wait } from "@/lib/abort";
import type { Host } from "@/lib/host";
import { Problem } from "@/lib/problem";
import { createStore } from "@/lib/store";
import { quotes, simplify } from "@/lib/text";
import { careUser, fullNameOf } from "@/lib/user";
import { isDateButton, isDisabled, isTypedIn, roleOf } from "@/page/controls";
import {
  type Listed,
  hasEntry,
  inListAlready,
  isNumber,
  rowOfEntry,
  sameAs,
  startsWith,
  wordsOf,
} from "@/page/entries";
import { wordsIn } from "@/page/names";
import type { Control, Page } from "@/page/page";
import {
  adderIn,
  answerIn,
  buttonIn,
  questionBlock,
  unitOf,
} from "@/page/questions";
import {
  type Field,
  type Gate,
  type Keep,
  type Undo,
  isFilled,
  stillInList,
  undone,
} from "@/safety/gate";
import { inEnglish } from "@/safety/labels";
import { type Booking, book, bookedOf } from "@/tools/booking";
import { isList, isMedicine, rules } from "@/tools/guide";

type ActionResult = { ok: true; data?: unknown } | { ok: false; error: string };

export type Invoke = (action: string, input: unknown) => Promise<ActionResult>;

/** The clinical form open in CARE, if any. Set by the component CARE mounts. */
export const openForm = createStore<{ invoke: Invoke | null }>({
  invoke: null,
});

type Scalar = string | number | boolean;

export interface Question {
  link_id: string;
  text: string;
  type: string;
  row_path?: number[];
  structured_type?: string;
  values?: unknown[];
  required: boolean;
  options?: string[];
  repeats?: boolean;
  enabled: boolean;
  /** Whether it can appear, once its own conditions are met. */
  ancestors_enabled: boolean;
  enable_when?: {
    question: string;
    operator: string;
    answer: Scalar | { display?: string };
  }[];
  enable_behavior?: "all" | "any";
  description?: string;
}

interface Form {
  questionnaire_id: string;
  title: string;
  questions: Question[];
}

interface Entry {
  form: Form;
  question: Question;
  line: string;
}

export interface Answer {
  id: string;
  values: Scalar[];
  note?: string;
  /** For an entry in a list: the day it began. */
  since?: string;
  /** For an entry in a list: what goes in the fields of its row. */
  rest?: { field: string; value: string }[];
  /** For an appointment: the person, place or service it is with. */
  with?: string;
  /** For a recording: the words in it that this answer comes from. */
  said?: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** A stored answer in the format CARE accepts back. */
function plain(value: unknown, type: string): Scalar {
  if (!(value instanceof Date)) return value as Scalar;
  const day = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  return type === "date"
    ? day
    : `${day}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

/** An entry in a list, as far as it says what it is and whether it counts. */
interface Value {
  medication?: { display?: string } | null;
  requested_product_internal?: { name?: string } | null;
  code?: { display?: string } | null;
  status?: string;
  verification_status?: string;
}

/** The entries in a list, by what CARE calls them. */
const listedIn = ({ values }: Question) =>
  ((values ?? []) as Value[]).flatMap((value): Listed[] => {
    const { medication, requested_product_internal: product, code } = value;
    const name = medication?.display || product?.name || code?.display;
    const status = [value.status, value.verification_status];
    return name ? [{ name, isVoid: status.includes("entered_in_error") }] : [];
  });

/** What came of filling a list. */
interface Changed {
  /** What was added to it, as CARE calls it. */
  inLists: string[];
  /** What was filled in for an entry that was there before. */
  inRows: { name: string; undo: Undo }[];
}

/** A list opens the row it added before it can take another entry. */
const ADDER_BACK_MS = 2_000;
/** CARE may have to look something up before it adds an entry. */
const IN_LIST_MS = 3_000;

const isPlain = ({ type }: Question) =>
  !["structured", "display", "group"].includes(type);

const isBooking = ({ structured_type }: Question) =>
  structured_type === "appointment";

/** What goes on record for an answer that is not in the form as given. */
const NOT_AS_GIVEN = "not taken as given";

const answersOf = ({ values, type }: Question) =>
  (values ?? []).map((value) => plain(value, type)).filter((v) => v !== "");

/**
 * Reads and fills CARE's clinical forms by question instead of by screen
 * position. CARE checks every answer, so this is both quicker and safer than
 * working the same form with a pointer.
 */
export class Forms {
  #refs = new Map<string, string>();
  #entries = new Map<string, Entry>();
  /** What the model has been told about. CARE hands over a new `invoke` each
   * time a form opens. */
  #introduced: { invoke: Invoke | null; forms: string } = {
    invoke: null,
    forms: "",
  };
  /** What came of the answers given last, by place, where that is not plain. */
  #came = new Map<number, string>();

  constructor(
    private readonly page: Page,
    private readonly gate: Gate,
    private readonly host: Host,
  ) {}

  async read() {
    const entries = await this.#load();
    return this.#print([...entries.values()]) || "This form has no questions.";
  }

  /**
   * What it takes to fill the form that is open now, once for each. With it the
   * model can fill an answer the moment it hears one, without reading first.
   */
  async introduce() {
    const { invoke } = openForm.get();
    if (!invoke) return null;
    const entries = [...(await this.#load()).values()];
    const ids = new Set(entries.map(({ form }) => form.questionnaire_id));
    const forms = [...ids].join();
    const last = this.#introduced;
    if (!forms || (forms === last.forms && invoke === last.invoke)) return null;
    this.#introduced = { invoke, forms };
    return [
      "A clinical form is open. Fill it with fill_form as the clinician speaks. You have all its questions here, so there is no need to read it first.",
      rules(entries.map(({ question }) => question)),
      this.#print(entries),
    ].join("\n");
  }

  /**
   * These answers with the words of their questions. Once they are given, it
   * also tells which of them are not in the form like that.
   */
  summarise(answers: Answer[]) {
    const lines = answers.map(
      ({ id, values, rest, note, since, with: who }) => {
        const question = this.#entries.get(id)?.question.text ?? id;
        const given = [
          ...values,
          who && `with ${who}`,
          since && `since ${since}`,
          ...(rest ?? []).map(({ field, value }) => `${field} ${value}`),
          note,
        ].filter((one) => one !== undefined && one !== "");
        return `${question}: ${given.join(", ") || "nothing"}`;
      },
    );
    return () =>
      lines
        .map((line, i) =>
          this.#came.has(i) ? `${line} (${this.#came.get(i)})` : line,
        )
        .join("; ");
  }

  /**
   * `recorded` is what was said, when that is all there is to go by. `noPlace`
   * is what they said that the form does not ask for.
   */
  async fill(
    answers: Answer[],
    signal: AbortSignal,
    { recorded, noPlace = [] }: { recorded?: string; noPlace?: string[] } = {},
  ) {
    const before = this.#entries.size ? this.#entries : await this.#load();
    this.gate.dismiss();
    const problems: string[] = [];
    const taken: Entry[] = [];
    const notes: string[] = [];
    const lists: { entry: Entry; answer: Answer; i: number }[] = [];
    const added: string[] = [];
    const changes: Changed = { inLists: [], inRows: [] };
    let after = before;
    this.#came.clear();
    answers.forEach((_, i) => this.#came.set(i, NOT_AS_GIVEN));
    try {
      for (const [i, answer] of answers.entries()) {
        throwIfInterrupted(signal);
        const entry = this.#entries.get(answer.id) ?? before.get(answer.id);
        if (!entry) {
          problems.push(`${answer.id} is not in the form. Read it again.`);
          continue;
        }
        if (recorded && !quotes(recorded, answer.said ?? "")) {
          problems.push(
            `${answer.id} was left as it is, because its "said" is not in the recording. Leave it, unless somebody said the answer.`,
          );
          continue;
        }
        const { text, row_path } = entry.question;
        if (isBooking(entry.question)) {
          const { told, booked } = await this.#book(entry, answer, signal);
          if (told)
            (booked === null ? problems : added).push(`${answer.id}: ${told}`);
          if (booked === null) continue;
          this.#came.set(i, booked || "cleared");
          taken.push(entry);
          const buttons = questionBlock(text, row_path)?.querySelectorAll(
            "button",
          );
          const slot = [...(buttons ?? [])].at(-1);
          if (slot) await this.gate.visit(slot, signal);
          continue;
        }
        if (!isPlain(entry.question)) {
          if (!isList(entry.question.structured_type)) {
            problems.push(
              `Nothing was put in ${answer.id}, which fill_form can't fill: ${entry.line}`,
            );
            continue;
          }
          if (
            answer.values.length > 1 &&
            (answer.rest?.length || answer.since)
          ) {
            problems.push(
              `Nothing was put in ${answer.id}, because what goes in the row is about one entry. Give each of them an answer of its own.`,
            );
            continue;
          }
          // Added last: it is slower, and brings new controls to the screen.
          lists.push({ entry, answer, i });
          continue;
        }
        const find = () => {
          const block = questionBlock(text, row_path);
          return block && answerIn(block);
        };
        // Words appear where the pointer already is. A choice is made first,
        // because only then is it clear which one to go to.
        const field = find();
        const isTyped = !!field && isTypedIn(field);
        if (isTyped) await this.gate.visit(field, signal);
        throwIfInterrupted(signal);
        // A note on its own leaves the answer as it is.
        const given = answer.values.filter((value) => value !== "");
        const isNote = !!answer.note && !given.length;
        const values = isNote ? answersOf(entry.question) : given;
        const error = await this.#set(entry, values, answer.note);
        if (error) {
          problems.push(`${answer.id}: ${error}`);
          continue;
        }
        this.#came.delete(i);
        taken.push(entry);
        if (answer.note) notes.push(text);
        const shown = find();
        if (shown && !isTyped) await this.gate.visit(shown, signal);
      }
      after = await this.#load();
      for (const { entry, answer, i } of lists) {
        const { told, isAdded, names } = await this.#add(
          entry,
          answer,
          changes,
          signal,
        );
        (isAdded ? added : problems).push(...told);
        if (isAdded) this.#came.delete(i);
        if (isAdded && names.length)
          this.#came.set(i, `added as ${names.join(", ")}`);
      }
    } finally {
      const now = await this.#load();
      // Compared later as CARE stored them, not as they were given.
      const undo = taken.map((entry) => ({
        entry,
        now: this.#answersNow(now, entry),
      }));
      if (undo.length || changes.inLists.length || changes.inRows.length)
        this.gate.remember((again) =>
          this.#restore(undo, notes, changes, again),
        );
    }

    const changed = [...after.entries()]
      .filter(([ref, { line }]) => before.get(ref)?.line !== line)
      .map(([, entry]) => entry);
    return [
      problems.length ? "Not all answers were taken:" : "Answers taken.",
      ...problems,
      changed.length ? `Now in the form:\n${this.#print(changed)}` : "",
      notes.length
        ? `Noted at ${notes.map((text) => JSON.stringify(text)).join(", ")}.`
        : "",
      ...added,
      noPlace.length
        ? `Tell them in one sentence that this form has no place for ${noPlace.join(", ")}.`
        : "",
      "Nothing is saved until the form is submitted.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * Adds entries to a list of records, or fills in more of one that is there.
   * CARE only takes either on the screen.
   */
  async #add(
    entry: Entry,
    { id, values: given, note, since, rest }: Answer,
    { inLists, inRows }: Changed,
    signal: AbortSignal,
  ) {
    const now = () => (this.#entries.get(id) ?? entry).question;
    // As it is now that the other answers are in.
    const question = now();
    const hidden = this.#condition({ ...entry, question });
    const told: string[] = [];
    // A row has no place for a note as it is.
    let isAdded = !note;
    let hasNewRow = false;
    /** What CARE calls them, where that is not what was given. */
    const names: string[] = [];
    // A new entry is taken out by the clinician, so its row is not undone.
    const fill = async (
      what: string,
      fields: Field[],
      keep: Keep = () => {},
    ) => {
      const result = await this.gate.fill(fields, signal, keep);
      isAdded &&= isFilled(result);
      told.push(`${what}: ${result}`);
      return isFilled(result);
    };
    const fillRow = async (what: string, row: Control[], keep?: Keep) => {
      const { fields, missing } = this.#inRow(row, rest, since);
      if (fields.length) await fill(what, fields, keep);
      if (!missing.length) return;
      isAdded = false;
      told.push(
        `${id}: not filled in, because its row has no such field: ${missing.join(", ")}. Look at the row, and fill it there.`,
      );
    };
    const hasMore = !!(rest?.length || since);
    const listed = () => this.#listed(now());
    // Without a name it is the only one, also counting those that can't be seen.
    const only = now().values?.length === 1 ? listed() : [];
    if (!given.length && !(hasMore && only.length)) {
      const all = listed();
      const which = all.length ? `, which is one of ${all.join("; ")}` : "";
      told.push(
        `Nothing was changed in ${id}. Give the name of the entry as the value${which}, and what they said about it as rest. What rest has no field for is changed in its row on the screen: press its name if it shows no fields, then use press and fill.`,
      );
      return { told, isAdded: false, names };
    }
    const values = given.length ? given : only;
    for (const [i, value] of values.entries()) {
      const name = String(value);
      const there = hidden ? undefined : sameAs(listed(), name);
      if (there && !hasMore) {
        isAdded = false;
        told.push(`${id}: ${inListAlready(there)}`);
        continue;
      }
      if (there) {
        const row = this.#rowIn(now(), there);
        await fillRow(
          `${id}, in the row of ${JSON.stringify(there)}`,
          row,
          (undo, fields) =>
            inRows.push({ name: there, undo: this.#inSameRows(undo, fields) }),
        );
        if (this.gate.approval) return { told, isAdded, names };
        continue;
      }
      const other = hidden ? undefined : this.#otherOf(now(), listed(), name);
      if (other) {
        isAdded = false;
        told.push(
          `${id}: Nothing was done with ${JSON.stringify(name)}, because ${JSON.stringify(other)} is in the list. If they mean that one, give its full name. If they want another one, give its strength too.`,
        );
        continue;
      }
      const adder = hidden ? null : await this.#adderBack(question, signal);
      if (!adder) {
        isAdded = false;
        told.push(
          `${id}: Not added: ${values
            .slice(i)
            .map((left) => JSON.stringify(left))
            .join(", ")}${
            hidden
              ? `, because the question is hidden until ${hidden}. If they said so, answer that and this in one call. If not, ask them.`
              : ". Add it on the screen with fill and press."
          }`,
        );
        break;
      }
      const before = new Set(this.page.controls().map(({ ref }) => ref));
      const count = now().values?.length ?? 0;
      const entries = listedIn(now());
      const isIn = await fill(id, [
        { ref: adder, value: name, isEntry: true, entries },
      ]);
      if (this.gate.approval) return { told, isAdded, names };
      if (!isIn) continue;
      const { chosen } = this.gate;
      const hasGrown = async () => {
        await this.#load();
        return (now().values?.length ?? 0) > count;
      };
      let isThere = await hasGrown();
      for (let ms = 0; !isThere && ms < IN_LIST_MS; ms += 100) {
        await wait(100, signal);
        isThere = await hasGrown();
        if (!isThere) throwIfInterrupted(signal);
      }
      if (!isThere) {
        isAdded = false;
        told.push(
          `${id}: CARE did not add ${JSON.stringify(chosen)}. Look at the screen for why, like the same one under another name.`,
        );
        continue;
      }
      hasNewRow = true;
      inLists.push(chosen);
      told.push(
        simplify(chosen) === simplify(name)
          ? `${id}: ${JSON.stringify(chosen)} is in the list now.`
          : `${id}: ${JSON.stringify(chosen)} is in the list now, as the only one that fits ${JSON.stringify(value)}. If they meant another, take it out and tell them.`,
      );
      if (simplify(chosen) !== simplify(name)) names.push(chosen);
      const row = this.page.controls().filter(({ ref }) => !before.has(ref));
      await fillRow(`The rest of ${id}`, row);
    }
    if (hasNewRow) {
      told.push(
        `${id}: ${note ? "The note was not taken. " : ""}When they say more about it, or change it, give its full name again, with only that as rest. What rest has no field for goes in its row on the screen, all of it in one fill.`,
      );
    }
    return { told, isAdded, names };
  }

  /** What is in a list and still counts, as CARE calls it. */
  #listed(question: Question) {
    const list = questionBlock(question.text, question.row_path);
    const entries = listedIn(question);
    const isThere = (name: string) => !!list && hasEntry(list, name, entries);
    return [...new Set(entries.map(({ name }) => name))].filter(isThere);
  }

  /**
   * A medicine in the list that a name alone could mean as well. Adding another
   * one next to it, or changing its dose, would be a guess.
   */
  #otherOf({ structured_type }: Question, listed: string[], name: string) {
    const said = wordsOf(name);
    if (!isMedicine(structured_type) || said.some(isNumber)) return;
    return listed.find((one) => startsWith(one, said));
  }

  /** The controls in the row of an entry. */
  #rowIn(question: Question, name: string) {
    const list = questionBlock(question.text, question.row_path);
    const row = list && rowOfEntry(list, name, listedIn(question));
    return this.page.controls().filter(({ element }) => row?.contains(element));
  }

  /**
   * Which entry of a list a field belongs to. Empty when it is in no list, and
   * null when it is but that can't be told.
   */
  #ownerOf(field: Element) {
    for (const [ref, { question }] of this.#entries) {
      const { structured_type, text, row_path } = question;
      if (!structured_type || !isList(structured_type)) continue;
      const list = questionBlock(text, row_path);
      if (!list?.contains(field) || field === adderIn(list)) continue;
      const entries = listedIn(question);
      const owner = entries.find(({ name }) =>
        rowOfEntry(list, name, entries)?.contains(field),
      );
      return owner ? `${ref} ${owner.name}` : null;
    }
    return "";
  }

  /**
   * CARE gives the fields of a row that was taken out to the next one, so what
   * was changed there is only put back while the row is still the same entry's.
   */
  #inSameRows(undo: Undo, fields: Element[]): Undo {
    const owners = fields.map((field) => this.#ownerOf(field));
    return async (signal) => {
      await this.#load();
      const isSame = owners.every(
        (owner, i) => owner !== null && owner === this.#ownerOf(fields[i]),
      );
      return isSame
        ? undo(signal)
        : `${undone(["rows"])} The list has changed since, so what is in its rows was left. Tell the clinician.`;
    };
  }

  /** Fills fields by their reference, also those of a form. */
  async fillOnScreen(fields: Field[], signal: AbortSignal) {
    if (!openForm.get().invoke) return this.gate.fill(fields, signal);
    await this.#load();
    return this.gate.fill(fields, signal, (undo, changed) =>
      this.gate.remember(this.#inSameRows(undo, changed)),
    );
  }

  /** `booked` is null when nothing was, and empty when it was cleared. */
  async #book(
    entry: Entry,
    { values, note, with: named }: Answer,
    signal: AbortSignal,
  ) {
    const current = (entry.question.values?.[0] ?? {}) as Booking;
    const [when, time] = values.map(String).filter(Boolean);
    if (!when && (note || named)) {
      if (named || !current.slot_id)
        return { told: "Give the day with it, or ask for it.", booked: null };
      const error = await this.#set(entry, [{ ...current, note }]);
      return { told: error ?? "", booked: error ? null : bookedOf(current) };
    }
    try {
      const found = when
        ? await book(
            { when, time, who: named ?? this.#picked(entry.question), note },
            current,
            careUser(this.host),
            signal,
          )
        : null;
      throwIfInterrupted(signal);
      const error = await this.#set(entry, found ? [found.booking] : []);
      if (error) return { told: error, booked: null };
      return {
        told:
          found && !found.isAsAsked
            ? "Nothing was free at the time they asked for, so tell them which one it is now."
            : "",
        booked: bookedOf(found?.booking),
      };
    } catch (error) {
      if (error instanceof Problem)
        return { told: error.message, booked: null };
      throw error;
    }
  }

  /** Whom it is with on the screen, which CARE only stores with a slot. */
  #picked({ text, row_path, values }: Question) {
    if (values?.length) return;
    const shown = questionBlock(text, row_path)?.querySelector(
      "[role=combobox] .truncate:not(.text-placeholder-foreground)",
    );
    const name = shown?.textContent ?? "";
    const me = careUser(this.host);
    return me && simplify(name) === simplify(fullNameOf(me)) ? undefined : name;
  }

  /** Where the rest of what they said goes in a new row, from top to bottom. */
  #inRow(row: Control[], rest: Answer["rest"] = [], since?: string) {
    const isCalled = ({ name }: Control, field: string) =>
      [name, ...inEnglish(this.host.i18n, name)]
        .map(simplify)
        .includes(simplify(field));
    const all = rest.map(({ field, value }) => {
      const fits = row.filter(
        (one) =>
          isCalled(one, field) &&
          !isDisabled(one.element) &&
          // Not the box for a note on all of them, which comes with the first.
          !one.element.matches("[contenteditable]"),
      );
      return { what: field, value, at: fits.length === 1 ? fits[0] : null };
    });
    if (since) {
      const at = row.find(({ element }) => isDateButton(element));
      all.push({ what: "since", value: since, at: at ?? null });
    }
    const place = ({ at }: (typeof all)[number]) => row.indexOf(at!);
    return {
      fields: all
        .filter(({ at }) => at)
        .sort((one, other) => place(one) - place(other))
        .map(({ at, value }): Field => ({ ref: at!.ref, value })),
      missing: all
        .filter(({ at }) => !at)
        .map(({ what, value }) => `${what} ${value}`),
    };
  }

  async #adderBack(question: Question, signal: AbortSignal) {
    for (let ms = 0; ms < ADDER_BACK_MS; ms += 100) {
      const adder = this.#adder(question);
      if (adder) return adder;
      await wait(100, signal);
    }
  }

  #answersNow(entries: Map<string, Entry>, entry: Entry) {
    const question = entries.get(this.#refOf(entry))?.question;
    return question ? JSON.stringify(answersOf(question)) : null;
  }

  async #restore(
    undo: { entry: Entry; now: string | null }[],
    notes: string[],
    { inLists, inRows }: Changed,
    signal: AbortSignal,
  ) {
    const current = await this.#load();
    const kept = [
      ...inLists.map(stillInList),
      ...notes.map((text) => `The note on "${text}" stays.`),
    ];
    for (const { entry, now } of [...undo].reverse()) {
      const shown = this.#answersNow(current, entry);
      if (shown === JSON.stringify(answersOf(entry.question))) continue;
      if (now === null || shown !== now) {
        kept.push(`"${entry.question.text}" has changed since; it was left.`);
        continue;
      }
      const error = await this.#set(entry, answersOf(entry.question));
      if (error) kept.push(`"${entry.question.text}": ${error}`);
    }
    const rows: string[] = [];
    for (const { name, undo: undoRow } of [...inRows].reverse())
      rows.push(
        `In the row of ${JSON.stringify(name)}: ${await undoRow(signal)}`,
      );
    await this.#load();
    return [
      ...(kept.length || !rows.length ? [undone(kept)] : []),
      ...kept,
      ...rows,
    ].join("\n");
  }

  async #set({ form, question }: Entry, values: unknown[], note?: string) {
    const result = await this.#invoke("questionnaire.response.set", {
      questionnaire_id: form.questionnaire_id,
      link_id: question.link_id,
      row_path: question.row_path,
      values,
      note,
    });
    return result.ok ? null : result.error;
  }

  async #load() {
    const result = await this.#invoke("questionnaire.forms.list", {});
    if (!result.ok) throw new Problem(result.error);
    this.#entries = new Map(
      (result.data as Form[]).flatMap((form) =>
        form.questions
          .filter(({ type }) => type !== "display")
          .filter(
            ({ enabled, ancestors_enabled }) =>
              // One that is still hidden can be answered along with the answer
              // that makes it appear.
              enabled || ancestors_enabled,
          )
          .map((question) => {
            const entry = { form, question, line: "" };
            const ref = this.#refOf(entry);
            const line = describe(
              ref,
              question,
              this.#condition(entry),
              this.#adder(question),
              this.#parts(question),
            );
            return [ref, { ...entry, line }] as const;
          }),
      ),
    );
    return this.#entries;
  }

  /** What to fill to add an entry to a list, if it is on the screen. */
  #adder({ structured_type, text, row_path }: Question) {
    if (!structured_type || !isList(structured_type)) return;
    const block = questionBlock(text, row_path);
    if (!block) return;
    const { i18n } = this.host;
    const adder =
      structured_type === "service_request"
        ? buttonIn(block, i18n.t("select_activity_definition"))
        : adderIn(block);
    return this.page.controls().find(({ element }) => element === adder)?.ref;
  }

  /** What to press and fill for a question that is not a list to add to. */
  #parts({ structured_type, text, row_path }: Question) {
    if (isList(structured_type) || structured_type === "appointment") return [];
    const block = questionBlock(text, row_path);
    return this.page
      .controls()
      .filter(
        ({ element }) =>
          block?.contains(element) &&
          // Not the icons above a box to write in, like Bold.
          (roleOf(element) === "textbox" || wordsIn(element)),
      )
      .map(({ ref, name }) => `${ref} ${JSON.stringify(name)}`);
  }

  /** What has to be answered first, for a question that is not shown yet. */
  #condition({ form, question }: Pick<Entry, "form" | "question">) {
    const { enabled, enable_when = [], enable_behavior } = question;
    if (enabled) return null;
    return enable_when
      .map(({ question: link_id, operator, answer }) => {
        const other = form.questions.find((one) => one.link_id === link_id);
        const on = other && this.#refOf({ form, question: other });
        const value = typeof answer === "object" ? answer.display : answer;
        return `${on} ${operator.replaceAll("_", " ")} ${JSON.stringify(value)}`;
      })
      .join(enable_behavior === "any" ? " or " : " and ");
  }

  #refOf({ form, question }: Pick<Entry, "form" | "question">) {
    const key = JSON.stringify([
      form.questionnaire_id,
      question.link_id,
      question.row_path ?? [],
    ]);
    let ref = this.#refs.get(key);
    if (!ref) {
      ref = `q${this.#refs.size + 1}`;
      this.#refs.set(key, ref);
    }
    return ref;
  }

  #print(entries: Entry[]) {
    let title = "";
    return entries
      .flatMap(({ form, line }) => {
        const heading = form.title === title ? [] : [`form: ${form.title}`];
        title = form.title;
        return [...heading, line];
      })
      .join("\n");
  }

  async #invoke(action: string, input: unknown) {
    const { invoke } = openForm.get();
    if (!invoke)
      throw new Problem(
        "No clinical form is open. Use look, press and fill on this screen.",
      );
    return invoke(action, input);
  }
}

const MAX_OPTIONS = 60;
const MAX_NAMES = 20;

function describe(
  ref: string,
  question: Question,
  condition: string | null,
  adder?: string,
  parts: string[] = [],
) {
  const { text, type, row_path, options = [], repeats, required } = question;
  const answers = answersOf(question).map((value) => JSON.stringify(value));
  const value = isPlain(question)
    ? answers.join(", ") || "empty"
    : isBooking(question)
      ? bookedOf(question.values?.[0] as Booking) || "empty"
      : [
          `${question.values?.length ?? 0} entries${adder ? "" : ", filled on the screen"}`,
          listedIn(question)
            .slice(-MAX_NAMES)
            .map(
              ({ name, isVoid }) =>
                `${JSON.stringify(name)}${isVoid ? " (entered in error)" : ""}`,
            )
            .join(", "),
        ]
          .filter(Boolean)
          .join(": ");
  const block = ["integer", "decimal"].includes(type)
    ? questionBlock(text, row_path)
    : null;
  const kind = [
    question.structured_type ?? type,
    block && unitOf(block),
    required && "required",
    repeats && "several allowed",
  ];
  return [
    `${ref} ${JSON.stringify(text)}`,
    row_path && `row ${row_path.map((row) => row + 1).join(".")}`,
    `(${kind.filter(Boolean).join(", ")})`,
    condition && `hidden until ${condition}`,
    `= ${value}`,
    parts.length > 0 && `with press and fill: ${parts.join(", ")}`,
    options.length > 0 &&
      `options: ${options.slice(0, MAX_OPTIONS).join(" | ")}`,
    options.length > MAX_OPTIONS && `and ${options.length - MAX_OPTIONS} more`,
    question.description && `hint: ${question.description.slice(0, 200)}`,
  ]
    .filter(Boolean)
    .join(" ");
}
