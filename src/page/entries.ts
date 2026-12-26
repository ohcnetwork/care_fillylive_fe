import { simplify } from "@/lib/text";
import { adderIn } from "@/page/questions";

/*
 * Entries in the lists of a clinical form, like symptoms and medicines, by the
 * name CARE shows for them.
 */

export const wordsOf = (text: string): string[] =>
  simplify(text).match(/\d+(?:\.\d+)?|\p{L}[\p{L}\p{M}]*/gu) ?? [];
export const isNumber = (word: string) => /^\d/.test(word);

/** Words that only write out what was said. "Extended" makes it another one. */
const ONLY_WRITES_OUT =
  /^(?:oral|conventional|release|film|coated|tablets?|tab|capsules?|cap|syrup|suspension|solution|panel|test)$/;

/** The words in a name that make it something else than what was said. */
export const addedTo = (said: string[], name: string) =>
  wordsOf(name).filter(
    (word) => !said.includes(word) && !ONLY_WRITES_OUT.test(word),
  );

export function startsWith(name: string, said: string[]) {
  const words = wordsOf(name);
  return said.every((word, i) => words[i] === word);
}

/** The one of these that is what they said: "Paracetamol 500 mg" is a tablet. */
export function sameAs(names: string[], wanted: string) {
  const exact = names.find((name) => simplify(name) === simplify(wanted));
  if (exact) return exact;
  const said = wordsOf(wanted);
  if (!said.some(isNumber)) return;
  const same = names.filter(
    (name) => startsWith(name, said) && !addedTo(said, name).length,
  );
  return same.length === 1 ? same[0] : undefined;
}

/**
 * How CARE shows a row that does not count any more: entered in error, stopped
 * or resolved. The same can be added again.
 */
const NOT_VALID = ".opacity-40, .line-through";

/** An entry in a list of the form, as CARE keeps it. */
export interface Listed {
  name: string;
  /** Entered in error, which is not always shown until it is saved. */
  isVoid: boolean;
}

const called = (entries: Listed[], name: string) =>
  entries.filter((one) => simplify(one.name) === simplify(name));

/** Where a list shows this name. Some lists number them: "1. Cough". */
const shownIn = (list: Element, name: string) =>
  [...list.querySelectorAll("*")].filter(
    (one) =>
      !one.childElementCount &&
      !one.closest("label") &&
      simplify((one.textContent ?? "").replace(/^\d+\. /, "")) ===
        simplify(name),
  );

const isValid = (one: Element) => !one.closest(NOT_VALID);

export function hasEntry(list: Element, name: string, entries: Listed[] = []) {
  const same = called(entries, name);
  const isVoid = same.length > 0 && same.every((one) => one.isVoid);
  return !isVoid && shownIn(list, name).some(isValid);
}

/** The same entry twice is a mistake, so this is told instead. */
export const inListAlready = (name: string) =>
  `${JSON.stringify(name)} is in the list already, so it was not added again. What else they said about it goes in with fill_form: that name, with rest.`;

/**
 * The row of an entry: all around its name that no other entry is in. Null
 * when two are called the same, or when it does not count.
 */
export function rowOfEntry(list: HTMLElement, name: string, entries: Listed[]) {
  if (called(entries, name).some(({ isVoid }) => isVoid)) return null;
  const [entry, ...same] = shownIn(list, name).filter(isValid);
  if (!entry || same.length) return null;
  const others = [
    adderIn(list),
    ...[name, ...entries.map((one) => one.name)].flatMap((one) =>
      shownIn(list, one),
    ),
  ].filter((one) => one && one !== entry);
  let row = entry;
  for (
    let around = row.parentElement;
    around && around !== list && !others.some((one) => around!.contains(one));
    around = around.parentElement
  )
    row = around;
  return row;
}
