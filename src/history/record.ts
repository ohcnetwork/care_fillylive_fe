import type { Source } from "@/agent/session";
import { type Origin, append, tidy, update } from "@/history/recordings";
import { openForm } from "@/tools/forms";

type Listener = Pick<Source, "onSpoken" | "onEnd">;

/** Keeps what is said in a call or an uploaded file, from the first of it. */
export function keep(origin: Origin): Listener {
  const started = {
    ...origin,
    id: crypto.randomUUID(),
    startedAt: Date.now(),
  };
  let written = Promise.resolve();
  const next = (write: () => Promise<void>) => {
    written = written.then(write).catch(() => {});
  };
  return {
    onSpoken: (pieces, sessionId) => {
      const isInForm = !!openForm.get().invoke;
      next(() => append({ ...started, sessionId, isInForm }, pieces));
    },
    onEnd: (isDone) =>
      next(async () => {
        if (isDone) await update(started.id, { isDone });
        await tidy(origin.userId);
      }),
  };
}

/** Notes how it goes with a recording that is used again. */
export function follow(id: string): Listener {
  let latest: string;
  return {
    onSpoken: (_, sessionId) => {
      latest = sessionId;
    },
    onEnd: (isDone) => {
      if (latest)
        void update(id, { sessionId: latest, isDone }).catch(() => {});
    },
  };
}
