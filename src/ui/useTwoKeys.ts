import { useEffect, useRef } from "react";

/** What it listens for, as it is printed on the keyboard. */
export const TWO_KEYS = /Mac/.test(navigator.userAgent)
  ? "Control + Option"
  : "Ctrl + Alt";

const isOneOfThem = ({ key }: KeyboardEvent) =>
  key === "Control" || key === "Alt";

/**
 * Runs `action`, if there is one, when Control and Option (Alt on Windows) are pressed together
 * and let go. Anything else in between makes it another shortcut, like
 * Ctrl+Alt+I or one that moves the window, and those are left alone.
 */
export function useTwoKeys(action: (() => void) | null) {
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });

  useEffect(() => {
    let isReady = false;
    const cancel = () => {
      isReady = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      isReady = isOneOfThem(event) && event.ctrlKey && event.altKey;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isReady || !isOneOfThem(event)) return;
      isReady = false;
      latest.current?.();
    };

    const listening = new AbortController();
    const options = { signal: listening.signal, capture: true };
    addEventListener("keydown", onKeyDown, options);
    addEventListener("keyup", onKeyUp, options);
    for (const type of ["blur", "resize", "pointerdown"])
      addEventListener(type, cancel, options);
    return () => listening.abort();
  }, []);
}
