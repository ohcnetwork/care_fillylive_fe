import { TAKEN_OVER, throwIfInterrupted, until, wait } from "@/lib/abort";
import { Problem } from "@/lib/problem";
import { mentions, simplify } from "@/lib/text";
import {
  isAmount,
  isDateBox,
  isDateButton,
  isDisabled,
  isField,
  isOn,
  isSecret,
  openerAround,
  roleOf,
  unitIn,
  valueOf,
} from "@/page/controls";
import {
  type Listed,
  addedTo,
  hasEntry,
  inListAlready,
  isNumber,
  startsWith,
  wordsOf,
} from "@/page/entries";
import { isPartOfPage, isVisible, nameOf, tidy, wordsIn } from "@/page/names";
import { openAdder } from "@/page/questions";

/*
 * Moves a person would make with a mouse and keyboard. Only safety/gate may
 * import this file; the linter enforces it.
 */

function checkUsable(element: Element) {
  if (isDisabled(element))
    throw new Problem(`${nameOf(element) || "That control"} is disabled.`);
}

/** On a field this shows CARE's own focus style, as it does for the keyboard. */
export const focusOn = (element: HTMLElement) =>
  element.focus({ preventScroll: true, focusVisible: isField(element) });

/** A list gives the focus back to its field without the style, so ask again. */
export function showFocus(element: HTMLElement) {
  if (element.matches(":focus:not(:focus-visible)")) element.blur();
  focusOn(element);
}

/** Presses the mouse button down, and returns how to let it go. */
export function pressDown(element: HTMLElement) {
  checkUsable(element);
  const { left, top, width, height } = element.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: left + width / 2,
    clientY: top + height / 2,
  };
  const pointer = {
    ...at,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
  };
  const send = (type: string, buttons: number) =>
    element.dispatchEvent(
      type.startsWith("pointer")
        ? new PointerEvent(type, { ...pointer, buttons })
        : new MouseEvent(type, { ...at, buttons, detail: 1 }),
    );

  send("pointerover", 0);
  send("mouseover", 0);
  send("pointermove", 0);
  send("mousemove", 0);
  send("pointerdown", 1);
  if (send("mousedown", 1)) focusOn(element);
  return () => {
    send("pointerup", 0);
    send("mouseup", 0);
    send("click", 0);
  };
}

/** The whole gesture, because CARE's menus and lists listen to its parts. */
export const click = (element: HTMLElement) => pressDown(element)();

export function type(element: Element, text: string) {
  checkUsable(element);
  if (isSecret(element))
    throw new Problem("Passwords and codes are typed by the clinician.");
  focusOn(element as HTMLElement);

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    if (element.readOnly) throw new Problem(`${nameOf(element)} is read-only.`);
    // React tracks its own copy of the value and ignores a plain assignment.
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      text,
    );
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text,
      }),
    );
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  // Rich text editors keep their own document and only follow real edits.
  const selection = window.getSelection();
  selection?.selectAllChildren(element);
  document.execCommand("insertText", false, text);
}

/** The name of a symptom and the like, without the synonym CARE adds to it. */
function mainName(option: Element) {
  const [first] = (option.getAttribute("aria-labelledby") ?? "").split(" ");
  return document.getElementById(first)?.textContent ?? "";
}

/** What an entry is called once it is in a list, however long that is. */
const entryName = (option: Element) =>
  mainName(option) || tidy(wordsIn(option), 400);

/**
 * The option called exactly that. One that is only similar is never taken:
 * the model is shown the list instead, and says which one it means.
 */
function pick(options: Element[], wanted: string) {
  const same = options.filter((option) =>
    [nameOf(option), mainName(option)].map(simplify).includes(simplify(wanted)),
  );
  return same.length === 1 ? (same[0] as HTMLElement) : null;
}

function hasWordsOf(option: Element, wanted: string) {
  const words = wordsOf(nameOf(option));
  return wordsOf(wanted).every((word) => words.includes(word));
}

const IS_STRENGTH =
  /^(?:\d+(?:\.\d+)?|mg|milligrams?|mcg|micrograms?|g|grams?|ml|units?|iu)$/;

/**
 * For a new entry in a list: the one that is what they said and only adds how
 * CARE writes it, like "tablet" after a name and a strength, or "Complete blood
 * count" before (CBC). Any other word or number makes it something else, which
 * is for the model to look at first. Only the hospital's own products are all
 * there to compare, so a name alone can be the only one with that name, whatever
 * its strength.
 */
function onlyFit(options: Element[], wanted: string, areProducts = false) {
  const said = wordsOf(wanted);
  if (!said.length) return null;
  const isOnly = options.length === 1;
  const isNameAlone = areProducts && !said.some(isNumber);
  const startsWithIt = (option: Element) => startsWith(entryName(option), said);
  // Also an inhaler next to a tablet makes two.
  if (isNameAlone && options.filter(startsWithIt).length !== 1) return null;
  const adds = (text: string) =>
    addedTo(said, text).filter(
      (word) => !(isNameAlone && IS_STRENGTH.test(word)),
    );
  const fits = options.filter((option) => {
    const name = entryName(option);
    const [, short = "", after = ""] = /\(([^()]+)\)(.*)$/.exec(name) ?? [];
    if (String(wordsOf(short)) === String(said)) return !adds(after).length;
    const isSaid = isOnly
      ? hasWordsOf(option, wanted)
      : (isNameAlone || said.some(isNumber)) && startsWithIt(option);
    return isSaid && !adds(name).length;
  });
  return fits.length === 1 ? (fits[0] as HTMLElement) : null;
}

/** Whether the list that this box adds to has an entry called that. */
export function isListed(adder: Element | undefined, name: string) {
  const list = adder?.closest("[data-question-id]");
  return !!list && hasEntry(list, name);
}

/** The same entry twice is a mistake, and with a medicine a dangerous one. */
export function checkNew(option: Element, entries?: Listed[]) {
  const name = entryName(option);
  const list = openAdder()?.closest("[data-question-id]");
  if (list && hasEntry(list, name, entries))
    throw new Problem(inListAlready(name));
}

const visible = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).filter(
    (element) => isPartOfPage(element) && isVisible(element),
  );

const SEARCH_BOX = "input[role=combobox], [cmdk-input]";
/** A plain input is a search box too, if it appeared with the list. */
const NEW_SEARCH_BOX = `${SEARCH_BOX}, [role=dialog] input`;
const TAB = "[role=dialog] [role=tab]";
/** How long a list stays the same before its search counts as finished. */
const SEARCHED_MS = 800;
/** The same once CARE has loaded something for it, which is only to be drawn. */
const DRAWN_MS = 100;
const SEARCH_LIMIT_MS = 8_000;

/** Returns what it chose. */
async function choose(
  element: HTMLElement,
  wanted: string,
  { signal, isLoading, isEntry, entries }: How,
) {
  checkUsable(element);

  if (element instanceof HTMLSelectElement) {
    const option = pick(Array.from(element.options), wanted);
    if (!option) throw noOption(Array.from(element.options, nameOf), wanted);
    element.value = (option as HTMLOptionElement).value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return nameOf(option);
  }

  const typesInPlace = element instanceof HTMLInputElement;
  const wasOpen = element.getAttribute("aria-expanded") === "true";
  const before = new Set(
    wasOpen ? [] : visible(`[role=option], ${TAB}, ${NEW_SEARCH_BOX}`),
  );
  const fresh = (selector: string) =>
    visible(selector).filter((item) => !before.has(item));
  const searchBox = () => fresh(wasOpen ? SEARCH_BOX : NEW_SEARCH_BOX)[0];
  const options = () =>
    fresh("[role=option]").filter((option) => !isDisabled(option));

  if (typesInPlace) type(element, wanted);
  else if (!wasOpen) click(element);

  /** Leaves what it found in the list, and returns the one called that. */
  const search = async () => {
    const box = typesInPlace ? element : searchBox();
    if (!box) return null;
    if (!typesInPlace) type(box, wanted);
    // What was there before the search is gone after this.
    await wait(0, signal);
    const searched = hasSettled(options, isLoading);
    let same: Element | null = null;
    await until(
      () => (same = pick(options(), wanted)) || searched(),
      SEARCH_LIMIT_MS,
      signal,
    );
    throwIfInterrupted(signal);
    return same as Element | null;
  };

  // Short lists are there at once; searchable ones may start out empty.
  await until(() => options().length > 0 || searchBox(), 2_000, signal);
  try {
    // Before a search, CARE's products show the groups they are in.
    let option =
      isEntry && searchBox()
        ? null
        : (pick(options(), wanted) as Element | null);
    const like: string[] = [];
    const others: string[] = [];
    // A medicine is a product the hospital has, or else one from the full list
    // under the second tab.
    const tabs = isEntry && !wasOpen ? fresh(TAB) : [];
    for (const tab of tabs.length ? tabs : [null]) {
      if (option) break;
      if (tab) await openTab(tab as HTMLElement, searchBox, signal);
      option = await search();
      if (isEntry && !like.length)
        option ??= onlyFit(options(), wanted, !!tab && tab === tabs[0]);
      const isLike = (one: Element) => hasWordsOf(one, wanted);
      like.push(...options().filter(isLike).map(nameOf));
      others.push(...options().map(nameOf));
    }
    throwIfInterrupted(signal);
    if (!option)
      throw noOption(isEntry && like.length ? like : others, wanted, isEntry);
    checkNew(option, entries);
    click(option as HTMLElement);
    return entryName(option);
  } catch (error) {
    // The next try starts with the name again, so nothing has to stay open.
    if (isEntry)
      pressEscape(
        searchBox() ?? (options().length ? element : undefined),
        signal,
      );
    throw error;
  }
}

/** Every tab has a search box of its own. */
async function openTab(
  tab: HTMLElement,
  searchBox: () => Element | undefined,
  signal: AbortSignal,
) {
  if (tab.getAttribute("aria-selected") === "true") return;
  const old = searchBox();
  click(tab);
  await until(() => searchBox() !== old && searchBox(), 1_000, signal);
}

/** What CARE calls the units that are mostly said or written like this. */
const UNITS: Record<string, string> = {
  tab: "tablets",
  g: "gram",
  gm: "gram",
  mg: "milligram",
  mcg: "microgram",
  ug: "microgram",
  µg: "microgram",
  ml: "milliliter",
  millilitre: "milliliter",
  iu: "international unit",
};

/** CARE writes "tablet" next to a 1, and "tablets" in the list. */
function unitCalled(text: string) {
  const single = simplify(text).replace(/\.$|s$/, "");
  return (UNITS[single] ?? single).replace(/s$/, "");
}

/** Types a number, and picks its unit: the one it has unless they said another. */
async function enterAmount(
  element: HTMLInputElement,
  wanted: string,
  signal: AbortSignal,
) {
  // Not "1/2", "1-2" or "1,5", which would go in as something else.
  const [, amount, unit = ""] =
    /^(\d+(?:\.\d+)?)\s*(\p{L}[\p{L}\p{M} .]*)?$/u.exec(wanted.trim()) ?? [];
  if (!amount)
    throw new Problem(
      `${nameOf(element)} takes one number with its unit, like "0.5 ${unitIn(element) || "tablets"}". It was left as it is.`,
    );
  const before = element.value;
  // The list only opens when the text changes. This is still the same number.
  if (before === amount)
    type(element, amount.includes(".") ? `${amount}0` : `${amount}.0`);
  type(element, amount);
  const options = () => visible("[role=option]");
  await until(() => options().length > 0, 1_000, signal);
  const option = options().find((one) =>
    unit
      ? unitCalled(nameOf(one).replace(amount, "")) === unitCalled(unit)
      : one.matches("[aria-selected=true]"),
  );
  if (!option || signal.aborted) {
    // CARE already took the number, with a unit that nobody said.
    const units = options().map(nameOf);
    type(element, before);
    await wait(0);
    if (options().length) pressEscape(element, signal);
    throwIfInterrupted(signal);
    throw new Problem(
      `${nameOf(element)} has no such unit, so it was left as it is.${units.length ? ` It takes: ${units.join("; ")}.` : ""}`,
    );
  }
  click(option as HTMLElement);
  return nameOf(option);
}

const TREE_SEARCH = "[role=combobox][aria-haspopup=tree]";

const isTicked = (entry: Element) =>
  entry.getAttribute("aria-checked") === "true";

/** Ticks one entry in the tree that a button opens, and closes it again. */
async function tickInTree(
  button: HTMLElement,
  wanted: string,
  { signal, isLoading }: How,
) {
  if (button.getAttribute("aria-expanded") !== "true") click(button);
  const search = await until(() => visible(TREE_SEARCH)[0], 2_000, signal);
  throwIfInterrupted(signal);
  if (!search) throw new Problem(`${nameOf(button)} did not open.`);
  try {
    return await tick(search, wanted, { signal, isLoading });
  } finally {
    pressEscape(search, signal);
  }
}

async function tick(
  search: Element,
  wanted: string,
  { signal, isLoading }: How,
) {
  type(search, wanted);
  // Without a tick box it is only a group of them.
  const entries = () => visible("[role=treeitem][aria-checked]");
  const searched = hasSettled(entries, isLoading);
  let entry: HTMLElement | null = null;
  await until(
    () => (entry = pick(entries(), wanted)) || searched(),
    SEARCH_LIMIT_MS,
    signal,
  );
  throwIfInterrupted(signal);
  entry ??= onlyFit(entries(), wanted);
  if (!entry) {
    const names = entries().map(
      (one) => nameOf(one) + (isTicked(one) ? " (in the list already)" : ""),
    );
    throw noOption(names, wanted, true);
  }
  const name = nameOf(entry);
  // Once more would take it out.
  if (isTicked(entry)) throw new Problem(inListAlready(name));
  click(entry.querySelector<HTMLElement>("[role=checkbox]")!);
  const isAdded = () =>
    entries().some((one) => nameOf(one) === name && isTicked(one));
  if (!(await until(isAdded, 1_000, signal)))
    throw new Problem(`CARE did not take ${JSON.stringify(name)}.`);
  return name;
}

/** Tells when these have stopped changing after a search. */
function hasSettled(read: () => Element[], isLoading: () => boolean) {
  let last = "";
  let since = performance.now();
  let hasLoaded = false;
  return () => {
    const names = read().map(nameOf).join("\n");
    const isBusy = isLoading();
    hasLoaded ||= isBusy;
    if (isBusy || names !== last) [last, since] = [names, performance.now()];
    return performance.now() - since > (hasLoaded ? DRAWN_MS : SEARCHED_MS);
  };
}

function noOption(names: string[], wanted: string, isEntry = false) {
  const next = isEntry
    ? "Nothing was added. Give fill_form the exact text of the one that fits, with the rest of what they said about it."
    : "Press the one that fits.";
  return new Problem(
    names.length
      ? `No single option is called ${JSON.stringify(wanted)}. The list has: ${[...new Set(names)].slice(0, 15).join("; ")}. ${next} Ask only if more than one could be what they mean.`
      : `Nothing in the list matches ${JSON.stringify(wanted)}.`,
  );
}

const pressKey = (element: Element, key: string) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

/**
 * Closes a list, from something that is only there while it is open. With no
 * list open CARE takes Escape as Cancel, and leaves the form. A list the
 * clinician took over stays open for them.
 */
function pressEscape(inList: Element | undefined, signal: AbortSignal) {
  if (inList?.isConnected && signal.reason !== TAKEN_OVER)
    pressKey(inList, "Escape");
}

/**
 * A box with choices under it may show what was typed, and forget it again
 * unless one of them is picked.
 */
async function pickBelow(
  element: HTMLElement,
  opener: Element,
  wanted: string,
  signal: AbortSignal,
) {
  const list = () =>
    document.getElementById(opener.getAttribute("aria-controls") ?? "");
  const opened = await until(list, 500, signal);
  throwIfInterrupted(signal);
  if (!opened) return;
  const choices = [...opened.querySelectorAll("button, [role=option]")].filter(
    isVisible,
  );
  // One that was made up from what was typed says so: Use "45 days".
  const close = choices.filter((one) => mentions(nameOf(one), wanted));
  const choice =
    pick(choices, wanted) ?? (close.length === 1 ? close[0] : null);
  if (choice) return click(choice as HTMLElement);

  if (list()) pressEscape(element, signal);
  await until(() => !list(), 500, signal);
  if (valueOf(element) !== wanted) throw noOption(choices.map(nameOf), wanted);
}

/** Types a date and presses Enter. Returns the field that shows it then. */
async function enterDate(box: HTMLElement, date: string, signal: AbortSignal) {
  const opener = document.querySelector<HTMLElement>(
    "[aria-haspopup=dialog][aria-expanded=true]",
  );
  type(box, date.replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$3/$2/$1"));
  await wait(0, signal);
  throwIfInterrupted(signal);
  pressKey(box, "Enter");
  if (!(await until(() => !box.isConnected, 1_000, signal)))
    throw new Problem(
      `CARE did not take ${JSON.stringify(date)} as the date. The box says why.`,
    );
  return opener;
}

async function dateBoxOf(button: HTMLElement, signal: AbortSignal) {
  if (!isDateButton(button)) return;
  if (button.getAttribute("aria-expanded") !== "true") click(button);
  const box = () => visible("input").find(isDateBox) as HTMLElement | undefined;
  return until(box, 1_000, signal);
}

interface How {
  signal: AbortSignal;
  isLoading: () => boolean;
  /** It adds an entry to a list, so the value is what they call that. */
  isEntry?: boolean;
  /** What is in that list. */
  entries?: Listed[];
}

export interface Shown {
  /** Another field, which now shows the value. */
  by?: HTMLElement | null;
  /** What was chosen in a list. */
  chosen?: string;
}

/** Puts a value in any kind of field. */
export async function fill(
  element: HTMLElement,
  value: string,
  how: How,
): Promise<Shown> {
  const { signal, isEntry } = how;
  switch (roleOf(element)) {
    case "textbox": {
      if (isDateBox(element))
        return { by: await enterDate(element, value, signal) };
      type(element, value);
      const opener = openerAround(element);
      if (opener && value) await pickBelow(element, opener, value, signal);
      else {
        // Date and number fields check what was typed when they lose focus.
        element.blur();
        focusOn(element);
      }
      return {};
    }
    case "combobox":
      return {
        chosen: isAmount(element)
          ? await enterAmount(element as HTMLInputElement, value, signal)
          : await choose(element, value, how),
      };
    case "checkbox":
    case "radio":
    case "switch":
      if (value !== "on" && value !== "off")
        throw new Problem(`${nameOf(element)} takes only on or off.`);
      if (isOn(element) !== (value === "on")) click(element);
      return {};
    default: {
      if (isEntry)
        return { by: element, chosen: await tickInTree(element, value, how) };
      const box = await dateBoxOf(element, signal);
      throwIfInterrupted(signal);
      if (box) return { by: await enterDate(box, value, signal) };
      throw new Problem(`${nameOf(element)} is not a field. Press it instead.`);
    }
  }
}
