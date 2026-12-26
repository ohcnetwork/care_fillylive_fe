/** What a line of an answer is, which decides how it looks. */
export const LOOKS = ["text", "point", "attention", "row"] as const;

export interface Line {
  look: (typeof LOOKS)[number];
  text: string;
  /** What belongs to the name in a row: an age, a time, a status. */
  details: string[];
}

/** A written answer. What is between ** and ** in it stands out. */
export interface Answer {
  title: string;
  lines: Line[];
}

/** What the model asks for. */
export interface Writing {
  title?: string;
  lines?: Partial<Line>[];
  /** What the answer is about, as words from the page or a reference. */
  near?: string;
  /** Any CSS colour. */
  colour?: string;
}

/** What the model is told once its answer is on the screen. */
export const WRITTEN = "Written, and they can see it.";

const MAX_LINES = 8;
const MAX_LETTERS = 300;

const cut = (text: unknown) =>
  String(text ?? "")
    .trim()
    .slice(0, MAX_LETTERS);

/** Whether it asks them something, which is said and not written. */
export const isQuestion = ({ title, lines }: Answer) =>
  [title, ...lines.map(({ text }) => text)].some((text) =>
    /[?？]\W*$/.test(text),
  );

/** The answer without what is empty or too much. Null if nothing is left. */
export function answerOf({ title, lines }: Writing): Answer | null {
  const answer = {
    title: cut(title),
    lines: (lines ?? [])
      .map(({ look, text, details }) => ({
        look: LOOKS.find((one) => one === look) ?? "text",
        text: cut(text),
        details: (details ?? []).map(cut).filter(Boolean),
      }))
      .filter(({ text }) => text)
      .slice(0, MAX_LINES),
  };
  return answer.title || answer.lines.length ? answer : null;
}

/** All that it says, on one line. */
export function wordsOf(writing: Writing) {
  const { title = "", lines = [] } = answerOf(writing) ?? {};
  return [
    title,
    ...lines.map(({ text, details }) => [text, ...details].join(", ")),
  ]
    .filter(Boolean)
    .join("; ")
    .replaceAll("**", "");
}
