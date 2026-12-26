import { CallFailed, type MedispeakSession } from "@/voice/medispeak";
import { openMicrophone } from "@/voice/microphones";
import { Conversation, type Options, write } from "@/voice/responses";

/** Pieces of a recording that are written out at the same time. */
const AT_ONCE = 4;

interface Opening extends Omit<Options, "medispeak"> {
  /** Asked for alongside the microphone, so neither waits for the other. */
  medispeak: Promise<MedispeakSession>;
}

/** Starts to listen. */
export async function openCall({ medispeak, ...options }: Opening) {
  const { signal } = options;
  const microphone = await openMicrophone();
  const release = () => microphone.getTracks().forEach((track) => track.stop());
  if (signal.aborted) release();
  signal.throwIfAborted();
  signal.addEventListener("abort", release);
  microphone.getAudioTracks()[0].onended = () => options.onLost("failed");

  const [session, { listenForSpeech }] = await Promise.all([
    medispeak,
    import("@/voice/speech"),
  ]);
  const conversation = new Conversation({ ...options, medispeak: session });
  await listenForSpeech(microphone, {
    onStart: () => conversation.hears(),
    onPause: (recording) => conversation.writeEarly(recording),
    onGoOn: () => conversation.dropEarly(),
    onEnd: (recordings) => conversation.heard(recordings),
    signal,
  });
  return { conversation, microphone };
}

/**
 * Works from a recording instead of a microphone. Returns the words in it,
 * which whoever opens this has to pass on.
 */
export async function openRecording({
  recording,
  onReadable,
  medispeak,
  ...options
}: Opening & {
  recording: Blob;
  /** It is this long, and somebody speaks in it so many times. */
  onReadable(durationMs: number, segments: number): void;
}) {
  const [session, { readRecording }] = await Promise.all([
    medispeak,
    import("@/voice/file"),
  ]);
  const { pieces, durationMs } = await readRecording(recording, options.signal);
  onReadable(durationMs, pieces.length);

  const ready = { ...options, medispeak: session };
  const texts: string[] = [];
  const left = pieces.entries();
  const writeNext = async () => {
    for (const [i, piece] of left) texts[i] = await write(ready, piece);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, writeNext));
  const words = texts.join(" ").trim();
  if (!words) throw new CallFailed("file_silent");
  return { conversation: new Conversation(ready), words };
}
