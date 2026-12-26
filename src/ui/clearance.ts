import { useEffect, useState } from "react";

const CHECK_MS = 500;
/** Taller than this it is a page or a panel, not a bar. */
const BAR_PX = 200;

/** How high a bar of CARE's own is at the bottom of the screen there. */
function barHeight(x: number) {
  let element = document
    .elementsFromPoint(x, innerHeight - 24)
    .find((one) => !one.closest(".care-fillylive-container"));
  while (element) {
    const { top, height } = element.getBoundingClientRect();
    if (height > BAR_PX) return 0;
    const isBar =
      element.matches("[data-slot$=-footer]") ||
      ["fixed", "sticky"].includes(getComputedStyle(element).position);
    if (isBar) return innerHeight - top;
    element = element.parentElement ?? undefined;
  }
  return 0;
}

/** Room to leave below `x`, so Filly never stands on CARE's buttons. */
export function useClearance(x: number) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const check = () => setHeight(barHeight(x));
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, [x]);
  return height;
}
