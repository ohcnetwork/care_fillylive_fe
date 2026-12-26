import clsx from "clsx";
import { TriangleAlert } from "lucide-react";
import { type CSSProperties, useEffect, useRef } from "react";

import { pointAt } from "@/agent/view";
import type { Answer, Line } from "@/tools/answer";
import { Lit } from "@/ui/Lit";

/** How long a letter takes to write, and a line at most. */
const LETTER_MS = 9;
const LINE_MS = 450;
/** A number or a word that short can be set large. */
const SHORT = 12;
/** From here, rows go side by side where there is room. */
const MANY_ROWS = 5;

const LIT = "fillylive-lit font-bold";
const TIME = /^\d{1,2}[:.]\d{2}(\s?[ap]m)?$/i;

const lettersIn = ({ text, details }: Line) => [text, ...details].join(" ");

const Row = ({ text, details }: Line) => (
  <p className="flex flex-wrap items-baseline gap-x-3">
    <span className="font-bold">{text.replaceAll("**", "")}</span>
    {details.map((detail, index) => (
      <span
        key={index}
        className={TIME.test(detail) ? "fillylive-lit font-bold" : undefined}
      >
        {detail}
      </span>
    ))}
  </p>
);

const Attention = ({ text }: Line) => (
  <p className="flex gap-2">
    <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
    <span>
      <Lit text={text} className={LIT} />
    </span>
  </p>
);

const Point = ({ text }: Line) => (
  <p className="flex gap-2.5">
    <span
      aria-hidden
      className="mt-[11px] h-[2.5px] w-3 shrink-0 -rotate-6 rounded-full bg-current"
    />
    <span>
      <Lit text={text} className={LIT} />
    </span>
  </p>
);

const Text = ({ text }: Line) => (
  <p className="text-pretty">
    <Lit text={text} className={LIT} />
  </p>
);

const LOOKS = { text: Text, point: Point, attention: Attention, row: Row };

/** When each line starts, and how long it takes: one after the other. */
function pace(texts: string[]) {
  let delay = 0;
  return texts.map((text): CSSProperties => {
    const ms = Math.min(text.length * LETTER_MS, LINE_MS);
    const style = {
      animationDelay: `${delay}ms`,
      animationDuration: `${ms}ms`,
    };
    delay += ms;
    return style;
  });
}

/**
 * An answer, written on the page by hand. What is in it decides how it looks:
 * one value is large, what needs care is amber, and people get a line each.
 */
export function WrittenAnswer({
  answer: { title, lines },
  colour,
}: {
  answer: Answer;
  colour: string | null;
}) {
  const written = useRef<HTMLDivElement>(null);
  const isValue = !lines.length;
  const isWide =
    lines.length >= MANY_ROWS && lines.every(({ look }) => look === "row");
  const [first, ...rest] = pace([title, ...lines.map(lettersIn)]);

  useEffect(() => void pointAt(written.current!, "draw", colour), [colour]);

  return (
    <div
      ref={written}
      className={clsx(
        // The space around it keeps it off the words next to it.
        "fillylive-halo font-hand w-max max-w-[min(24rem,calc(100vw-2rem))] px-3 py-2 text-[21px]/7",
        isWide && "lg:max-w-3xl",
      )}
    >
      {title && (
        <p
          className={clsx(
            "animate-fillylive-write text-balance motion-reduce:animate-none",
            isValue ? "text-[26px]/9" : "mb-1.5 text-2xl/8 font-bold",
          )}
          style={first}
        >
          <Lit
            text={title}
            className={(part) =>
              clsx(LIT, isValue && part.length <= SHORT && "text-[40px]/none")
            }
          />
        </p>
      )}
      <div
        className={clsx("grid gap-1.5", isWide && "lg:grid-cols-2 lg:gap-x-8")}
      >
        {lines.map((line, index) => {
          const Look = LOOKS[line.look];
          const isAmber = line.look === "attention" && !colour;
          return (
            <div
              key={index}
              className={clsx(
                "animate-fillylive-write motion-reduce:animate-none",
                isAmber && "text-amber-700 dark:text-amber-400",
              )}
              style={rest[index]}
            >
              <Look {...line} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
