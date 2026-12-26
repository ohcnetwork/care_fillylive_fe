import { simplify } from "@/lib/text";
import { isField, valueOf } from "@/page/controls";

/**
 * Where CARE shows one question of a clinical form. Its form actions do not
 * say, so it is found by its label. Null unless exactly one place fits.
 */
export function questionBlock(text: string, rows: number[] = []) {
  const fits = [
    ...document.querySelectorAll<HTMLElement>("[data-question-id]"),
  ].filter(
    (block) =>
      rowsOf(block) === String(rows) &&
      [...block.querySelectorAll("label")].some(
        (label) => simplify(label.textContent ?? "") === simplify(text),
      ),
  );
  const inner = fits.filter(
    (block) => !fits.some((other) => other !== block && block.contains(other)),
  );
  return inner.length === 1 ? inner[0] : null;
}

/** The unit CARE shows next to a question, like mm[Hg]. */
export const unitOf = (block: HTMLElement) =>
  [...(block.querySelector("label")?.parentElement?.children ?? [])]
    .map(({ textContent }) => /^\((.+)\)$/.exec(textContent ?? "")?.[1])
    .find(Boolean);

/** What to look at in it: the ticked option, else the field, else all of it. */
export const answerIn = (block: HTMLElement) =>
  block.querySelector<HTMLElement>("[aria-checked=true]") ??
  [...block.querySelectorAll<HTMLElement>("*")].find(isField) ??
  block;

/** The box that adds an entry to a list. CARE puts it after the entries. */
export function adderIn(block: HTMLElement) {
  const last = [...block.querySelectorAll("[role=combobox]")].at(-1);
  return last && valueOf(last) === "" ? last : null;
}

/** The box that is adding an entry to a list right now. */
export const openAdder = () =>
  [
    ...document.querySelectorAll(
      "[data-question-id] [role=combobox][aria-expanded=true]",
    ),
  ].find(
    (box) => adderIn(box.closest<HTMLElement>("[data-question-id]")!) === box,
  );

/** The button in it that says this. */
export const buttonIn = (block: HTMLElement, label: string) =>
  [...block.querySelectorAll("button")].find(
    ({ textContent }) => simplify(textContent ?? "") === simplify(label),
  );

/** The rows a block is in, one for each repeating group around it. */
function rowsOf({ dataset: { responsePath } }: HTMLElement) {
  const path = JSON.parse(responsePath ?? "[]") as { rowIndex: number }[];
  return String(path.map(({ rowIndex }) => rowIndex));
}
