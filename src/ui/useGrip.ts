import { type KeyboardEvent, type PointerEvent, useRef } from "react";

import type { Point } from "@/ui/shapes";

/** A hand that only clicks moves less than this. */
const DRAG_PX = 5;
/** How far one press of an arrow key moves it. */
const STEP_PX = 15;

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -STEP_PX, y: 0 },
  ArrowRight: { x: STEP_PX, y: 0 },
  ArrowUp: { x: 0, y: -STEP_PX },
  ArrowDown: { x: 0, y: STEP_PX },
};

/**
 * For the button that something is moved by: dragging it, or the arrow keys.
 * `settle` is called when it is let go, also when it was not moved.
 */
export function useGrip(
  /** Its top left corner now. */
  at: () => Point,
  moveTo: (point: Point) => void,
  settle: () => void,
) {
  const grip = useRef<{ from: Point; at: Point; isDragged: boolean }>(null);
  return {
    onPointerDown(event: PointerEvent) {
      if (event.button) return;
      const from = { x: event.clientX, y: event.clientY };
      grip.current = { from, at: at(), isDragged: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent) {
      const held = grip.current;
      if (!held || !event.currentTarget.hasPointerCapture(event.pointerId))
        return;
      const by = {
        x: event.clientX - held.from.x,
        y: event.clientY - held.from.y,
      };
      held.isDragged ||= Math.hypot(by.x, by.y) > DRAG_PX;
      if (held.isDragged) moveTo({ x: held.at.x + by.x, y: held.at.y + by.y });
    },
    onLostPointerCapture: settle,
    // Letting go of it is no click on it.
    onClickCapture(event: { stopPropagation(): void }) {
      if (grip.current?.isDragged) event.stopPropagation();
      grip.current = null;
    },
    onKeyDown(event: KeyboardEvent) {
      grip.current = null;
      const by = ARROWS[event.key];
      if (!by) return;
      event.preventDefault();
      const { x, y } = at();
      moveTo({ x: x + by.x, y: y + by.y });
    },
    onKeyUp: settle,
    onBlur: settle,
  };
}
