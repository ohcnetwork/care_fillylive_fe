import {
  type Facts,
  type Origin,
  type Recording,
  append,
  tidy,
  update,
} from "@/history/recordings";

/** How often a part is written, which is what a crash can lose. */
const PART_MS = 5_000;
/** Plenty for speech: ten minutes take about 2 MB. */
const BITS_PER_SECOND = 32_000;

const begin = (origin: Origin) => ({
  ...origin,
  id: crypto.randomUUID(),
  startedAt: Date.now(),
  bytes: 0,
});

/** Records until `signal`. A call in which nobody spoke leaves nothing behind. */
export function record(
  origin: Origin,
  microphone: MediaStream,
  facts: Facts,
  signal: AbortSignal,
) {
  const started = begin(origin);
  const recorder = new MediaRecorder(microphone, {
    audioBitsPerSecond: BITS_PER_SECOND,
  });
  const waiting: Blob[] = [];
  let written = Promise.resolve();
  recorder.ondataavailable = ({ data }) => {
    waiting.push(data);
    if (!facts.segments) return;
    const durationMs = Date.now() - started.startedAt;
    const recording: Recording = { ...started, ...facts, durationMs };
    const parts = waiting.splice(0);
    written = written
      .then(async () => {
        for (const part of parts) if (part.size) await append(recording, part);
      })
      .catch(() => {});
  };
  recorder.onstop = () =>
    void written.then(() => tidy(origin.userId)).catch(() => {});
  recorder.start(PART_MS);
  const stop = () => recorder.state !== "inactive" && recorder.stop();
  signal.addEventListener("abort", stop);
}

/** Keeps a file that Filly could use, and how that went. */
export async function keep(
  file: Blob,
  origin: Origin,
  durationMs: number,
  facts: Facts,
  signal: AbortSignal,
) {
  const recording = { ...begin(origin), ...facts, durationMs };
  const kept = append(recording, file).then(() => tidy(origin.userId));
  follow(recording.id, facts, signal, kept);
  await kept.catch(() => {});
}

/** Notes how it went with a recording, once Filly is through with it. */
export function follow(
  id: string,
  facts: Facts,
  signal: AbortSignal,
  kept = Promise.resolve(),
) {
  signal.addEventListener("abort", () => {
    void kept.then(() => update(id, facts)).catch(() => {});
  });
}
