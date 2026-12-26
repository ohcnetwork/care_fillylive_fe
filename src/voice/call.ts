import { CallFailed, type MedispeakSession } from "@/voice/medispeak";
import { openMicrophone } from "@/voice/microphones";
import { Conversation, type Options, write } from "@/voice/responses";

/** Pieces of a recording that are written out at the same time. */
const AT_ONCE = 4;

interface Opening extends Omit<Options, "medispeak"> {
  /** Asked for alongside the microphone, so neither waits for the other. */
  medispeak: Promise<MedispeakSession>;
  /** This was said, in the session with this number. */
  onSpoken(pieces: Blob[], sessionId: string): void;
}

/** Starts to listen. */
export async function openCall({ medispeak, onSpoken, ...options }: Opening) {
  const { signal } = options;
  const microphone = await openMicrophone();
  const release = () => microphone.getTracks().forEach((track) => track.stop());
  if (signal.aborted) release();
  signal.throwIfAborted();
  signal.addEventListener("abort", release);
  // Unplugged, out of reach, or taken by the computer.
  microphone.getAudioTracks()[0].onended = () =>
    options.onLost("microphone_lost");

  const [session, { listenForSpeech }] = await Promise.all([
    medispeak,
    import("@/voice/speech"),
  ]);
  const conversation = new Conversation({ ...options, medispeak: session });
  await listenForSpeech(microphone, {
    onStart: () => conversation.hears(),
    onPause: (recording) => conversation.writeEarly(recording),
    onGoOn: () => conversation.dropEarly(),
    onEnd: (pieces) => {
      onSpoken(pieces, session.id);
      if (!signal.aborted) conversation.heard(pieces);
    },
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
  medispeak,
  onSpoken,
  ...options
}: Opening & { recording: Blob }) {
  const [session, { readRecording }] = await Promise.all([
    medispeak,
    import("@/voice/file"),
  ]);
  const pieces = await readRecording(recording, options.signal);
  onSpoken(pieces, session.id);

  const ready = { ...options, medispeak: session };
  const texts: string[] = [];
  const left = pieces.entries();
  const writeNext = async () => {
    for (const [i, piece] of left) texts[i] = await write(ready, piece, i);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, writeNext));
  const words = texts.join(" ").trim();
  if (!words) throw new CallFailed("file_silent");
  return { conversation: new Conversation(ready), words };
}
