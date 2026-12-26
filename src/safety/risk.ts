import type { i18n } from "i18next";

import { tidy, wordsIn } from "@/page/names";
import type { Control } from "@/page/page";
import { inEnglish } from "@/safety/labels";

/**
 * free:  Filly may press it at once. If CARE then tries to save something,
 *        writes.ts still holds that for a yes.
 * ask:   its label says it changes a record, so the clinician says yes first.
 * yours: hard to take back, so Filly shows the button and the clinician presses.
 */
export type Risk = "free" | "ask" | "yours";

const words = (list: string) => new RegExp(`\\b(?:${list})\\b`, "i");

/** "Show entered in error" only looks. */
const LOOKS = /^(?:show|hide|view|see)\b/i;

const YOURS = [
  words("delete|discontinue|deceased|death|terminate|revoke|merge|refund"),
  words("discharge(?! summar)|entered in error|reset password|deactivate"),
  words("sign(?! in| up)|e-?sign|log ?out"),
  words(
    "cancel (?:the |this )?(?:encounter|visit|appointment|booking|token|prescription|medication|order|request|invoice|bill|payment|admission|session|schedule)s?",
  ),
];

const COMMITS = [
  words("save|submit|confirm|send|share|approve|reject|accept|yes"),
  words("complete|finish|finali[sz]e|publish|mark|verify|release|register"),
  words("stop|pause|resume|restart|activate|enable|disable"),
  words("move|remove|archive|restore|discard|replace"),
];

/** On a page these open a form or a dialog. In there, they finish it. */
const FINISHES = [
  words("create|update|ok|done|proceed|record|issue|generate|import|upload"),
  words("book|schedule|reschedule|assign|unassign|admit|transfer|check[- ]?in"),
  words("dispense|administer|give|prescribe|order|request|receive|collect"),
  words("(?:start|end)(?! date| time)|hold|link|unlink|sync|close encounter"),
];
/** Everyday steps, which may go ahead by themselves after a countdown. */
const EVERYDAY =
  /\b(?:save|submit|create|update|add|register|book|discard|resume)\b/gi;

const PAYS = words("pay|(?:make|record|add) payment");

/** It only opens or closes the part of the page below it. */
const FOLDS = "[aria-expanded]:not([aria-haspopup])";

/** What CARE itself warns about: red buttons, and going ahead in a warning. */
const WARNED =
  "[data-variant^=destructive], [role=alertdialog] button:not([data-slot=alert-dialog-cancel])";

const DIALOG =
  "[role=alertdialog], [role=dialog]:not([data-slot=popover-content])";

/**
 * What a button does, if a countdown is enough for it: "Save Changes" gives
 * ["save"]. Nothing for "Save and complete", a red button, or one that can't be
 * placed.
 */
export function everydayVerbs(
  { element, name }: Pick<Control, "element" | "name">,
  i18n: i18n,
) {
  const labels = inEnglish(i18n, name);
  const verbs = labels.map(
    (label) => label.toLowerCase().match(EVERYDAY) ?? [],
  );
  const others = labels.map((label) => label.replace(EVERYDAY, ""));
  const isEveryday =
    verbs.every((found) => found.length > 0) &&
    !any([...COMMITS, ...FINISHES], others) &&
    !element.matches(WARNED);
  return isEveryday ? verbs.flat() : [];
}

const any = (patterns: RegExp[], labels: string[]) =>
  labels.some((label) => patterns.some((pattern) => pattern.test(label)));

/** What a dialog says it is about, in its title and description. */
const subjectOf = (dialog: Element) =>
  ["aria-labelledby", "aria-describedby"]
    .flatMap((name) => dialog.getAttribute(name)?.split(/\s+/) ?? [])
    .map((id) => document.getElementById(id))
    .map((element) => (element ? tidy(wordsIn(element), 300) : ""))
    .filter(Boolean);

const submits = (element: Element) =>
  (element instanceof HTMLButtonElement ||
    element instanceof HTMLInputElement) &&
  element.type === "submit" &&
  element.form !== null;

/**
 * Opened from a question of a form, like CARE's slot picker. All it does is give
 * an answer back to the form, which is saved by the form's own button.
 */
const isForAnswer = ({ id }: Element) =>
  !!id &&
  !!document.querySelector(
    `[data-question-id] [aria-controls="${CSS.escape(id)}"]`,
  );

export function riskOf(
  { element, role, name }: Pick<Control, "element" | "role" | "name">,
  i18n: i18n,
): Risk {
  if (role !== "button" && role !== "menuitem") return "free";
  if (!name) return "ask";

  const labels = inEnglish(i18n, name);
  if (labels.length && labels.every((label) => LOOKS.test(label)))
    return "free";
  if (any(YOURS, labels)) return "yours";
  if (element.matches(FOLDS) && !submits(element)) return "free";

  const dialog = element.closest(DIALOG);
  const finishes = dialog !== null || element.closest("form") !== null;
  if (finishes && any([PAYS], labels)) return "yours";

  const commits =
    !labels.length ||
    submits(element) ||
    element.matches(WARNED) ||
    any(finishes ? [...COMMITS, ...FINISHES] : COMMITS, labels);
  if (!commits) return "free";
  // "Confirm" does whatever its dialog says it does.
  const subject = dialog
    ? subjectOf(dialog).flatMap((text) => inEnglish(i18n, text))
    : [];
  if (any(YOURS, subject)) return "yours";
  return dialog && isForAnswer(dialog) && !element.matches(WARNED)
    ? "free"
    : "ask";
}
