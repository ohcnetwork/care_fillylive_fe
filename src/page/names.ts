/** This plugin's own UI, and other helpers that are not part of CARE's screens. */
const NOT_THE_PAGE = "[data-care-fillylive], [data-care-guide]";

export const isPartOfPage = (element: Element) =>
  !element.closest(NOT_THE_PAGE);

export function isVisible(element: Element) {
  if (!element.checkVisibility({ visibilityProperty: true })) return false;
  // Behind an open dialog, CARE marks the rest of the page this way.
  if (element.closest('[aria-hidden="true"], [inert]')) return false;
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
}

export const tidy = (text: string | null | undefined, max = 80) => {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

/** CARE sets backup codes and keys this way. They stay on the screen. */
export const CODES = "code";

const NOT_WORDS = `kbd, [data-slot=kbd], ${CODES}`;

/** The words inside an element, without keyboard shortcuts and codes. */
export function wordsIn(element: Element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const words: string[] = [];
  while (walker.nextNode()) {
    const { parentElement, nodeValue } = walker.currentNode;
    if (nodeValue?.trim() && !parentElement?.closest(NOT_WORDS))
      words.push(nodeValue);
  }
  return words.join(" ");
}

/** How CARE marks a picker that shows its hint instead of a choice. */
export const EMPTY = "[data-placeholder], .text-placeholder-foreground";

const HOLDS_A_VALUE =
  "input, textarea, select, [role=combobox], [role=checkbox], [role=radio], [role=switch]";

/** The label of the form row an element sits in, for fields nobody labelled. */
function rowLabel(element: Element) {
  let parent = element.parentElement;
  for (let depth = 0; parent && depth < 4; depth++) {
    const fields = [...parent.querySelectorAll(HOLDS_A_VALUE)];
    if (fields.filter(isVisible).length > 1) return "";
    const label = parent.querySelector("label, legend, [data-slot$=label]");
    if (label) return wordsIn(label);
    parent = parent.parentElement;
  }
  return "";
}

const labelledBy = (element: Element) =>
  (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id))
    .filter((label) => label !== null);

/** The part of itself a picker is named by, which is the value it shows. */
export const shownValue = (element: Element) =>
  labelledBy(element).find(
    (label) => label !== element && element.contains(label),
  );

/** The label an element was given, without its own contents. */
export function labelOf(element: Element) {
  const outside = labelledBy(element)
    .filter((label) => !element.contains(label))
    .map(wordsIn)
    .join(" ");
  const labels =
    "labels" in element
      ? Array.from((element as HTMLInputElement).labels ?? [])
      : [];
  const label =
    outside ||
    element.getAttribute("aria-label") ||
    labels.map(wordsIn).join(" ");
  return tidy(label.replace(/\s*\*\s*$/, ""));
}

/** What a person would call this element. */
export function nameOf(element: Element): string {
  const label = labelOf(element);
  if (label) return label;
  if (!element.matches(HOLDS_A_VALUE))
    return tidy(wordsIn(element) || element.getAttribute("title"));

  const hint = element.matches(EMPTY) ? element : element.querySelector(EMPTY);
  return tidy(
    rowLabel(element).replace(/\s*\*\s*$/, "") ||
      element.getAttribute("placeholder") ||
      element.getAttribute("name") ||
      (hint && wordsIn(hint)),
  );
}

const TOGETHER =
  "tr, li, [role=row], [role=listitem], [role=option], article, [data-slot=card], [role=radiogroup], [role=group], fieldset, [data-question-id]";

/** The question, row or card an element is part of, to tell apart two "Edit". */
export function rowOf(element: Element): string {
  const row = element.parentElement?.closest(TOGETHER);
  if (!row) return "";
  const heading = row.matches("[data-question-id], fieldset")
    ? row.querySelector("label, legend, [data-slot$=label]")
    : null;
  const name =
    labelOf(row) ||
    (heading && tidy(wordsIn(heading), 60)) ||
    (row.matches("[role=radiogroup], [role=group]")
      ? ""
      : tidy(tidy(wordsIn(row), 400).replace(nameOf(element), ""), 60));
  return name || rowOf(row);
}

/**
 * CARE's month calendar shows bare numbers, below the days of the week. Without
 * those, a 29 is easily taken for the Wednesday that was asked for.
 */
export function weekdayOf(element: Element) {
  const month = element.closest(".grid-cols-7");
  const cells = [...(month?.children ?? [])];
  const index = cells.findIndex((cell) => cell.contains(element));
  if (!month || index < 7) return "";
  const title = month.previousElementSibling?.firstElementChild;
  return tidy(`${wordsIn(cells[index % 7]!)} ${title ? wordsIn(title) : ""}`);
}

/**
 * What surrounds an element but none of the `others`, for lists whose rows are
 * not marked as such, like the medicines of a prescription.
 */
export function surroundings(element: Element, others: Element[]) {
  let own = element;
  for (;;) {
    const { parentElement } = own;
    if (!parentElement || others.some((other) => parentElement.contains(other)))
      return tidy(wordsIn(own), 40);
    own = parentElement;
  }
}
