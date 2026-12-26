import clsx from "clsx";
import type { ComponentProps } from "react";

const LOOKS = {
  primary: "bg-ink text-on-ink hover:opacity-90",
  outline: "border-[1.5px] border-ink/40 bg-paper text-words hover:bg-ink/10",
  ghost: "text-words hover:bg-ink/10",
  // The ones that care_filly_fe's cards and menus have.
  ink: "border border-ink bg-paper text-ink shadow-xs hover:bg-ink hover:text-paper",
  plain: "border border-rule bg-paper shadow-xs hover:bg-words/8",
  danger: "bg-red-600 text-white shadow-xs hover:bg-red-700",
  quiet: "text-words/85 hover:bg-red-50 hover:text-red-600",
};

const SIZES = {
  normal:
    "h-11 min-w-10 rounded-lg px-2.5 text-sm font-semibold [&_svg]:size-4",
  small: "h-7 rounded-md px-3 text-xs font-medium [&_svg]:size-3.5",
};

export function Button({
  look = "outline",
  size = "normal",
  className,
  ...props
}: Omit<ComponentProps<"button">, "size"> & {
  look?: keyof typeof LOOKS;
  size?: keyof typeof SIZES;
}) {
  return (
    <button
      type="button"
      className={clsx(
        "focus-visible:outline-ink inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2",
        LOOKS[look],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
