import { EMPTY, labelOf, shownValue, tidy, wordsIn } from "@/page/names";

export type Role =
  | "button"
  | "link"
  | "tab"
  | "menuitem"
  | "option"
  | "textbox"
  | "combobox"
  | "checkbox"
  | "radio"
  | "switch";

export const CONTROLS = [
  "a[href]",
  "button",
  "input:not([type=hidden], [type=file])",
  "textarea",
  "select",
  "summary",
  "[role=button]",
  "[role=link]",
  "[role=tab]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=menuitemradio]",
  "[role=option]",
  "[role=combobox]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
  "[role=textbox]",
].join(", ");

/** Whether a click there does something. Not all that does is a control. */
export const isUsable = (element: Element) =>
  !!element.closest(`${CONTROLS}, label`) ||
  getComputedStyle(element).cursor === "pointer";

const ROLES: Record<string, Role> = {
  link: "link",
  tab: "tab",
  menuitem: "menuitem",
  menuitemcheckbox: "menuitem",
  menuitemradio: "menuitem",
  option: "option",
  textbox: "textbox",
  searchbox: "textbox",
  combobox: "combobox",
  checkbox: "checkbox",
  radio: "radio",
  switch: "switch",
};

export function roleOf(element: Element): Role {
  const role = ROLES[element.getAttribute("role") ?? ""];
  if (role) return role;
  if (element instanceof HTMLAnchorElement) return "link";
  if (element instanceof HTMLSelectElement) return "combobox";
  if (element instanceof HTMLTextAreaElement) return "textbox";
  if (element instanceof HTMLInputElement) {
    if (element.type === "checkbox" || element.type === "radio")
      return element.type;
    return ["button", "submit", "reset"].includes(element.type)
      ? "button"
      : "textbox";
  }
  return "button";
}

const secrets = new WeakSet<Element>();

/**
 * Passwords and one-time codes are never read out, sent or filled in. Once
 * seen as one a field stays one, also while "show password" is on.
 */
export function isSecret(element: Element) {
  if (!(element instanceof HTMLInputElement)) return false;
  if (
    element.type === "password" ||
    /password|one-time-code/.test(element.autocomplete) ||
    /passw/i.test(element.name)
  )
    secrets.add(element);
  return secrets.has(element);
}

export function isDisabled(element: Element) {
  return (
    element.matches(":disabled") ||
    element.getAttribute("aria-disabled") === "true"
  );
}

export function isOn(element: Element) {
  if (
    element instanceof HTMLInputElement &&
    ["checkbox", "radio"].includes(element.type)
  )
    return element.checked;
  return element.getAttribute("aria-checked") === "true";
}

/** CARE's box for an amount: a number is typed, and its unit is picked below. */
export const isAmount = (element: Element) =>
  element.matches("input[role=combobox][inputmode=decimal]");

export function unitIn(element: Element) {
  const group = element.closest("[data-slot=input-group]");
  const beside = group?.querySelectorAll("[data-slot=input-group-addon]") ?? [];
  return tidy([...beside].map(wordsIn).join(" "));
}

/** What a field currently shows, or null for something that holds no value. */
export function valueOf(element: Element): string | null {
  if (isSecret(element)) return null;
  switch (roleOf(element)) {
    case "textbox":
      return element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement
        ? element.value
        : (element.textContent ?? "");
    case "combobox": {
      if (element instanceof HTMLInputElement)
        return element.value && isAmount(element)
          ? tidy(`${element.value} ${unitIn(element)}`)
          : element.value;
      if (element instanceof HTMLSelectElement)
        return element.selectedOptions[0]?.textContent ?? "";
      return element.matches(EMPTY) || element.querySelector(EMPTY)
        ? ""
        : tidy(wordsIn(element), 200);
    }
    case "checkbox":
    case "radio":
    case "switch":
      return isOn(element) ? "on" : "off";
    default: {
      // Like the button that opens a calendar, and shows the date.
      const shown = labelOf(element) ? shownValue(element) : undefined;
      if (!shown) return null;
      return element.matches(EMPTY) ? "" : tidy(wordsIn(shown));
    }
  }
}

function errorOf(element: Element) {
  if (element.getAttribute("aria-invalid") !== "true") return "";
  const ids = [
    element.getAttribute("aria-errormessage"),
    ...(element.getAttribute("aria-describedby") ?? "").split(/\s+/),
  ];
  const message = ids
    .map((id) => id && document.getElementById(id)?.textContent)
    .filter(Boolean)
    .at(-1);
  return message ? `invalid: ${tidy(message)}` : "invalid";
}

/** CARE's box for typing a date. It takes the date when Enter is pressed. */
export const isDateBox = (element: Element) =>
  element.matches("[data-date-input]");

const FORMATS: Record<string, string> = {
  date: "YYYY-MM-DD",
  time: "HH:MM",
  month: "YYYY-MM",
  "datetime-local": "YYYY-MM-DDTHH:MM",
};

/** Short facts about an element's state, in the order they are read out. */
export function stateOf(element: Element): string[] {
  const facts = [
    isDisabled(element) && "disabled",
    isDateBox(element)
      ? FORMATS.date
      : element instanceof HTMLInputElement && FORMATS[element.type],
    element.getAttribute("aria-expanded") === "true" && "open",
    (element.getAttribute("aria-selected") === "true" ||
      element.getAttribute("aria-pressed") === "true" ||
      element.getAttribute("aria-current") === "page") &&
      "selected",
    (element.matches(":required") ||
      element.getAttribute("aria-required") === "true") &&
      "required",
    errorOf(element),
  ];
  return facts.filter(
    (fact) => typeof fact === "string" && fact !== "",
  ) as string[];
}

/** Something to fill in or tick. CARE shows where the focus is on these. */
export const isField = (element: Element): element is HTMLElement =>
  element.matches(
    "input, textarea, select, [role=checkbox], [role=radio], [role=switch], [role=combobox]",
  );

/** A button that shows a date, and opens the box to type another in. */
export const isDateButton = (element: Element) =>
  element.matches("[aria-haspopup=dialog]") &&
  roleOf(element) === "button" &&
  valueOf(element) !== null;

const OPENER = "[aria-haspopup][aria-expanded]";

/** What opens the choices under a box to type in, which CARE wraps in it. */
export const openerAround = (element: Element) =>
  element.parentElement?.closest(OPENER) ?? null;

/** That wrapper on its own. It is not one more thing to press. */
export const isAroundField = (element: Element) =>
  element.matches(`${OPENER}:not(button):has(input)`);

export const isTypedIn = (element: Element) =>
  element.matches("input:not([type=checkbox], [type=radio]), textarea");
