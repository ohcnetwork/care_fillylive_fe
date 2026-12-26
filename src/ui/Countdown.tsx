import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Approval } from "@/safety/gate";

/** Further than a nudged desk moves the mouse. */
const REACHED_PX = 24;

/** Calls `onReach` once the mouse is really being used. */
function useReach(onReach: () => void) {
  useEffect(() => {
    let from: PointerEvent | null = null;
    const onMove = (event: PointerEvent) => {
      from ??= event;
      const x = event.clientX - from.clientX;
      const y = event.clientY - from.clientY;
      if (Math.hypot(x, y) > REACHED_PX) onReach();
    };
    addEventListener("pointermove", onMove);
    return () => removeEventListener("pointermove", onMove);
  }, [onReach]);
}

/** Whole seconds until `ms` have passed. */
function useSecondsLeft(ms: number) {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    const end = performance.now() + ms;
    const timer = setInterval(() => setLeft(end - performance.now()), 100);
    return () => clearInterval(timer);
  }, [ms]);
  return Math.max(1, Math.ceil(left / 1_000));
}

/** Runs down at the tip of Filly's mouse, which then clicks. */
export function Timer({ ms }: { ms: number }) {
  const seconds = useSecondsLeft(ms);
  return (
    <span
      data-fillylive="timer"
      className="absolute top-4.5 left-4.5 flex size-8 items-center justify-center bg-primary text-primary-foreground rounded-full text-[13px] font-bold tabular-nums shadow-lg"
    >
      <svg
        viewBox="0 0 32 32"
        strokeWidth={3}
        strokeLinecap="round"
        className="absolute inset-0 -rotate-90 fill-none stroke-current"
      >
        <circle cx={16} cy={16} r={13} className="opacity-25" />
        <circle
          cx={16}
          cy={16}
          r={13}
          pathLength={1}
          className="animate-fillylive-ink"
          style={{
            animationDuration: `${ms}ms`,
            animationTimingFunction: "linear",
          }}
        />
      </svg>
      {seconds}
    </span>
  );
}

/** Says beside Filly what the timer is for, and how to stop it. */
export function Countdown({
  approval: { action, countdownMs },
  onReach,
  onCancel,
}: {
  approval: Approval;
  onReach: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  useReach(onReach);
  return (
    <div
      role="alert"
      data-solid=""
      className="fillylive-care bg-paper border-rule animate-fillylive-in text-words pointer-events-auto w-max max-w-72 space-y-2 rounded-2xl border px-3.5 py-3 text-xs shadow-xl"
    >
      <p className="text-ink text-sm leading-snug font-medium text-pretty">
        {t("fillylive__counting", { action, seconds: countdownMs / 1_000 })}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="focus-visible:outline-ink h-8 rounded-full bg-gray-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={onCancel}
        >
          {t("fillylive__cancel")}
        </button>
        {t("fillylive__or_move_mouse")}
      </div>
    </div>
  );
}
