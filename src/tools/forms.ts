import { throwIfInterrupted, wait } from "@/lib/abort";
import { Problem } from "@/lib/problem";
import { createStore } from "@/lib/store";
import { quotes } from "@/lib/text";
import { isDateButton, isTypedIn, roleOf } from "@/page/controls";
import { wordsIn } from "@/page/names";
import type { Page } from "@/page/page";
import { adderIn, answerIn, questionBlock, unitOf } from "@/page/questions";
import type { Gate } from "@/safety/gate";
import { isList, rules } from "@/tools/guide";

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
  /** For a new entry in a list: the day it began. */
  since?: string;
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

/** A list opens the row it added before it can take another entry. */
const ADDER_BACK_MS = 2_000;

const isPlain = ({ type }: Question) =>
  !["structured", "display", "group"].includes(type);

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

  constructor(
    private readonly page: Page,
    private readonly gate: Gate,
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

  /** `recorded` is what was said, when that is all there is to go by. */
  async fill(answers: Answer[], signal: AbortSignal, recorded?: string) {
    const before = this.#entries.size ? this.#entries : await this.#load();
    this.gate.dismiss();
    const problems: string[] = [];
    const taken: Entry[] = [];
    const notes: string[] = [];
    const lists: { entry: Entry; answer: Answer }[] = [];
    let after = before;
    try {
      for (const answer of answers) {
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
        if (!isPlain(entry.question)) {
          if (!isList(entry.question.structured_type)) {
            problems.push(
              `Nothing was put in ${answer.id}, which fill_form can't fill: ${entry.line}`,
            );
            continue;
          }
          // Added last: it is slower, and brings new controls to the screen.
          lists.push({ entry, answer });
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
        taken.push(entry);
        if (answer.note) notes.push(text);
        const shown = find();
        if (shown && !isTyped) await this.gate.visit(shown, signal);
      }
    } finally {
      after = await this.#load();
      // Compared later as CARE stored them, not as they were given.
      const undo = taken.map((entry) => ({
        entry,
        now: this.#answersNow(after, entry),
      }));
      if (undo.length) this.gate.remember(() => this.#restore(undo, notes));
    }

    const changed = [...after.entries()]
      .filter(([ref, { line }]) => before.get(ref)?.line !== line)
      .map(([, entry]) => entry);
    const added: string[] = [];
    for (const { entry, answer } of lists)
      added.push(...(await this.#add(entry, answer, signal)));
    return [
      problems.length ? "Not all answers were taken:" : "Answers taken.",
      ...problems,
      changed.length ? `Now in the form:\n${this.#print(changed)}` : "",
      notes.length
        ? `Noted at ${notes.map((text) => JSON.stringify(text)).join(", ")}.`
        : "",
      ...added,
      "Nothing is saved until the form is submitted.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** Adds entries to a list of records, which CARE only takes on the screen. */
  async #add(
    { question }: Entry,
    { id, values, note, since }: Answer,
    signal: AbortSignal,
  ) {
    const told: string[] = [];
    for (const value of values) {
      const adder = await this.#adderBack(question, signal);
      if (!adder)
        return [
          ...told,
          `${id}: ${JSON.stringify(value)} was not added. Add it on the screen with fill and press.`,
        ];
      const before = this.#dates();
      const fields = [{ ref: adder, value: String(value) }];
      told.push(`${id}: ${await this.gate.fill(fields, signal)}`);
      if (this.gate.approval) return told;
      const began = this.#dates().find((ref) => !before.includes(ref));
      if (since && began) {
        const dated = [{ ref: began, value: since }];
        told.push(`${id} since: ${await this.gate.fill(dated, signal)}`);
      } else if (since)
        told.push(
          `${id} since: not filled in. Once the entry is added, fill ${since} in its row.`,
        );
    }
    told.push(
      `${id}: ${note ? "The note was not taken. " : ""}What else they said about an entry goes in its own row now, with fill.`,
    );
    return told;
  }

  #dates() {
    const dates = this.page
      .controls()
      .filter((one) => isDateButton(one.element));
    return dates.map(({ ref }) => ref);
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
    return question ? String(answersOf(question)) : null;
  }

  async #restore(
    undo: { entry: Entry; now: string | null }[],
    notes: string[],
  ) {
    const current = await this.#load();
    const kept = notes.map((text) => `The note on "${text}" stays.`);
    for (const { entry, now } of [...undo].reverse()) {
      if (now === null || this.#answersNow(current, entry) !== now) {
        kept.push(`"${entry.question.text}" has changed since; it was left.`);
        continue;
      }
      const error = await this.#set(entry, answersOf(entry.question));
      if (error) kept.push(`"${entry.question.text}": ${error}`);
    }
    await this.#load();
    return ["Undone.", ...kept].join("\n");
  }

  async #set({ form, question }: Entry, values: Scalar[], note?: string) {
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
    const adder = block && adderIn(block);
    return adder
      ? this.page.controls().find(({ element }) => element === adder)?.ref
      : undefined;
  }

  /** What to press and fill for a question that is not a list to add to. */
  #parts({ structured_type, text, row_path }: Question) {
    if (isList(structured_type)) return [];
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
    : `${question.values?.length ?? 0} entries${adder ? "" : ", filled on the screen"}`;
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
