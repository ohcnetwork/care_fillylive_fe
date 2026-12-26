import { simplify } from "@/lib/text";
import { isPartOfPage, isVisible } from "@/page/names";
import { openDialog } from "@/page/page";

/** Somewhere on the screen: a control, some words, or a free spot. */
export interface Place {
  getBoundingClientRect(): DOMRect;
}

/** Where a character of the page is. */
interface Spot {
  node: Text;
  offset: number;
}

const isWordy = (char: string) => /[\p{L}\p{M}\p{N}_]/u.test(char);
/** Spaces and the marks between two texts, which often are not read out. */
const isBetween = (char: string) => /[\s·•|/:–—]/.test(char);

/**
 * Every place on the screen with these words, whole: "5 mg" is not in "25 mg".
 * What is between words does not count: CARE often splits one text over several
 * elements, and the model may know it with other marks in between.
 */
export function findWords(words: string): Range[] {
  const wanted = [...words.toLowerCase()].filter((c) => !isBetween(c)).join("");
  if (!wanted) return [];

  let text = "";
  const spots: Spot[] = [];
  const walker = document.createTreeWalker(
    openDialog() ?? document.body,
    NodeFilter.SHOW_TEXT,
  );
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!node.data.trim() || !parent) continue;
    if (!isPartOfPage(parent) || !isVisible(parent)) continue;
    if (!parent.checkVisibility({ opacityProperty: true })) continue;
    for (let offset = 0; offset < node.length; offset++) {
      const char = node.data[offset];
      if (isBetween(char)) continue;
      text += char.toLowerCase()[0];
      spots.push({ node, offset });
    }
  }

  /** Whether the character here and the one before it are in one word. */
  const isInsideWord = (index: number) => {
    const [before, after] = [spots[index - 1], spots[index]];
    return (
      before?.node === after?.node &&
      before?.offset + 1 === after?.offset &&
      isWordy(text[index - 1]) &&
      isWordy(text[index])
    );
  };

  const found: Range[] = [];
  for (
    let start = text.indexOf(wanted);
    start >= 0;
    start = text.indexOf(wanted, start + 1)
  ) {
    const end = start + wanted.length;
    if (isInsideWord(start) || isInsideWord(end)) continue;
    const range = document.createRange();
    range.setStart(spots[start].node, spots[start].offset);
    range.setEnd(spots[end - 1].node, spots[end - 1].offset + 1);
    found.push(range);
  }
  return found;
}

/** Whether these words are all their element says, like a label or a value. */
export const isWhole = (range: Range) =>
  simplify(range.toString()) ===
  simplify(range.startContainer.parentElement?.textContent ?? "");

/** What is in front there. Filly's writing hides nothing: it can be moved. */
export const frontAt = (x: number, y: number) =>
  document
    .elementsFromPoint(x, y)
    .find((element) => !element.closest("[data-fillylive=note]"));

/** The part of the page that scrolls there. */
export function scrollerAt(x: number, y: number) {
  let node = document.elementsFromPoint(x, y).find(isPartOfPage) ?? null;
  for (; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight)
      return node;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Whether something else, like a dialog or a header, lies over this place. */
export function isCovered(place: Place, owner: Element) {
  const { left, top, width, height } = place.getBoundingClientRect();
  const front = frontAt(left + width / 2, top + height / 2);
  return !!front && !owner.contains(front) && !front.contains(owner);
}

/** Whether this place is on the screen, with nothing over it. */
export function isInSight(place: Place, owner: Element) {
  const { left, top, right, bottom, width, height } =
    place.getBoundingClientRect();
  const isOnScreen =
    right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
  return width > 0 && height > 0 && isOnScreen && !isCovered(place, owner);
}

/** Room for Filly's own corner at the bottom of the screen. */
const BAR = 96;

/** Scrolls only as far as needed to have this place in plain sight. */
export function bringIntoView(place: Place, owner: Element) {
  owner.scrollIntoView({ block: "nearest" });
  const { bottom } = place.getBoundingClientRect();
  if (isCovered(place, owner) || bottom > innerHeight - BAR)
    owner.scrollIntoView({ block: "center" });
}

const middleOf = (place: Place) => {
  const { left, top, width, height } = place.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

/** How far apart two places look. Things on one line belong together. */
export function distance(a: Place, b: Place) {
  const [from, to] = [middleOf(a), middleOf(b)];
  return Math.abs(from.x - to.x) + 4 * Math.abs(from.y - to.y);
}
