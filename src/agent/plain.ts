import type { i18n } from "i18next";

import { isDisabled, stateOf } from "@/page/controls";
import type { Control } from "@/page/page";
import { isClearYes } from "@/safety/consent";
import type { Approval } from "@/safety/gate";
import { inEnglish, isOwnLabel } from "@/safety/labels";
import { everydayVerbs } from "@/safety/risk";

/** A tool, and what to call it with. */
export type Step = [name: string, args?: object];

const bare = (text: string) =>
  text
    .toLowerCase()
    .replace(/[“”"'‘’]/g, "")
    .replace(/[\s,.!]+/g, " ")
    .trim();

/** Without what is only polite. */
const requestIn = (said: string) =>
  bare(said)
    .replace(
      /^(?:(?:(?:hey |hi )?filly|okay|ok|yes|yeah|yep|now|please|can you|could you) )+/,
      "",
    )
    .replace(/(?: please| now| for me)+$/, "");

/** Said on their own, these can only mean one thing. */
const PHRASES: [RegExp, Step][] = [
  [/^go back$/, ["go_back"]],
  [/^scroll down$/, ["scroll", { to: "down" }]],
  [/^scroll up$/, ["scroll", { to: "up" }]],
  [/^undo(?: that| it)?$/, ["undo"]],
];

const OPEN =
  /^(?:open|go to|switch to|click(?: on)?|press(?: on)?|tap(?: on)?) (?:the )?(.+)$/;
/** What it is, said after its name: "the Medicines tab". */
const KIND = / (?:tab|page|button|menu|link|section)$/;
const PRESSED = ["button", "link", "tab", "menuitem"];

const FINISH =
  /^(save|submit|discard|resume)(?: (?:it|this|that|(?:the |my )?(?:form|changes|draft)))?$/;

/** What clinicians call something that CARE has another word for. */
const CALLED = /\b(?:medicines?|meds)\b/g;

/** "All encountered" sounds like All Encounters. */
const stem = (words: string) =>
  words
    .replace(CALLED, "medications")
    .split(" ")
    .map((word) =>
      word.length > 4 ? word.replace(/(?:e|es|s|ed)$/, "") : word,
    )
    .join(" ");

const only = <T>(found: T[]) => (found.length === 1 ? found[0] : null);

/** Pressing something that is open already would close it. */
const canPress = ({ role, element }: Control) =>
  PRESSED.includes(role) &&
  !isDisabled(element) &&
  !stateOf(element).some((fact) => fact === "open" || fact === "selected");

/**
 * The step that these words plainly ask for, where the model could only answer
 * the same. It saves the second that the model takes. Anything less certain is
 * null, and the model's to decide. So is everyone and everything that is not
 * one of CARE's own labels: a patient is never opened by what a name sounds like.
 * The step still goes through the gate like any other.
 */
export function plainStep(
  said: string,
  controls: () => Control[],
  approval: Approval | null,
  i18n: i18n,
): Step | null {
  if (approval) return isClearYes(said) ? ["confirm"] : null;
  if (said.includes("?")) return null;

  const words = requestIn(said);
  const phrase = PHRASES.find(([pattern]) => pattern.test(words));
  if (phrase) return phrase[1];

  const press = (control: Control | null): Step | null =>
    control && ["press", { ref: control.ref, name: control.name }];

  const verb = words.match(FINISH)?.[1];
  if (verb) {
    const isDraft = verb === "discard" || verb === "resume";
    const verbs = isDraft ? [verb] : ["save", "submit"];
    const does = (control: Control) =>
      control.role === "button" &&
      everydayVerbs(control, i18n).some((one) => verbs.includes(one));
    const found = only(controls().filter(does));
    return press(found && canPress(found) ? found : null);
  }

  const name = words.match(OPEN)?.[1];
  if (!name) return null;
  const names = [name, name.replace(KIND, "")];
  const found = controls()
    .filter(
      ({ role, name }) => PRESSED.includes(role) && isOwnLabel(i18n, name),
    )
    .map((control) => ({
      control,
      labels: inEnglish(i18n, control.name).map(bare),
    }));
  const like = (same: (label: string, name: string) => boolean) =>
    found.filter(({ labels }) =>
      labels.some((label) => names.some((name) => same(label, name))),
    );
  const exact = like((label, name) => label === name);
  const close = exact.length
    ? exact
    : like((label, name) => stem(label) === stem(name));
  const match = only(close)?.control;
  return press(match && canPress(match) ? match : null);
}
