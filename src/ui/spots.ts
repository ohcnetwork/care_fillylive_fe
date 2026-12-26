import { isVisible } from "@/page/names";
import { frontAt } from "@/page/places";
import type { Point } from "@/ui/shapes";

export interface Size {
  width: number;
  height: number;
}

const MARGIN = 8;
/** What Filly itself has on the screen, and nothing else may lie on. */
const SOLID = ".care-fillylive-container [data-solid]";
const OWN = ".care-fillylive-container";

/** The same spot, moved only as far as it takes to fit on the screen. */
export const inside = ({ x, y }: Point, { width, height }: Size): Point => ({
  x: Math.max(MARGIN, Math.min(x, innerWidth - width - MARGIN)),
  y: Math.max(MARGIN, Math.min(y, innerHeight - height - MARGIN)),
});

const solids = (except: Element) =>
  [...document.querySelectorAll(SOLID)]
    .filter((element) => element !== except)
    .map((element) => element.getBoundingClientRect());

/** How much of `other` lies under something of this size there. */
function overlap({ x, y }: Point, { width, height }: Size, other: DOMRect) {
  const across = Math.min(x + width, other.right) - Math.max(x, other.left);
  const down = Math.min(y + height, other.bottom) - Math.max(y, other.top);
  return across > 0 && down > 0 ? across * down : 0;
}

/** Between an element and what is next to it, with room for a ring. */
const BESIDE = 30;

/** Right below or above, else next to it. Null if it fits nowhere. */
export function spotBeside(rect: DOMRect, own: HTMLElement): Point | null {
  const size = { width: own.offsetWidth, height: own.offsetHeight };
  const x = rect.left + rect.width / 2 - size.width / 2;
  const y = rect.top + rect.height / 2 - size.height / 2;
  const spots = [
    inside({ x, y: rect.bottom + BESIDE }, size),
    inside({ x, y: rect.top - BESIDE - size.height }, size),
    inside({ x: rect.left - BESIDE - size.width, y }, size),
    inside({ x: rect.right + BESIDE, y }, size),
  ];
  const taken = [rect, ...solids(own)];
  const isFree = (spot: Point) =>
    !taken.some((other) => overlap(spot, size, other));
  return spots.find(isFree) ?? null;
}

const CONTROLS = "button, input, textarea, select, img, svg, canvas";

/** Every line of text and every control on the screen now. */
function contents() {
  const rects = [...document.querySelectorAll(CONTROLS)]
    .filter((element) => !element.closest(OWN) && isVisible(element))
    .map((element) => element.getBoundingClientRect());
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const { data, parentElement } = walker.currentNode as Text;
    if (!data.trim() || !parentElement || parentElement.closest(OWN)) continue;
    if (!isVisible(parentElement)) continue;
    range.selectNodeContents(walker.currentNode);
    rects.push(...range.getClientRects());
  }
  return rects.filter(
    ({ width, height, right, bottom, left, top }) =>
      width > 1 &&
      height > 1 &&
      right > 0 &&
      bottom > 0 &&
      left < innerWidth &&
      top < innerHeight,
  );
}

const STEP = 12;
/** Covering something costs as much as being this much further away. */
const COVERING_PX = 500;
/** And so does lying across the edge of a box, but less. */
const CROSSING_PX = 50;

/** Whether an edge of the page runs through something of this size there. */
function isCrossed({ x, y }: Point, { width, height }: Size) {
  const fronts = [x, x + width].flatMap((left) =>
    [y, y + height].map((top) => frontAt(left, top)),
  );
  return new Set(fronts).size > 1;
}

/** The corner of the screen that this is nearest to. */
export function cornerOf({ x, y, width, height }: Point & Size) {
  const isRight = x + width / 2 > innerWidth / 2;
  const isLow = y + height / 2 > innerHeight / 2;
  return `${isLow ? "bottom" : "top"}_${isRight ? "right" : "left"}`;
}

/** How far this lies from `rect`, edge to edge. */
function distance({ x, y }: Point, { width, height }: Size, rect: DOMRect) {
  const across = Math.max(rect.left - x - width, x - rect.right, 0);
  const down = Math.max(rect.top - y - height, y - rect.bottom, 0);
  return Math.hypot(across, down);
}

/** What makes a spot worse, in px: a line further up or down, or the left. */
const awkwardness = ({ x, y }: Point, { height }: Size, rect: DOMRect) =>
  0.2 * Math.abs(y + height / 2 - rect.top - rect.height / 2) +
  (x < rect.left ? 10 : 0);

/**
 * The nearest empty spot, about `gap` away from this place. On a full page it is
 * the one that covers least, and then it is not `isBlank`.
 */
export function blankSpot(rect: DOMRect, gap: number, own: HTMLElement) {
  const size = { width: own.offsetWidth, height: own.offsetHeight };
  const around = new DOMRect(
    rect.left - gap / 2,
    rect.top - gap / 2,
    rect.width + gap,
    rect.height + gap,
  );
  const taken = [...contents(), ...solids(own), around];
  let best = inside({ x: rect.right + gap, y: rect.top }, size);
  let least = Infinity;
  let isBlank = false;
  for (let x = MARGIN; x + size.width < innerWidth - MARGIN; x += STEP)
    for (let y = MARGIN; y + size.height < innerHeight - MARGIN; y += STEP) {
      const far =
        Math.abs(distance({ x, y }, size, rect) - gap) +
        awkwardness({ x, y }, size, rect);
      if (far >= least) continue;
      let covered = 0;
      for (const other of taken) covered += overlap({ x, y }, size, other);
      let cost = far + (covered && COVERING_PX + covered / 10);
      if (cost >= least) continue;
      if (isCrossed({ x, y }, size)) cost += CROSSING_PX;
      if (cost < least) [best, least, isBlank] = [{ x, y }, cost, !covered];
    }
  return { ...best, isBlank };
}
