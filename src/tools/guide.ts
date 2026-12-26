import type { Question } from "@/tools/forms";

/** What an answer has to be. CARE takes these kinds from fill_form. */
const ANSWERS: Record<string, string> = {
  integer:
    "a whole number in the unit shown. If they used another unit, ask instead of converting it",
  decimal:
    "a number in the unit shown. If they used another unit, ask instead of converting it",
  boolean: "true or false, only when they said which. Not mentioned is not no",
  choice:
    "the exact text of an option. Where several are allowed, give all that apply, also the ones already chosen. Without options here, pick it on the screen",
  date: "YYYY-MM-DD",
  dateTime: "YYYY-MM-DDTHH:MM",
  time: "HH:MM on a 24-hour clock",
  string: "short, in clinical words, with nothing added",
  text: "what they said, in clinical words, with nothing added",
};

interface Need {
  /** Not a list to add names to. It has its own buttons and fields. */
  isOnScreen?: boolean;
  /** Without this there is no entry, or CARE does not save it. */
  needs: string;
  /** Everything else that has a place in it. Never asked for. */
  takes?: string;
}

const SINCE = "A new entry says it began today, unless you give since with it.";

/** What an entry is made of, for the kinds that are lists of records. */
const ENTRIES: Record<string, Need> = {
  symptom: {
    needs: "a complaint the patient has. Never one they say they do not have",
    takes: `since when, how severe, and whether it is over. ${SINCE}`,
  },
  diagnosis: {
    needs: "which diagnosis",
    takes: `since when, how severe, and whether it is certain. ${SINCE}`,
  },
  allergy_intolerance: {
    needs: "what they react to",
    takes:
      "how serious it is (low for a mild or moderate reaction, high for a severe one or anaphylaxis), how certain, and when it last happened",
  },
  medication_statement: {
    needs:
      "a medicine the patient already takes, how they take it, and since when",
    takes:
      "the strength, why they take it, until when, only if they have stopped, and who told it, which is the patient unless they said otherwise",
  },
  medication_request: {
    needs:
      "a new prescription, only for a medicine the clinician names, with its strength, the dose and how often. Never fill in the usual one",
    takes:
      "for how long, the route, the body site, what it is for when it is taken as needed, and instructions like with food",
  },
  service_request: {
    needs: "a test or an examination they order",
    takes:
      "how urgent (urgent, as soon as possible and stat are three different ones; it is routine unless they said so), which body part, and what the patient has to do before it",
  },
  procedure: {
    needs: "what was or will be done",
    takes: "when, and on which body part",
  },
  appointment: {
    isOnScreen: true,
    needs:
      "a day, and only when they ask to book one. It is with whoever CARE has filled in, which is the clinician, unless they name someone else, a place or a service: then choose that kind first. Press the slot button, the day, the slot and Submit in there, which only puts it in the form",
    takes:
      "a time, and the reason, which goes in its own box. When the day is left open, like next week, take the first one in it that has free slots. CARE then picks the first slot, marked selected: without a time keep that one. With a time take the nearest that is free, and only when it is another one, tell them",
  },
  encounter: {
    isOnScreen: true,
    needs: "what about this visit they want changed, like its status",
  },
  charge_item: { needs: "what to charge for, and how many" },
  time_of_death: {
    isOnScreen: true,
    needs: "the exact date and time, and only when they state it",
  },
};

/** Whether names can be added to it, as fill_form does. */
export const isList = (kind = "") => !ENTRIES[kind]?.isOnScreen;

const entryOf = ({ needs, takes }: Need) =>
  takes ? `${needs}. If said: ${takes}` : needs;

/** CARE's shorthand, and what it stands for. */
const HOW_OFTEN =
  'A new row starts with a dose of 1 in the right unit. Leave it if that is what they said. For another dose fill in the number, and press the choice with that same unit. A duration goes in like "5 days". How often is one of "1-0-0 (Morning only)", "0-0-1 (Night only)", "1-0-1 (Twice a day)", "1-1-1 (Thrice a day)", "1-1-1-1 (Four times a day)", "Q8H (Every 8 hours)" and the like. Fill it before the duration, which it resets. Text in an empty box is only an example. With several medicines, finish one row before you add the next, and add them all. At the end, compare each row with what they said.';

const DATED = ["date", "dateTime", "structured"];

/** How to fill a form with these questions in it. */
export function rules(questions: Question[]) {
  const kinds = new Set(questions.map(({ type }) => type));
  const records = new Set(
    questions.map(({ structured_type }) => structured_type ?? ""),
  );
  const list = <T>(
    all: Record<string, T>,
    used: Set<string>,
    print: (one: T) => string,
  ) =>
    Object.entries(all)
      .filter(([kind]) => used.has(kind))
      .map(([kind, one]) => `- ${kind}: ${print(one)}`);
  const lists = new Set([...records].filter(isList));
  const others = new Set([...records].filter((kind) => !isList(kind)));
  const added = list(ENTRIES, lists, entryOf);
  const onScreen = list(ENTRIES, others, entryOf);
  return [
    "Fill in only what the clinician said. What they did not mention stays as it is.",
    "Only a question marked required has to have an answer before the form can be saved. Leave the others empty without a word, and never ask for them.",
    ...list(ANSWERS, kinds, String),
    '- note: what else they said about that very answer, like when, how bad or why. Never what belongs to another question, or what you did. When they gave a word like "normal" instead of a number, give the note with no values.',
    DATED.some((kind) => kinds.has(kind)) &&
      'Work out dates like "three days ago" or "next Tuesday" from today. The last Tuesday is the one before today, also on a Tuesday. If only a month or a year was said, use its first day and put their words in a note. A day in the future is only for something planned.',
    added.length + onScreen.length > 0 &&
      "Some questions are records. What each kind needs comes first. Ask for that when it was not said, and for nothing else.",
    added.length > 0 &&
      "These are lists. Give fill_form the names of the new entries as values: only the name, like Breathlessness, without when or how. Each gets a row of its own on the screen, where you then fill in the rest with fill:",
    ...added,
    onScreen.length > 0 &&
      "These are filled with press and fill, never with fill_form:",
    ...onScreen,
    [...records].some((kind) => kind.startsWith("medication_")) && HOW_OFTEN,
  ]
    .filter(Boolean)
    .join("\n");
}
