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
  /**
   * How it is filled when it is not a list to add names to: with the buttons
   * and fields it has on the screen, or by fill_form in a way of its own.
   */
  by?: "screen" | "form";
  /** Without this there is no entry. */
  needs: string;
  /** Everything else that has a place in it. Never asked for. */
  takes?: string;
  /** The fields of its row that go in together with its name. */
  rest?: string;
}

const SINCE = "A new entry says it began today, unless you give since with it.";
const CONDITION =
  "Severity (Mild, Moderate or Severe), Status (Active, Resolved, Inactive, Recurrence, Relapse or Remission) and Verification (Confirmed, Unconfirmed, Provisional or Differential)";

/** What an entry is made of, for the kinds that are lists of records. */
const ENTRIES: Record<string, Need> = {
  symptom: {
    needs: "a complaint the patient has. Never one they say they do not have",
    takes: `since when, how severe, and whether it is over. ${SINCE}`,
    rest: CONDITION,
  },
  diagnosis: {
    needs: "which diagnosis",
    takes: `since when, how severe, and whether it is certain. ${SINCE}`,
    rest: CONDITION,
  },
  allergy_intolerance: {
    needs: "what they react to",
    takes:
      "how serious it is (low for a mild or moderate reaction, high for a severe one or anaphylaxis), how certain, and when it last happened",
  },
  medication_statement: {
    needs: "only the name of a medicine the patient already takes",
    takes:
      "the strength, how they take it, since when, why, until when, only if they have stopped, and who told it, which is the patient unless they said otherwise",
    rest: "Dosage Instructions, Reason and Note",
  },
  medication_request: {
    needs:
      "only the name of a medicine the clinician prescribes. Add it without a dose or how often when they did not say them: CARE shows what is missing when they save. Never ask for it, and never fill in the usual one",
    takes:
      "the strength, the dose, how often, for how long, the route, the body site, what it is for when it is taken as needed, and instructions like with food",
    rest: "Dosage, Frequency, Duration and Note",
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
    by: "form",
    needs:
      "a day, and only when they ask to book one. The first value is that day, YYYY-MM-DD. When they leave the day open, like next week, it is the period, like 2026-01-05/2026-01-11. A free slot in it is found for you, so do not open the calendar",
    takes:
      "the time as the second value, HH:MM or morning, afternoon or evening. Whom, which place or which service it is with, as with: without one it is with the clinician. The reason, as the note",
  },
  encounter: {
    by: "screen",
    needs: "what about this visit they want changed, like its status",
  },
  charge_item: { needs: "what to charge for, and how many" },
  time_of_death: {
    by: "screen",
    needs: "the exact date and time, and only when they state it",
  },
};

export const isMedicine = (kind = "") => kind.startsWith("medication_");

/** Whether names can be added to it, as fill_form does. */
export const isList = (kind = "") => !ENTRIES[kind]?.by;

const entryOf = ({ needs, takes, rest }: Need) =>
  [needs, takes && `If said: ${takes}`, rest && `As rest: ${rest}`]
    .filter(Boolean)
    .join(". ");

/** CARE's shorthand, and what it stands for. */
const HOW_OFTEN =
  'Dosage is how much is taken each time, with its unit, like "2 tablets" or "0.5 tablets". The units are tablets, gram, milligram, microgram, milliliter, drop, international unit and count. Give it whenever they said it, also when it is 1, because not every row starts with that. CARE writes one tablet as "1 tablets", which is right. Never put a dose in a note. A duration goes in like "5 days". How often is one of "1-0-0 (Morning only)", "0-0-1 (Night only)", "1-0-1 (Twice a day)", "1-1-1 (Thrice a day)", "1-1-1-1 (Four times a day)", "Q8H (Every 8 hours)" and the like. When you change it in a row, fill in the duration again after it, because it resets that. Text in an empty box is only an example. With several medicines, add them all. At the end, compare each row with what they said.';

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
  const filledBy = (by?: Need["by"]) =>
    list(
      ENTRIES,
      new Set([...records].filter((kind) => ENTRIES[kind]?.by === by)),
      entryOf,
    );
  const added = filledBy();
  const inForm = filledBy("form");
  const onScreen = filledBy("screen");
  return [
    "Fill in only what the clinician said. What they did not mention stays as it is.",
    "Only a question marked required has to have an answer before the form can be saved. Leave the others empty without a word, and never ask for them.",
    ...list(ANSWERS, kinds, String),
    '- note: what else they said about that very answer, like when, how bad or why. Never what belongs to another question, or what you did. When they gave a word like "normal" instead of a number, give the note with no values.',
    DATED.some((kind) => kinds.has(kind)) &&
      'Work out dates like "three days ago" or "next Tuesday" from today. The last Tuesday is the one before today, also on a Tuesday. If only a month or a year was said, use its first day and put their words in a note. A day in the future is only for something planned.',
    added.length + inForm.length + onScreen.length > 0 &&
      "Some questions are records. What each kind needs comes first. Ask for that when it was not said, and for nothing else.",
    added.length > 0 &&
      "These are lists. Give fill_form the names of the new entries as values: only the name, like Breathlessness, without when or how, but a medicine with the strength they said, like Paracetamol 500 mg. What else they said about it goes in the same call, as rest: the fields of its row. A new row starts with CARE's own values, so leave out every field they did not speak about: never guess how severe or how certain something is. When they say more later about one that is in the list, or change it, give its full name as it is there, with only that as rest. Only what has no place there goes in on the screen afterwards, all of it in one fill:",
    ...added,
    inForm.length > 0 && "These go in with fill_form, all at once:",
    ...inForm,
    onScreen.length > 0 &&
      "These are filled with press and fill, never with fill_form:",
    ...onScreen,
    [...records].some(isMedicine) && HOW_OFTEN,
  ]
    .filter(Boolean)
    .join("\n");
}
