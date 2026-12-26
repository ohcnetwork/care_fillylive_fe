import {
  CONTROLS,
  type Role,
  isAroundField,
  isSecret,
  roleOf,
  stateOf,
  valueOf,
} from "@/page/controls";
import {
  CODES,
  isPartOfPage,
  isVisible,
  nameOf,
  rowOf,
  surroundings,
  tidy,
  weekdayOf,
  wordsIn,
} from "@/page/names";

export interface Control {
  ref: string;
  element: Element;
  role: Role;
  name: string;
  /** What it belongs to, when the name alone could mean several controls. */
  row: string;
}

/** With what it belongs to, which may be all that tells it from another. */
export const nameInFull = ({ name, row }: Control) =>
  [name, row].filter(Boolean).join(" in ");

/** Enough for CARE's densest screens without drowning the model. */
const MAX_CONTROLS = 120;
const MAX_TEXT = 4_000;

/** Quotes text from the screen, so it can't pose as one of our own lines. */
const quote = (text: string) => JSON.stringify(text);

function texts(selector: string, max = 80) {
  const found = Array.from(document.querySelectorAll(selector))
    .filter((element) => isPartOfPage(element) && isVisible(element))
    .map((element) => tidy(wordsIn(element), max))
    .filter(Boolean);
  return [...new Set(found)];
}

export const openDialog = () =>
  Array.from(document.querySelectorAll("[role=dialog], [role=alertdialog]"))
    .filter((element) => isPartOfPage(element) && isVisible(element))
    .at(-1);

function titleOf(dialog: Element) {
  const title = dialog.querySelector("h1, h2, [data-slot$=title]");
  return title ? tidy(wordsIn(title)) : "";
}

/**
 * CARE's screen as the model knows it. Every control keeps one short reference
 * for as long as it exists, so the model can name exactly what it means and we
 * can check that it is still the same thing before touching it.
 */
export class Page {
  #refs = new WeakMap<Element, string>();
  #controls = new Map<string, Control>();
  #next = 1;
  /** What was on the screen when the model was last told, by reference. */
  #seen = new Map<string, string>();
  /** The last line the model got on each control, also on those gone since. */
  #told = new Map<string, string>();
  #seenHeader = "";

  controls(): Control[] {
    const found = Array.from(document.querySelectorAll(CONTROLS))
      .filter(
        (element) =>
          isPartOfPage(element) &&
          isVisible(element) &&
          !isAroundField(element),
      )
      .map((element) => ({
        element,
        role: roleOf(element),
        name: isSecret(element) ? "" : nameOf(element),
      }));

    const keys = found.map(({ role, name }) => `${role} ${name}`);
    const times = new Map<string, number>();
    for (const key of keys) times.set(key, (times.get(key) ?? 0) + 1);
    const rows = found.map(
      ({ element, role }, index) =>
        weekdayOf(element) ||
        (role === "radio" || times.get(keys[index])! > 1 ? rowOf(element) : ""),
    );
    /** The others that still read the same with their row. */
    const twins = (index: number) =>
      times.get(keys[index])! > 1
        ? found
            .filter(
              (_, other) =>
                other !== index &&
                keys[other] === keys[index] &&
                rows[other] === rows[index],
            )
            .map(({ element }) => element)
        : [];

    return found.map((item, index) => {
      let ref = this.#refs.get(item.element);
      if (!ref) {
        ref = `e${this.#next++}`;
        this.#refs.set(item.element, ref);
      }
      const others = twins(index);
      const row =
        (others.length && surroundings(item.element, others)) || rows[index];
      const control = { ref, row, ...item };
      this.#controls.set(ref, control);
      return control;
    });
  }

  /**
   * The control behind a reference, if it is still the one the model saw. When
   * React has replaced the element, its one exact counterpart takes over.
   */
  resolve(ref: string): Control | null {
    const known = this.#controls.get(ref);
    if (!known) return null;
    const { element, role, name, row } = known;
    if (
      element.isConnected &&
      isVisible(element) &&
      roleOf(element) === role &&
      nameOf(element) === name
    )
      return known;

    const same = this.controls().filter(
      (other) =>
        other.role === role && other.name === name && other.row === row,
    );
    if (same.length !== 1) return null;
    const replacement = { ...same[0], ref };
    this.#refs.set(replacement.element, ref);
    this.#controls.set(ref, replacement);
    return replacement;
  }

  /** Everything that says what pressing this would act on. */
  place(element: Element) {
    const dialog = openDialog();
    return JSON.stringify([
      location.pathname,
      dialog ? titleOf(dialog) : "",
      isVisible(element) && nameOf(element),
      rowOf(element),
    ]);
  }

  /** Everything on the screen, or only the controls that mention `find`. */
  look(find?: string): string {
    const controls = this.controls();
    const lines = this.#describe(controls);
    this.#remember(lines);

    const words = find?.trim().toLowerCase();
    // What a button says can differ from its label: "Symptoms", "Add Symptom".
    const wanted = words
      ? controls.filter(({ ref, element }) =>
          `${lines.get(ref)} ${tidy(wordsIn(element))}`
            .toLowerCase()
            .includes(words),
        )
      : this.#nearest(controls);
    const left = controls.length - wanted.length;
    return [
      this.#seenHeader,
      ...wanted.map((item) => lines.get(item.ref)),
      !wanted.length &&
        "No matching controls. It can still be there as words, which read finds and draw can mark.",
      left > 0 && `(${left} more controls: look with find to see them)`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** What changed since the model last saw the screen, or "" for nothing. */
  changes(): string {
    const before = this.#seen;
    const beforeHeader = this.#seenHeader;
    const controls = this.controls();
    const lines = this.#describe(controls);

    // Most of a page goes away while a list is open. When it comes back, the
    // model still knows it.
    const fresh = controls.filter(
      ({ ref }) => lines.get(ref) !== this.#told.get(ref),
    );
    const back = controls.filter(
      ({ ref }) => !before.has(ref) && lines.get(ref) === this.#told.get(ref),
    ).length;
    const gone = [...before.keys()].filter((ref) => !lines.has(ref)).length;
    // Mostly new means a new screen, which is clearer told from the start.
    if (fresh.length > 40 || (fresh.length > 8 && gone > before.size / 2))
      return this.look();

    this.#remember(lines);
    return [
      this.#seenHeader !== beforeHeader && this.#seenHeader,
      ...fresh.map(({ ref }) => lines.get(ref)),
      back > 0 && `(${back} controls you know are back, unchanged)`,
      gone > 0 && `(${gone} controls are gone)`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** The words on the screen, for answering questions about them. */
  read(find?: string): string {
    const text = this.lines();
    const words = find?.trim().toLowerCase();
    if (!words) return text.join("\n").slice(0, MAX_TEXT);

    const near = new Set<number>();
    text.forEach((line, index) => {
      if (!line.toLowerCase().includes(words)) return;
      for (let i = index - 2; i <= index + 10; i++) near.add(i);
    });
    if (!near.size) return `Nothing on this screen mentions ${quote(words)}.`;
    // Marks what was left out, so a label is never read with another's value.
    return text
      .map((line, index) => (near.has(index) ? line : "…"))
      .filter((line, index, all) => line !== "…" || all[index - 1] !== "…")
      .join("\n")
      .slice(0, MAX_TEXT);
  }

  /** The page's own tabs, not the ones inside a tab. */
  tabs(): Control[] {
    const tabs = this.controls().filter(({ role }) => role === "tab");
    const listOf = ({ element }: Control) => element.closest("[role=tablist]");
    return tabs.filter((tab) => listOf(tab) === listOf(tabs[0]));
  }

  /** The text on the screen, without codes. */
  lines(): string[] {
    const root =
      openDialog() ?? document.querySelector("main") ?? document.body;
    const codes = Array.from(root.querySelectorAll<HTMLElement>(CODES));
    return codes
      .map(({ innerText }) => innerText.trim())
      .filter(Boolean)
      .reduce(
        (all, code) => all.replaceAll(code, "(hidden)"),
        (root as HTMLElement).innerText ?? "",
      )
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  #describe(controls: Control[]) {
    return new Map(
      controls.map(({ ref, element, role, name, row }) => {
        const value = valueOf(element);
        const state = stateOf(element);
        const parts = [
          `${ref} ${role} ${quote(name || "(no label)")}`,
          row && `in ${quote(row)}`,
          value !== null && `= ${quote(tidy(value, 120))}`,
          state.length > 0 && `(${state.join(", ")})`,
        ];
        return [ref, parts.filter(Boolean).join(" ")];
      }),
    );
  }

  #remember(lines: Map<string, string>) {
    this.#seen = lines;
    for (const [ref, line] of lines) this.#told.set(ref, line);
    const dialog = openDialog();
    this.#seenHeader = [
      `screen: ${texts("main h1, main h2, h1").slice(0, 4).map(quote).join(", ") || quote(document.title)}`,
      dialog && `open dialog: ${quote(titleOf(dialog) || "untitled")}`,
      ...texts("[data-sonner-toast], [role=alert]", 160).map(
        (message) => `message: ${quote(message)}`,
      ),
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** On a very long screen, what is in view comes first. */
  #nearest(controls: Control[]) {
    if (controls.length <= MAX_CONTROLS) return controls;
    const middle = window.innerHeight / 2;
    const distance = ({ element }: Control) => {
      const { top, bottom } = element.getBoundingClientRect();
      return Math.abs((top + bottom) / 2 - middle);
    };
    const near = new Set(
      controls
        .map((control) => ({ control, away: distance(control) }))
        .sort((a, b) => a.away - b.away)
        .slice(0, MAX_CONTROLS)
        .map(({ control }) => control),
    );
    return controls.filter((control) => near.has(control));
  }
}
