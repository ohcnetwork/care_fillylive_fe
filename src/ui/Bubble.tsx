import clsx from "clsx";
import type { ComponentProps } from "react";

interface Props extends ComponentProps<"div"> {
  /** Something went wrong. */
  isProblem?: boolean;
}

/** What Filly says from its corner, in CARE's own font. */
export const Bubble = ({ className, isProblem, ...props }: Props) => (
  <div
    data-solid=""
    className={clsx(
      "fillylive-care fillylive-glass animate-fillylive-in w-max max-w-72 rounded-2xl px-3.5 py-2 text-sm/5 text-pretty",
      isProblem ? "text-destructive" : "text-foreground",
      // The corner that points at Filly.
      "group-data-[corner^=bottom]/stand:group-data-[corner$=left]/stand:rounded-bl-md group-data-[corner^=bottom]/stand:group-data-[corner$=right]/stand:rounded-br-md group-data-[corner^=top]/stand:group-data-[corner$=left]/stand:rounded-tl-md group-data-[corner^=top]/stand:group-data-[corner$=right]/stand:rounded-tr-md",
      className,
    )}
    {...props}
  />
);
