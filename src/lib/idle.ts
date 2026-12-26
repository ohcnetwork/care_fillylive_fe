/** Does work once the browser has nothing else to do. */
export const whenIdle = (work: () => void) =>
  // Safari has no requestIdleCallback.
  "requestIdleCallback" in window
    ? requestIdleCallback(work)
    : setTimeout(work);
