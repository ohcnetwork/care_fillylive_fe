import type { Ref } from "react";

import { box } from "@/ui/shapes";

/** The box around something on the page: a line, and a pale band outside it. */
export const Frame = ({
  ref,
  name,
}: {
  ref: Ref<SVGGElement>;
  name: string;
}) => (
  <g ref={ref} className="fill-none stroke-current">
    <path className="stroke-6 opacity-20" />
    <path data-fillylive={name} className="stroke-2" />
  </g>
);

/** Puts it around `rect`, or takes it away. */
export function surround(frame: SVGGElement, rect: DOMRect | null) {
  const [band, line] = frame.children;
  band.setAttribute("d", rect ? box(rect, 8, 13) : "");
  line.setAttribute("d", rect ? box(rect, 4, 9) : "");
}
