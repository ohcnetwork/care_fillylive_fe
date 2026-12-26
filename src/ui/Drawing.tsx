import clsx from "clsx";
import { X } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { isMotionReduced, pointAt } from "@/agent/view";
import { isInSight, scrollerAt } from "@/page/places";
import type { Drawing as Mark } from "@/tools/draw";
import { Frame, surround } from "@/ui/Frame";
import { WrittenAnswer } from "@/ui/WrittenAnswer";
import { eachFrame } from "@/ui/frames";
import { type Point, inkOf } from "@/ui/shapes";
import { blankSpot, cornerOf, inside } from "@/ui/spots";
import { useGrip } from "@/ui/useGrip";

const LETTER_MS = 18;
/** Between the starts of two strokes of a picture. */
const STROKE_MS = 120;
/** What each letter to read adds to how long a drawing stays. */
const READ_MS = 60;

/** Everything that is in the pen's colour follows this. */
const inkIn = (colour: string | null) =>
  (colour ? { "--fillylive-ink": colour } : {}) as CSSProperties;

/** How much there is to read. */
const lettersIn = ({ text, answer }: Mark) =>
  [
    text,
    answer?.title ?? "",
    ...(answer?.lines ?? []).flatMap((line) => [line.text, ...line.details]),
  ].join("").length;

/** Whether the mouse is on it or right beside it. */
function useHover(element: RefObject<HTMLElement | null>) {
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    const onPointer = ({ clientX: x, clientY: y }: PointerEvent) => {
      if (!element.current) return;
      const rect = element.current.getBoundingClientRect();
      setIsOver(
        x > rect.left - 14 &&
          x < rect.right + 14 &&
          y > rect.top - 14 &&
          y < rect.bottom + 14,
      );
    };
    addEventListener("pointermove", onPointer);
    addEventListener("pointerdown", onPointer);
    return () => {
      removeEventListener("pointermove", onPointer);
      removeEventListener("pointerdown", onPointer);
    };
  }, [element]);
  return isOver;
}

/**
 * Ink on the page, with its words, picture or answer on the nearest empty spot.
 * What is written can be dragged elsewhere. The ink never catches a click, and
 * all of it fades by itself.
 */
export function Drawing({
  drawing,
  seconds,
  onRemove,
}: {
  drawing: Mark;
  /** How long it stays. 0: until it is cleared. */
  seconds: number;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { place, owner, shape, colour, text, paths, answer } = drawing;
  const isBox = shape === "box";
  const whole = useRef<HTMLDivElement>(null);
  const ink = useRef<SVGPathElement>(null);
  const frame = useRef<SVGGElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const isHovered = useHover(note);
  /** Where on the screen they put it. From then on it stays there. */
  const put = useRef<Point>(null);
  const isMoving = useRef(false);
  const [corner, setCorner] = useState("");

  const grip = useGrip(
    () => put.current ?? note.current!.getBoundingClientRect(),
    (point) => {
      put.current = inside(point, note.current!.getBoundingClientRect());
      isMoving.current = true;
      // The page can scroll anything under it now.
      note.current!.toggleAttribute("data-over", !!answer);
    },
    () => {
      if (!isMoving.current) return;
      isMoving.current = false;
      const { width, height } = note.current!.getBoundingClientRect();
      setCorner(cornerOf({ ...put.current!, width, height }));
      // It is still wanted, so it stays as long as a new one.
      for (const fade of whole.current!.getAnimations()) fade.currentTime = 0;
    },
  );

  useEffect(() => {
    /** From its place, or from the corner of the screen without one. */
    let spot: Point | null = null;
    return eachFrame(() => {
      // Without a place, it goes above Filly.
      const rect =
        place?.getBoundingClientRect() ??
        new DOMRect(innerWidth - 200, innerHeight - 240);
      const isShown = !owner || isInSight(place!, owner);
      let noteRect: DOMRect | null = null;
      const isNoteShown = isShown || !!put.current;
      if (note.current && isNoteShown) {
        const {
          style,
          offsetWidth: width,
          offsetHeight: height,
        } = note.current;
        if (!spot) {
          const isAbout = !!owner || (!!answer && !!place);
          const gap = !isAbout ? 0 : shape === "arrow" ? 64 : 18;
          const { x, y, isBlank } = blankSpot(rect, gap, note.current);
          note.current.toggleAttribute("data-over", !!answer && !isBlank);
          spot = { x: x - rect.left, y: y - rect.top };
        }
        const { x, y } = inside(
          put.current ?? { x: rect.left + spot.x, y: rect.top + spot.y },
          { width, height },
        );
        style.left = `${x}px`;
        style.top = `${y}px`;
        noteRect = new DOMRect(x, y, width, height);
      }
      if (note.current)
        note.current.style.visibility = isNoteShown ? "visible" : "hidden";
      if (frame.current) surround(frame.current, isShown ? rect : null);
      const line = isShown ? inkOf(drawing, rect, noteRect) : "";
      ink.current?.setAttribute("d", line);
    });
  }, [drawing, place, owner, shape, answer]);

  return (
    <div
      ref={whole}
      className={clsx(
        "pointer-events-none fixed inset-0 z-[66] print:hidden",
        colour && "fillylive-coloured",
        // Like the box around a button that Filly points at.
        isBox && !colour ? "text-ring" : "text-ink",
      )}
      style={{
        ...inkIn(colour),
        animation: seconds
          ? `fillylive-out 500ms ease-in ${seconds * 1_000 + READ_MS * lettersIn(drawing)}ms both`
          : undefined,
        animationPlayState: isHovered ? "paused" : "running",
      }}
      onAnimationEnd={({ target, currentTarget }) => {
        if (target === currentTarget) onRemove();
      }}
    >
      <svg
        aria-hidden
        className="absolute size-full drop-shadow-[0_0_1px_var(--fillylive-halo,var(--fillylive-paper))]"
      >
        {isBox ? (
          <Frame ref={frame} name="ink" />
        ) : (
          <path
            ref={ink}
            data-fillylive="ink"
            pathLength={1}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={
              shape === "highlight"
                ? "animate-fillylive-in fill-current/20"
                : "animate-fillylive-ink fill-none stroke-current stroke-[3.5] motion-reduce:animate-none"
            }
          />
        )}
      </svg>
      {(text || paths.length > 0 || answer) && (
        <div
          ref={note}
          role={answer ? "status" : "note"}
          data-solid=""
          data-fillylive="note"
          className={clsx(
            "data-over:fillylive-clearing absolute isolate w-max",
            !answer && "max-w-72",
          )}
        >
          {answer && <WrittenAnswer answer={answer} colour={colour} />}
          {paths.length > 0 && <Picture paths={paths} colour={colour} />}
          {text && <Words text={text} colour={colour} />}
          <button
            type="button"
            aria-label={t("fillylive__move")}
            aria-description={t("fillylive__move_about")}
            className="focus-visible:outline-ink pointer-events-auto absolute inset-0 cursor-grab touch-none rounded-lg outline-none select-none focus-visible:outline-2 active:cursor-grabbing"
            // The page scrolls as if nothing was written over it.
            onWheel={({ clientX, clientY, deltaX, deltaY }) =>
              scrollerAt(clientX, clientY).scrollBy(deltaX, deltaY)
            }
            {...grip}
          />
          <button
            type="button"
            aria-label={t("fillylive__dismiss")}
            onClick={onRemove}
            className={clsx(
              "bg-ink text-on-ink focus-visible:outline-ink absolute -top-3 -right-3 flex size-6 items-center justify-center rounded-full transition-opacity focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2",
              isHovered ? "pointer-events-auto" : "opacity-0",
            )}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {corner &&
          t("fillylive__note_moved", {
            place: t(`fillylive__place_${corner}`),
          })}
      </p>
    </div>
  );
}

/** Written letter by letter, with the pen at the last one. */
function Words({ text, colour }: { text: string; colour: Mark["colour"] }) {
  const [length, setLength] = useState(isMotionReduced() ? text.length : 0);
  const written = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const words = written.current!;
    pointAt(
      {
        getBoundingClientRect: () =>
          [...words.getClientRects()].at(-1) ?? words.getBoundingClientRect(),
      },
      "draw",
      colour,
    );
  }, [colour]);

  useEffect(() => {
    if (length >= text.length) return;
    const timer = setTimeout(() => setLength(length + 1), LETTER_MS);
    return () => clearTimeout(timer);
  }, [length, text]);

  return (
    <p className="fillylive-halo font-hand text-[22px]/7 whitespace-pre-line">
      <span ref={written}>{text.slice(0, length)}</span>
      {/* Holds the place, so the note does not grow while it is written. */}
      <span className="opacity-0">{text.slice(length)}</span>
    </p>
  );
}

/** One whole picture, stroke by stroke, whatever scale it was drawn in. */
function Picture({
  paths,
  colour,
}: {
  paths: string[];
  colour: Mark["colour"];
}) {
  const svg = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const { x, y, width, height } = svg.current!.getBBox();
    const line = Math.max(width, height, 1) * 0.02;
    svg.current!.setAttribute(
      "viewBox",
      `${x - line} ${y - line} ${width + 2 * line} ${height + 2 * line}`,
    );
    svg.current!.setAttribute("stroke-width", String(line));
    pointAt(svg.current!, "draw", colour);
  }, [paths, colour]);

  return (
    <svg
      ref={svg}
      aria-hidden
      className="fillylive-halo mx-auto size-44 fill-none stroke-current"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths.map((path, index) => (
        <path
          key={index}
          d={path}
          pathLength={1}
          className="animate-fillylive-ink motion-reduce:animate-none"
          style={{ animationDelay: `${index * STROKE_MS}ms` }}
        />
      ))}
    </svg>
  );
}
