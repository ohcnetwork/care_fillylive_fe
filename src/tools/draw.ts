import { throwIfInterrupted, wait } from "@/lib/abort";
import { Problem } from "@/lib/problem";
import type { Page } from "@/page/page";
import {
  type Place,
  bringIntoView,
  distance,
  findWords,
  isCovered,
  isInSight,
  isWhole,
} from "@/page/places";
import {
  type Answer,
  type Writing,
  answerOf,
  isQuestion,
} from "@/tools/answer";

export const SHAPES = [
  "box",
  "underline",
  "highlight",
  "arrow",
  "note",
  "picture",
] as const;
/** These can be anywhere. The others are always about something. */
const FREE = ["note", "picture"];

/** What the model asks for. */
export interface Mark {
  shape: (typeof SHAPES)[number];
  on?: string;
  near?: string;
  from?: string;
  /** A spot on the screen, in percent from its top left corner. */
  at?: unknown;
  text?: string;
  /** The strokes of a picture, as SVG path data. */
  paths?: string[];
  /** Any CSS colour. */
  colour?: string;
}

/** Ink on top of the page. It follows what it was drawn on. */
export interface Drawing {
  id: number;
  shape: Mark["shape"] | "answer";
  /** Null for the usual one. */
  colour: string | null;
  /** Null for anywhere there is room. */
  place: Place | null;
  /** What it was drawn on, if anything. */
  owner: Element | null;
  /** Where an arrow starts, if that was asked for. */
  from: Place | null;
  text: string;
  /** The strokes of a picture. Empty for anything else. */
  paths: string[];
  answer?: Answer;
}

export interface Board {
  /** Moves Filly's pointer there. Returns how long that takes. */
  pointAt(place: Place, why: "draw", colour: string | null): number;
  add(drawing: Drawing): void;
  clear(): void;
}

const MAX_WORDS = 400;
const MAX_PATHS = 40;
/** Only strokes: a move first, then the commands and numbers of a path. */
const PATH = /^\s*M[MLHVCSQTAZ\d\s,.+-]{3,4000}$/i;

/** The spot [x, y], also when the model wraps it once more. */
function spotOf(at: unknown): Place | null {
  const [x, y] = [at].flat(3).filter((n) => typeof n === "number");
  if (x === undefined || y === undefined) return null;
  const part = (percent: number) => Math.max(0, Math.min(percent, 100)) / 100;
  return {
    getBoundingClientRect: () =>
      new DOMRect(part(x) * innerWidth, part(y) * innerHeight),
  };
}

/** The colour they asked for. "Dark blue" is darkblue to a browser. */
function colourOf(colour?: string) {
  const asked = colour?.trim();
  if (!asked) return null;
  const known = [asked, asked.replaceAll(" ", "")].find((one) =>
    CSS.supports("color", one),
  );
  if (known) return known;
  throw new Problem(
    `${JSON.stringify(asked)} is not a CSS colour. Give the nearest one, like #7c3aed.`,
  );
}

const ownerOf = (place: Place) =>
  place instanceof Range ? place.startContainer.parentElement : null;

/** Draws and writes on the screen. Nothing it does reaches CARE. */
export class Drawer {
  #next = 1;

  constructor(
    private readonly page: Page,
    private readonly board: Board,
  ) {}

  async draw(marks: Mark[], signal: AbortSignal) {
    const problems: string[] = [];
    let drawn = 0;
    for (const mark of marks) {
      throwIfInterrupted(signal);
      try {
        const drawing = this.#prepare(mark);
        const { owner, place } = drawing;
        if (place && owner) {
          if (!drawn) bringIntoView(place, owner);
          if (isCovered(place, owner))
            throw new Problem(
              `They cannot see ${JSON.stringify(mark.on ?? mark.near)}: something is over it.`,
            );
          const ms = this.board.pointAt(place, "draw", drawing.colour);
          await wait(ms, signal);
          throwIfInterrupted(signal);
        }
        this.board.add(drawing);
        drawn++;
      } catch (error) {
        if (!(error instanceof Problem)) throw error;
        problems.push(error.message);
      }
    }
    return [
      drawn ? `${drawn} drawn, and they can see it.` : "Nothing was drawn.",
      ...problems,
    ].join("\n");
  }

  /** Puts an answer beside what it is about, or on any empty spot. */
  answer(writing: Writing) {
    const answer = answerOf(writing);
    if (!answer) throw new Problem("An answer needs a title or lines.");
    if (isQuestion(answer))
      throw new Problem(
        "Nothing was written: a question to them is not an answer. Say it instead, in one short sentence.",
      );
    this.board.add({
      id: this.#next++,
      shape: "answer",
      colour: colourOf(writing.colour),
      place: writing.near ? this.#standstill(writing.near) : null,
      owner: null,
      from: null,
      text: "",
      paths: [],
      answer,
    });
    return "Written, and they can see it.";
  }

  /** Where this is now. An answer stays there when the page is scrolled. */
  #standstill(what: string): Place | null {
    const element = this.page.resolve(what)?.element;
    const place =
      element ??
      findWords(what).find((words) => {
        const owner = ownerOf(words);
        return owner && isInSight(words, owner);
      });
    if (!place || (element && !isInSight(element, element))) return null;
    const rect = place.getBoundingClientRect();
    return { getBoundingClientRect: () => rect };
  }

  #prepare(mark: Mark) {
    const { shape, on, near, from, text = "", paths = [] } = mark;
    if (!SHAPES.includes(shape))
      throw new Problem(`${shape} is not one of the shapes.`);
    const words = text.trim().slice(0, MAX_WORDS);
    if (shape === "note" && !words) throw new Problem("A note needs text.");
    const isPicture = shape === "picture";
    if (isPicture && (!paths.length || !paths.every((path) => PATH.test(path))))
      throw new Problem(
        "A picture needs paths: SVG path data, like M10 50L90 50.",
      );
    if (!on && !FREE.includes(shape))
      throw new Problem(
        `Say what the ${shape} goes on. To draw something of your own, use one picture.`,
      );

    // A note needs no exact place, so words next to it are enough.
    const mentions = !on && near ? findWords(near) : [];
    const beside = mentions.find(isWhole) ?? mentions[0];
    const [place, owner] = on
      ? this.#find(on, near)
      : beside
        ? [beside, ownerOf(beside)]
        : [spotOf(mark.at), null];
    return {
      id: this.#next++,
      shape,
      colour: colourOf(mark.colour),
      place,
      owner,
      from: from ? this.#find(from)[0] : null,
      text: words,
      paths: isPicture ? paths.slice(0, MAX_PATHS) : [],
    } satisfies Drawing;
  }

  /** A control by its reference, or else words on the page. */
  #find(what: string, near?: string): [Place, Element | null] {
    const element = this.page.resolve(what)?.element;
    if (element) return [element, element];

    const found = findWords(what);
    if (!found.length)
      throw new Problem(
        `${JSON.stringify(what)} is not on the screen. Use the exact words from it, or a control's reference.`,
      );
    // "Sleep" means the question called that before a sentence about sleep.
    const whole = found.filter(isWhole);
    const [only, another] = whole.length ? whole : found;
    if (!another) return [only, ownerOf(only)];

    const beside = near ? findWords(near) : [];
    if (!beside.length)
      throw new Problem(
        `${JSON.stringify(what)} is on the screen ${found.length} times. Add near, with words right beside the one you mean.`,
      );
    const far = (place: Range) =>
      Math.min(...beside.map((other) => distance(place, other)));
    const closest = found.reduce((a, b) => (far(b) < far(a) ? b : a));
    return [closest, ownerOf(closest)];
  }
}
