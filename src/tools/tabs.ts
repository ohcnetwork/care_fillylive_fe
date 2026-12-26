import { throwIfInterrupted } from "@/lib/abort";
import { Problem } from "@/lib/problem";
import type { Page } from "@/page/page";
import type { Gate } from "@/safety/gate";

const MAX_TAB_TEXT = 2_000;

/** Opens the page's tabs one after another, and tells what is in all of them. */
export async function readTabs(page: Page, gate: Gate, signal: AbortSignal) {
  const tabs = page.tabs();
  const open = tabs.find(({ element }) => element.ariaSelected === "true");
  if (!open || tabs.length < 2)
    throw new Problem("This page has no tabs. Use read.");

  const found = [{ name: open.name, lines: page.lines() }];
  for (const { ref, name } of tabs) {
    if (ref === open.ref) continue;
    await gate.press(ref, name, null, signal);
    if (gate.approval) return gate.approval.brief;
    throwIfInterrupted(signal);
    found.push({ name, lines: page.lines() });
  }
  const back = await gate.press(open.ref, open.name, null, signal);

  // What stays around the tabs, such as the patient's name, is told once.
  const [first, ...others] = found.map(({ lines }) => new Set(lines));
  const shared = new Set(
    [...first].filter((line) => others.every((lines) => lines.has(line))),
  );
  return [
    `On every tab:\n${[...shared].join("\n")}`,
    ...found.map(({ name, lines }) => {
      const own = lines.filter((line) => !shared.has(line)).join("\n");
      return `Tab ${JSON.stringify(name)}:\n${own.slice(0, MAX_TAB_TEXT) || "(empty)"}`;
    }),
    back,
  ].join("\n\n");
}
