import {
  type CSSProperties,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type { Place } from "@/lib/settings";
import { useClearance } from "@/ui/clearance";
import type { Point } from "@/ui/shapes";
import { useGrip } from "@/ui/useGrip";

/** Filly at 100 %. */
const FILLY_PX = 64;
/** The nearest it gets to an edge of the screen. */
const EDGE_PX = 16;
/** Between Filly and its menu. */
const GAP_PX = 10;
/** How far its ears stick out, as a part of its size. */
const EARS = 0.1;
const onResize = (onChange: () => void) => {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
};

/** Without scrollbars, as that is what fixed elements are placed in. */
function useScreen() {
  const root = document.documentElement;
  const width = useSyncExternalStore(onResize, () => root.clientWidth);
  const height = useSyncExternalStore(onResize, () => root.clientHeight);
  return { width, height };
}

const share = (px: number, of: number) =>
  of > 0 ? Math.max(0, Math.min(px / of, 1)) : 1;

/**
 * Where Filly stands, how large it is, and how it is moved: by dragging it or
 * with the arrow keys. What belongs to it opens to the side that has the room.
 */
export function useStand(
  { place, size }: { place: Place; size: number },
  onMoved: (place: Place) => void,
) {
  const screen = useScreen();
  /** Where it is being moved to, until that is saved. */
  const [moving, setMoving] = useState<Place | null>(null);
  const [hasMoved, setHasMoved] = useState(false);
  const latest = useRef<Place>(null);

  const px = Math.round((FILLY_PX * size) / 100);
  const free = {
    width: Math.max(0, screen.width - px - 2 * EDGE_PX),
    height: Math.max(0, screen.height - px - 2 * EDGE_PX),
  };
  const { x, y } = moving ?? place;
  const left = EDGE_PX + x * free.width;
  // Never on the buttons of a bar at the bottom, wherever it was put.
  const clearance = useClearance(left + px / 2);
  const top = Math.max(
    EDGE_PX,
    Math.min(
      EDGE_PX + y * free.height,
      screen.height - clearance - px - EDGE_PX,
    ),
  );

  const isRight = left + px / 2 > screen.width / 2;
  const isLow = top + px / 2 > screen.height / 2;
  const across = isRight ? screen.width - left - px : left;
  const down = isLow ? screen.height - top - px : top;
  const sides = (away: number): CSSProperties => ({
    [isRight ? "right" : "left"]: across,
    [isLow ? "bottom" : "top"]: down + away,
  });
  const menuAway = px * (1 + EARS) + GAP_PX;

  const moveTo = (point: Point) => {
    latest.current = {
      x: share(point.x - EDGE_PX, free.width),
      y: share(point.y - EDGE_PX, free.height),
    };
    setMoving(latest.current);
  };
  const settle = () => {
    if (!latest.current) return;
    onMoved(latest.current);
    latest.current = null;
    setMoving(null);
    setHasMoved(true);
  };
  const handle = useGrip(() => ({ x: left, y: top }), moveTo, settle);

  return {
    isMoving: !!moving,
    /** Whether it was moved since the page was opened. */
    hasMoved,
    box: new DOMRect(left, top, px, px),
    isRight,
    isLow,
    corner: `${isLow ? "bottom" : "top"}_${isRight ? "right" : "left"}`,
    style: { ...sides(0), "--fillylive-size": `${px}px` } as CSSProperties,
    menuStyle: {
      ...sides(menuAway),
      maxHeight: screen.height - down - menuAway - EDGE_PX,
    },
    /** For the button that is Filly. */
    handle,
  };
}

export type Stand = ReturnType<typeof useStand>;
