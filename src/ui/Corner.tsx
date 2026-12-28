import type { FillyState } from "@ohcnetwork/care-filly-character";
import clsx from "clsx";
import {
  Eraser,
  type LucideIcon,
  Mic,
  MicOff,
  Settings2,
  Square,
} from "lucide-react";
import {
  type ComponentProps,
  type MouseEvent,
  type Ref,
  useEffect,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import type { View } from "@/agent/view";
import { Bubble } from "@/ui/Bubble";
import { Filly } from "@/ui/Filly";
import { Lit } from "@/ui/Lit";
import { MENU_ID } from "@/ui/Menu";
import type { Stand } from "@/ui/useStand";
import { TWO_KEYS } from "@/ui/useTwoKeys";

type Doing = View["activity"] | "connecting" | "reading" | "muted";

const DOING: Record<Doing, { status: string; mood: FillyState }> = {
  connecting: { status: "fillylive__connecting", mood: "thinking" },
  reading: { status: "fillylive__reading", mood: "thinking" },
  listening: { status: "fillylive__listening", mood: "listening" },
  hearing: { status: "fillylive__listening", mood: "listening" },
  thinking: { status: "fillylive__thinking", mood: "thinking" },
  acting: { status: "fillylive__working", mood: "thinking" },
  muted: { status: "fillylive__muted", mood: "sleepy" },
};

function doingOf({ phase, activity, muted, recorded }: View): Doing {
  if (phase === "connecting") return recorded ? "reading" : "connecting";
  return muted && activity === "listening" ? "muted" : activity;
}

function SmallButton({
  icon: Icon,
  label,
  className,
  ...props
}: ComponentProps<"button"> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={clsx(
        // Small to look at, but not to press.
        "focus-visible:outline-ink pointer-events-auto relative flex size-6 shrink-0 items-center justify-center rounded-full transition-colors after:absolute after:-inset-x-1 after:-inset-y-2 focus-visible:outline-2",
        className ?? "bg-words/8 text-words hover:bg-words/15",
      )}
      {...props}
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );
}

/** Enough to notice a word that was misheard. */
const HEARD_MS = 4_000;
/** More for each letter that has to be read. */
const LETTER_MS = 60;

/** The clinician's own words, for as long as it takes to check them. */
function useHeard({ heard, caption }: View) {
  const [checked, setChecked] = useState("");
  useEffect(() => {
    if (!heard) return setChecked("");
    const ms = HEARD_MS + LETTER_MS * heard.length;
    const timer = setTimeout(() => setChecked(heard), ms);
    return () => clearTimeout(timer);
  }, [heard]);
  return caption || heard === checked ? "" : heard;
}

/** Most answers take a second or two. */
const SLOW_MS = 5_000;

/** Whether nothing has come back for long: neither their words nor a step. */
function useSlow({ activity, heard }: View) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (activity !== "thinking") return;
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [activity, heard]);
  return isSlow;
}

/** What Filly is doing, or what it has just understood. */
function Pill({
  view,
  isInTheWay,
  onClear,
  onMute,
}: {
  view: View;
  isInTheWay: boolean;
  onClear: (() => void) | null;
  onMute: (muted: boolean) => void;
}) {
  const { t } = useTranslation();
  const heard = useHeard(view);
  const isSlow = useSlow(view);
  const { phase, muted, recorded } = view;
  const doing = doingOf(view);
  const words = !isInTheWay && heard && t("fillylive__heard", { words: heard });
  const isStill = doing === "listening" && !!words;
  return (
    <div className="fillylive-glass flex min-h-8 max-w-72 items-center gap-1.5 rounded-2xl py-1 pr-1 pl-3">
      <p
        role="status"
        className={clsx(
          "line-clamp-4 pr-1.5 text-xs/4 font-medium",
          doing === "muted"
            ? "text-amber-700 dark:text-amber-400"
            : isStill
              ? "text-ink"
              : "fillylive-shimmer",
        )}
      >
        {isSlow ? t("fillylive__slow") : words || t(DOING[doing].status)}
      </p>
      {onClear && (
        <SmallButton
          icon={Eraser}
          label={t("fillylive__clear_drawings")}
          onClick={onClear}
        />
      )}
      {phase === "live" && !recorded && (
        <SmallButton
          icon={muted ? MicOff : Mic}
          label={t(muted ? "fillylive__unmute" : "fillylive__mute")}
          className={muted ? "bg-amber-600 text-white" : undefined}
          aria-pressed={muted}
          onClick={() => onMute(!muted)}
        />
      )}
    </div>
  );
}

/** Opens Filly's menu with a right click on Filly itself. */
function onRightClick(event: MouseEvent) {
  event.preventDefault();
  const open = () =>
    setTimeout(() => document.getElementById(MENU_ID)?.showPopover());
  // On a Mac the button is still down, and letting go would close the menu.
  if (event.buttons) addEventListener("pointerup", open, { once: true });
  else open();
}

/**
 * Filly where it stands. It is itself the button that starts and stops a call,
 * and its face says what it is doing.
 */
export function Corner({
  view,
  home,
  stand: { handle, isMoving, hasMoved, corner },
  hasShortcut,
  isInTheWay,
  onStart,
  onClear,
  onMute,
  onStop,
}: {
  view: View;
  stand: Stand;
  hasShortcut: boolean;
  /** Whether words here would lie on what Filly is showing. */
  isInTheWay: boolean;
  /** Where Filly is, which its pointer flies out of. */
  home: Ref<HTMLSpanElement>;
  onStart: () => void;
  /** Wipes off the drawings, if there are any. */
  onClear: (() => void) | null;
  onMute: (muted: boolean) => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  const [isPointedAt, setIsPointedAt] = useState(false);
  const { phase, ending } = view;
  const isInCall = phase !== "idle";
  const doing = doingOf(view);
  const label = t(isInCall ? "fillylive__stop" : "fillylive__start");
  const mood = isInCall ? DOING[doing].mood : ending ? "surprised" : "idle";
  const reaction = isInCall ? "surprised" : "happy";

  return (
    <section
      aria-label={t("fillylive__call")}
      data-solid=""
      className="fillylive-care animate-fillylive-in flex flex-col items-end gap-2 group-data-[corner$=left]/stand:items-start group-data-[corner^=top]/stand:flex-col-reverse"
    >
      {isInCall && (
        <Pill
          view={view}
          isInTheWay={isInTheWay}
          onClear={onClear}
          onMute={onMute}
        />
      )}
      {/* Only for screen readers, which cannot see where it went. */}
      <p aria-live="polite" className="sr-only">
        {hasMoved &&
          !isMoving &&
          t("fillylive__moved", { place: t(`fillylive__place_${corner}`) })}
      </p>
      <div className="relative flex">
        <button
          type="button"
          aria-label={label}
          aria-keyshortcuts={hasShortcut ? "Control+Alt" : undefined}
          title={hasShortcut ? `${label}  ${TWO_KEYS}` : label}
          aria-description={t("fillylive__move_about")}
          className={clsx(
            "focus-visible:outline-ink pointer-events-auto relative touch-none rounded-full transition-transform focus-visible:outline-2",
            isMoving ? "cursor-grabbing!" : "active:scale-95",
          )}
          {...handle}
          onPointerEnter={() => setIsPointedAt(true)}
          onPointerLeave={() => setIsPointedAt(false)}
          onContextMenu={isInCall ? undefined : onRightClick}
          onClick={({ detail }) => {
            // The second click of a double click would stop what the first began.
            if (detail > 1) return;
            setIsPointedAt(false);
            if (isInCall) onStop();
            else onStart();
          }}
        >
          <span ref={home} className="block">
            <Filly
              mood={isMoving || !isPointedAt ? mood : reaction}
              loudness={doing === "hearing" ? 1 : null}
            />
          </span>
          {isInCall && (
            <span className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full bg-red-500 text-white shadow">
              <Square aria-hidden fill="currentColor" className="size-2.5" />
            </span>
          )}
        </button>
        {!isInCall && (
          <SmallButton
            icon={Settings2}
            label={t("fillylive__menu")}
            popoverTarget={MENU_ID}
            className="fillylive-no-mouse bg-paper text-ink hover:bg-rule absolute! -bottom-1 -left-1 shadow"
          />
        )}
      </div>
    </section>
  );
}

/** Long enough to read. Then the page is what matters again. */
const READ_MS = 6_000;

/** What Filly says, in a bubble that goes away by itself. */
export function Words({ view: { caption, isProblem } }: { view: View }) {
  const [read, setRead] = useState("");

  useEffect(() => {
    if (!caption) return setRead("");
    const ms = READ_MS + LETTER_MS * caption.length;
    const timer = setTimeout(() => setRead(caption), ms);
    return () => clearTimeout(timer);
  }, [caption]);

  if (!caption || caption === read) return null;
  return (
    <Bubble isProblem={isProblem}>
      <p className="line-clamp-6">
        <Lit text={caption} className="font-semibold" />
      </p>
    </Bubble>
  );
}
