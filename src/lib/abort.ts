/** Thrown between two steps of an action when the clinician takes over. */
export class Interrupted extends Error {}

/** Why an action was aborted: the clinician clicked or typed on the page. */
export const TAKEN_OVER = new Interrupted("taken over");

/** Why an action was aborted: the clinician said something like "stop". */
export const TOLD_TO_STOP = new Interrupted("told to stop");

export function throwIfInterrupted({ aborted, reason }: AbortSignal) {
  if (aborted) throw reason instanceof Interrupted ? reason : new Interrupted();
}

/** Resolves early when `signal` aborts. Callers decide what that means. */
export function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** Checks until `find` returns something, or gives up after `ms`. */
export async function until<T>(
  find: () => T | null | undefined | false,
  ms: number,
  signal: AbortSignal,
): Promise<T | null> {
  const deadline = performance.now() + ms;
  while (!signal.aborted) {
    const found = find();
    if (found) return found;
    if (performance.now() > deadline) return null;
    await wait(40, signal);
  }
  return null;
}
