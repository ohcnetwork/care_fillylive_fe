import { throwIfInterrupted, until, wait } from "@/lib/abort";
import { Problem } from "@/lib/problem";
import { mentions, simplify } from "@/lib/text";
import {
  isDateBox,
  isDateButton,
  isDisabled,
  isField,
  isOn,
  isSecret,
  openerAround,
  roleOf,
  valueOf,
} from "@/page/controls";
import { isPartOfPage, isVisible, nameOf } from "@/page/names";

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

/** The whole gesture, because CARE's menus and lists listen to its parts. */
export function click(element: HTMLElement) {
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
  send("pointerup", 0);
  send("mouseup", 0);
  send("click", 0);
}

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

const visible = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).filter(
    (element) => isPartOfPage(element) && isVisible(element),
  );

const SEARCH_BOX = "input[role=combobox], [cmdk-input]";
/** A plain input is a search box too, if it appeared with the list. */
const NEW_SEARCH_BOX = `${SEARCH_BOX}, [role=dialog] input`;
/** How long a list stays the same before its search counts as finished. */
const SEARCHED_MS = 800;
const SEARCH_LIMIT_MS = 8_000;

export async function choose(
  element: HTMLElement,
  wanted: string,
  signal: AbortSignal,
  isLoading: () => boolean,
) {
  checkUsable(element);

  if (element instanceof HTMLSelectElement) {
    const option = pick(Array.from(element.options), wanted);
    if (!option) throw noOption(Array.from(element.options), wanted);
    element.value = (option as HTMLOptionElement).value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  const typesInPlace = element instanceof HTMLInputElement;
  const wasOpen = element.getAttribute("aria-expanded") === "true";
  const before = new Set(
    wasOpen ? [] : visible(`[role=option], ${NEW_SEARCH_BOX}`),
  );
  const fresh = (selector: string) =>
    visible(selector).filter((item) => !before.has(item));
  const searchBox = () => fresh(wasOpen ? SEARCH_BOX : NEW_SEARCH_BOX)[0];
  const options = () =>
    fresh("[role=option]").filter((option) => !isDisabled(option));

  if (typesInPlace) type(element, wanted);
  else if (!wasOpen) click(element);

  // Short lists are there at once; searchable ones may start out empty.
  await until(() => options().length > 0 || searchBox(), 2_000, signal);
  let option = pick(options(), wanted);
  if (!option) {
    const search = typesInPlace ? null : searchBox();
    if (search) type(search, wanted);
    if (search || typesInPlace) {
      const searched = hasSettled(() => options().map(nameOf).join("\n"));
      await until(
        () =>
          (option = pick(options(), wanted)) || (searched() && !isLoading()),
        SEARCH_LIMIT_MS,
        signal,
      );
    }
  }
  throwIfInterrupted(signal);
  if (!option) throw noOption(options(), wanted);
  click(option);
}

/** Tells when what `read` returns has stopped changing. */
function hasSettled(read: () => string) {
  let last = "";
  let since = performance.now();
  return () => {
    const now = read();
    if (now !== last) [last, since] = [now, performance.now()];
    return performance.now() - since > SEARCHED_MS;
  };
}

function noOption(options: Element[], wanted: string) {
  const names = options.slice(0, 15).map((option) => nameOf(option));
  return new Problem(
    names.length
      ? `No single option is called ${JSON.stringify(wanted)}. The list has: ${names.join("; ")}. Press the one that fits. Ask only if more than one could be what they mean.`
      : `Nothing in the list matches ${JSON.stringify(wanted)}.`,
  );
}

const pressKey = (element: Element, key: string) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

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

  pressKey(element, "Escape");
  await until(() => !list(), 500, signal);
  if (valueOf(element) !== wanted) throw noOption(choices, wanted);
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

/** Puts a value in any kind of field. Returns another one that now shows it. */
export async function fill(
  element: HTMLElement,
  value: string,
  signal: AbortSignal,
  isLoading: () => boolean,
): Promise<HTMLElement | null | void> {
  switch (roleOf(element)) {
    case "textbox": {
      if (isDateBox(element)) return enterDate(element, value, signal);
      type(element, value);
      const opener = openerAround(element);
      if (opener && value) return pickBelow(element, opener, value, signal);
      // Date and number fields check what was typed when they lose focus.
      element.blur();
      return focusOn(element);
    }
    case "combobox":
      return choose(element, value, signal, isLoading);
    case "checkbox":
    case "radio":
    case "switch":
      if (value !== "on" && value !== "off")
        throw new Problem(`${nameOf(element)} takes only on or off.`);
      if (isOn(element) !== (value === "on")) click(element);
      return;
    default: {
      const box = await dateBoxOf(element, signal);
      throwIfInterrupted(signal);
      if (box) return enterDate(box, value, signal);
      throw new Problem(`${nameOf(element)} is not a field. Press it instead.`);
    }
  }
}
