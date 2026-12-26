/** Thrown between two steps of an action when the clinician takes over. */
export class Interrupted extends Error {}

export function throwIfInterrupted(signal: AbortSignal) {
  if (signal.aborted) throw new Interrupted();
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
