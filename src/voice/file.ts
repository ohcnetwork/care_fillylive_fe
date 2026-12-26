import { CallFailed } from "@/voice/medispeak";
import { SAMPLE_RATE, findSpeech } from "@/voice/speech";

/** Larger ones are longer than what Filly takes, or not speech. */
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_MINUTES = 30;

/** Any sound the browser can play, as one channel at the speech models' rate. */
async function samplesOf(file: Blob) {
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const sound = await context
    .decodeAudioData(await file.arrayBuffer())
    .catch(() => {
      throw new CallFailed("file_unreadable");
    });
  const [samples, ...others] = Array.from(
    { length: sound.numberOfChannels },
    (_, channel) => sound.getChannelData(channel),
  );
  for (const other of others)
    for (let i = 0; i < samples.length; i++) samples[i] += other[i];
  if (others.length)
    for (let i = 0; i < samples.length; i++)
      samples[i] /= sound.numberOfChannels;
  return samples;
}

/** What is said in a recording, in pieces that every speech model takes. */
export async function readRecording(file: Blob, signal: AbortSignal) {
  if (file.size > MAX_BYTES) throw new CallFailed("file_too_long");
  const samples = await samplesOf(file);
  const seconds = samples.length / SAMPLE_RATE;
  if (seconds > MAX_MINUTES * 60) throw new CallFailed("file_too_long");
  const pieces = await findSpeech(samples, signal);
  if (!pieces.length) throw new CallFailed("file_silent");
  return { pieces, durationMs: seconds * 1_000 };
}
