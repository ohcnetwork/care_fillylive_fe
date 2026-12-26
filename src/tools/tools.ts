import { Interrupted } from "@/lib/abort";
import type { Host } from "@/lib/host";
import { Problem } from "@/lib/problem";
import type { Page } from "@/page/page";
import { scrollerAt } from "@/page/places";
import { settle } from "@/page/settle";
import type { Gate, Turn } from "@/safety/gate";
import { LOOKS, WRITTEN, type Writing } from "@/tools/answer";
import { type Board, Drawer, type Mark, SHAPES } from "@/tools/draw";
import { type Answer, Forms } from "@/tools/forms";
import { readTabs } from "@/tools/tabs";

export interface Context {
  signal: AbortSignal;
  /** The last thing the clinician said, to check a spoken yes against. */
  turn: Turn | null;
  /** What is said in the recording Filly works from, if it does. */
  recorded?: string;
}

interface Tool {
  description: string;
  parameters: ReturnType<typeof input>;
  run(input: never, context: Context): string | Promise<string>;
}

const text = (description: string) => ({ type: "string", description });

const input = (
  properties: Record<string, unknown> = {},
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const REF = text("The control's reference from the screen, like e12");

/** Nobody is there to correct a guess, so every answer needs its source. */
const SAID = text(
  "The few words in the recording that give this answer, copied exactly. Without such words, leave the question out",
);

const SCROLLS = {
  up: (node: Element) => -node.clientHeight * 0.8,
  down: (node: Element) => node.clientHeight * 0.8,
  top: (node: Element) => -node.scrollHeight,
  bottom: (node: Element) => node.scrollHeight,
};

const COLOUR = text(
  "Any CSS colour, like red, orange or #7c3aed. Only when they name one. Otherwise leave it out",
);

/** More at once would hide the page. */
const MAX_MARKS = 12;

const STAY_SILENT = "stay_silent";
const ANSWER = "answer";

/**
 * Whether this ends the turn, so the model is not asked what is next. An answer
 * that could not be written does not: the model has to put it another way.
 */
export const isLast = (tool: string, result: string) =>
  tool === STAY_SILENT || (tool === ANSWER && result.startsWith(WRITTEN));

/** Always answers with text the model can act on, whatever goes wrong. */
export async function attempt(step: () => string | Promise<string>) {
  try {
    return await step();
  } catch (error) {
    if (error instanceof Interrupted)
      return "Stopped part-way: the clinician took over. Listen to them, and look before you go on.";
    if (error instanceof Problem) return error.message;
    return "That failed because of a fault in Filly. Tell the clinician, and don't repeat it.";
  }
}

/** Everything the model can do, and the words it is told to do it with. */
export class Tools {
  readonly #tools: Record<string, Tool>;
  readonly #forms: Forms;

  constructor(
    page: Page,
    gate: Gate,
    host: Host,
    board: Board,
    endCall: () => void,
    isRecorded: boolean,
  ) {
    const forms = new Forms(page, gate);
    this.#forms = forms;
    const drawer = new Drawer(page, board);
    this.#tools = {
      look: {
        description:
          "List the controls on the screen, with their references. The screen is already in this conversation and every action reports what changed, so call this only when you are missing something. Use find to search.",
        parameters: input(
          { find: text("Only controls that mention this") },
          [],
        ),
        run: ({ find }: { find?: string }) => page.look(find),
      },
      read: {
        description:
          "Read the text on the screen, for a summary or to answer a question about the patient or the page. Give the answer next. Use find for one topic.",
        parameters: input({ find: text("Only text around this") }, []),
        run: ({ find }: { find?: string }) => page.read(find),
      },
      read_tabs: {
        description:
          "Open every tab of the page in turn and return the text of all of them, then go back to the first. Only when the clinician asks for the whole history or for all the tabs. It takes the place of pressing the tabs yourself.",
        parameters: input(),
        run: (_: object, { signal }) => readTabs(page, gate, signal),
      },
      press: {
        description:
          "Press a button, link, tab, menu item or option. Whatever changes a record is put to the clinician first.",
        parameters: input({
          ref: REF,
          name: text("Its name, as listed with that reference"),
        }),
        run: ({ ref, name }: { ref: string; name: string }, { signal, turn }) =>
          gate.press(ref, name, turn, signal),
      },
      fill: {
        description:
          "Fill one or more fields and check what they show. For a dropdown give the option's exact text, for a date YYYY-MM-DD, also where a button shows it, and for a checkbox or switch on or off. For an open clinical form use fill_form instead.",
        parameters: input({
          fields: {
            type: "array",
            items: input({ ref: REF, value: text("The new value") }),
          },
        }),
        run: (
          { fields }: { fields: { ref: string; value: string }[] },
          { signal },
        ) => gate.fill(fields, signal),
      },
      read_form: {
        description:
          "Read the open clinical form (questionnaire) again: every question, its type, options and current answer. You are given all of it when a form opens, so call this only to check what the answers are now.",
        parameters: input(),
        run: () => forms.read(),
      },
      fill_form: {
        description:
          "Fill questions of the open clinical form, and add entries to its lists. Put everything the clinician just said in one call. An empty values list clears an answer, unless there is a note: then the answer stays and gets the note.",
        parameters: input({
          answers: {
            type: "array",
            items: input(
              {
                id: text("The question's reference in the form, like q3"),
                values: {
                  type: "array",
                  items: { type: ["string", "number", "boolean"] },
                  description:
                    "One value, or several where allowed. Use the exact option text. Dates are YYYY-MM-DD, times HH:MM",
                },
                note: text("A note for this answer, if the clinician gave one"),
                since: text(
                  "Only for a new symptom or diagnosis: the day it began as YYYY-MM-DD, if they said since when. Then give each entry an answer of its own",
                ),
                ...(isRecorded && { said: SAID }),
              },
              ["id", "values", ...(isRecorded ? ["said"] : [])],
            ),
          },
        }),
        run: (
          { answers }: { answers: Answer[] },
          { signal, recorded }: Context,
        ) => forms.fill(answers, signal, recorded),
      },
      show: {
        description:
          "Scroll to a control and point at it, when the clinician asks where something is.",
        parameters: input({ ref: REF }),
        run: ({ ref }: { ref: string }) => gate.scrollTo(ref),
      },
      [ANSWER]: {
        description:
          "Write your answer to a question, or a summary, by hand on the screen, beside what it is about. Never for a question of yours or for something that did not work. It is laid out by what you put in it, so choose what can be read at a glance. It changes nothing in CARE.",
        parameters: input(
          {
            title: text(
              "The answer in a few words, with its key value between ** and **, like **130/80** mmHg or **6** booked today. For a single value this is all it takes",
            ),
            lines: {
              type: "array",
              description: "What else they need to know, if anything",
              items: input(
                {
                  look: {
                    type: "string",
                    enum: LOOKS,
                    description:
                      "text is a sentence, for a summary. point is one fact, or what is next, due or pending. attention is what stands out or needs care. row is one person or thing in a list",
                  },
                  text: text(
                    "The line, with at most two key words between ** and **. In a row only the name",
                  ),
                  details: {
                    type: "array",
                    items: { type: "string" },
                    description:
                      "Only in a row: up to three short facts, like 35y, 17:00 or Booked",
                  },
                },
                ["look", "text"],
              ),
            },
            near: text(
              "What the answer is about: a few exact words from the page, like Blood Pressure, or a control's reference. It is written beside that. Leave out when it is about the whole page",
            ),
            colour: COLOUR,
          },
          [],
        ),
        run: (writing: Writing) => drawer.answer(writing),
      },
      draw: {
        description:
          "Draw on top of the screen: put a box around a control or words on the page, underline or highlight them, point an arrow at them, type a note beside them, or draw a picture of your own. It is only ink and changes nothing in CARE. Put everything that belongs together in one call.",
        parameters: input({
          marks: {
            type: "array",
            maxItems: MAX_MARKS,
            items: input(
              {
                shape: {
                  type: "string",
                  enum: SHAPES,
                  description:
                    "box is the one for showing or circling something. arrow points at its place. note is only text. picture is a drawing of your own, always one mark",
                },
                on: text(
                  "What it goes on: a control's reference, like e12, or a few exact words from the page, like 130. Leave out only for a note or a picture that is about nothing on the page",
                ),
                near: text(
                  "Words right beside it, like Systolic, when the page has the same words more than once. For a note or a picture: words from the page that it goes next to",
                ),
                from: text(
                  "Where an arrow starts, given like on. Leave out for a short arrow",
                ),
                at: {
                  type: "array",
                  items: { type: "number" },
                  minItems: 2,
                  maxItems: 2,
                  description:
                    "Only when they ask for a certain part of the screen: about where a note or a picture goes, as [x, y] in percent from its top left corner. Otherwise leave it out, and it gets an empty spot",
                },
                paths: {
                  type: "array",
                  items: { type: "string" },
                  description:
                    "Only for a picture, which needs them: the whole picture as strokes, each one SVG path data on a square of 100 by 100. A circle is two arcs, like M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0",
                },
                text: text(
                  "What to write beside it, in a few words. For a note, the note itself. Leave it out when it would only repeat what the page says there, and for a picture, unless they want words with it",
                ),
                colour: COLOUR,
              },
              ["shape"],
            ),
          },
        }),
        run: ({ marks }: { marks: Mark[] }, { signal }) =>
          drawer.draw(marks.slice(0, MAX_MARKS), signal),
      },
      clear_drawings: {
        description:
          "Wipe off everything you drew and wrote on the screen, answers too. A new page does that by itself.",
        parameters: input(),
        run: () => {
          board.clear();
          return "Wiped off.";
        },
      },
      scroll: {
        description: "Scroll the page.",
        parameters: input({
          to: { type: "string", enum: Object.keys(SCROLLS) },
        }),
        run: ({ to }: { to: keyof typeof SCROLLS }) => {
          const node = scrollerAt(innerWidth / 2, innerHeight / 2);
          node.scrollBy({ top: SCROLLS[to]?.(node), behavior: "smooth" });
          return "Scrolled.";
        },
      },
      go_back: {
        description: "Go back to the previous page.",
        parameters: input(),
        run: async (_: object, { signal }) => {
          gate.dismiss();
          host.router.history.back();
          await settle(host, signal);
          return page.changes() || "The page did not change.";
        },
      },
      confirm: {
        description:
          "Carry out the press that is waiting, right after the clinician clearly said yes to it. Never call it on your own judgement.",
        parameters: input(),
        run: (_: object, { signal, turn }) => gate.confirm(turn, signal),
      },
      decline: {
        description:
          "Take away the question that is waiting, when the clinician says no or stop. Nothing is pressed or saved.",
        parameters: input(),
        run: () => {
          gate.dismiss();
          return "Taken away, as they can see. There is nothing to say about it.";
        },
      },
      undo: {
        description:
          "Put back what the fields showed before your last change. It cannot undo something CARE has saved.",
        parameters: input(),
        run: (_: object, { signal }) => gate.undo(signal),
      },
      [STAY_SILENT]: {
        description:
          "End your turn without speaking. The normal ending once what the clinician asked for shows on the screen, and the right answer to noise or to talk that is not meant for you. Never after a question or a request for a summary. Call it alone, after you have seen the results.",
        parameters: input(),
        run: () => "Silent.",
      },
      end_call: {
        description:
          "End this call when the clinician says they are done. Do not say goodbye.",
        parameters: input(),
        run: () => {
          endCall();
          return "Ending.";
        },
      },
    };
  }

  definitions() {
    return Object.entries(this.#tools).map(
      ([name, { description, parameters }]) => ({
        name,
        description,
        parameters,
      }),
    );
  }

  async run(name: string, args: string, context: Context) {
    const tool = this.#tools[name];
    if (!tool) return `There is no tool called ${name}.`;
    const result = await attempt(() => {
      const given = JSON.parse(args || "{}") as object;
      const missing = tool.parameters.required.filter((key) => !(key in given));
      if (missing.length)
        throw new Problem(
          `Nothing was done: ${name} needs ${missing.join(" and ")}. ${tool.description}`,
        );
      return tool.run(given as never, context);
    });
    const guide = await this.introduceForm();
    return guide ? `${result}\n\n${guide}` : result;
  }

  /** How to fill the form that is open, if the model does not know it yet. */
  introduceForm() {
    // Without it, the form can still be read and filled.
    return this.#forms.introduce().catch(() => null);
  }
}
