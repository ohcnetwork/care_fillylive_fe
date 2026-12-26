import type { Drawing } from "@/tools/draw";

export interface Point {
  x: number;
  y: number;
}

const GAP = 6;
/** How long an arrow is when nobody said where it starts. */
const ARROW_PX = 90;

const at = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

const middleOf = ({ left, top, width, height }: DOMRect): Point => ({
  x: left + width / 2,
  y: top + height / 2,
});

/** Rounded, and `gap` away from what is in it. */
export function box(
  { left, top, right, bottom }: DOMRect,
  gap: number,
  corner = 8,
) {
  const [l, t, r, b] = [left - gap, top - gap, right + gap, bottom + gap];
  const c = Math.min(corner, (r - l) / 2, (b - t) / 2);
  return `M${l + c} ${t}H${r - c}Q${r} ${t} ${r} ${t + c}V${b - c}Q${r} ${b} ${r - c} ${b}H${l + c}Q${l} ${b} ${l} ${b - c}V${t + c}Q${l} ${t} ${l + c} ${t}Z`;
}

function underline({ left, right, bottom, width }: DOMRect) {
  const y = bottom + 3;
  return `M${left - 2} ${y}Q${left + width / 2} ${y + 4} ${right + 2} ${y - 1}`;
}

/** Where an arrow to this place starts: at its note, or else a bit away. */
function startOf({ from }: Drawing, rect: DOMRect, note: DOMRect | null) {
  if (from) return middleOf(from.getBoundingClientRect());
  const { x, y } = middleOf(rect);
  if (note)
    return {
      x: Math.max(note.left - 4, Math.min(x, note.right + 4)),
      y: Math.max(note.top - 2, Math.min(y, note.bottom + 2)),
    };
  return {
    x: x + (x < innerWidth / 2 ? 1 : -1) * ARROW_PX,
    y: y + (y < innerHeight / 2 ? 1 : -1) * ARROW_PX,
  };
}

/** To the edge of what it points at, slightly bent. */
function arrow(rect: DOMRect, from: Point) {
  const middle = middleOf(rect);
  const [dx, dy] = [from.x - middle.x, from.y - middle.y];
  const length = Math.hypot(dx, dy) || 1;
  const edge = Math.min(
    (rect.width / 2 + GAP) / (Math.abs(dx) || 1e-6),
    (rect.height / 2 + GAP) / (Math.abs(dy) || 1e-6),
    0.9,
  );
  const to = { x: middle.x + dx * edge, y: middle.y + dy * edge };
  const bend = {
    x: (from.x + to.x) / 2 - (dy / length) * 14,
    y: (from.y + to.y) / 2 + (dx / length) * 14,
  };
  const angle = Math.atan2(to.y - bend.y, to.x - bend.x);
  const [left, right] = [-1, 1].map((side) => ({
    x: to.x - 13 * Math.cos(angle + side * 0.5),
    y: to.y - 13 * Math.sin(angle + side * 0.5),
  }));
  return `M${at(from)}Q${at(bend)} ${at(to)}M${at(left)}L${at(to)}L${at(right)}`;
}

/** The ink of a drawing where its place and its note are now. */
export function inkOf(drawing: Drawing, rect: DOMRect, note: DOMRect | null) {
  switch (drawing.shape) {
    case "highlight":
      return box(rect, 3);
    case "underline":
      return underline(rect);
    case "arrow":
      return arrow(rect, startOf(drawing, rect, note));
    case "box":
    case "note":
    case "picture":
    case "answer":
      return "";
  }
}
