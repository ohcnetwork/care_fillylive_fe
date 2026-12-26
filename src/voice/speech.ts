// Not the package's own entry, which brings everything twice.
import {
  FrameProcessor,
  type FrameProcessorEvent,
  type FrameProcessorOptions,
} from "@ricky0123/vad-web/dist/frame-processor";
import { Message } from "@ricky0123/vad-web/dist/messages";
import { Silero } from "@ricky0123/vad-web/dist/models";
import {
  MicVAD,
  getDefaultRealTimeVADOptions,
  ort,
} from "@ricky0123/vad-web/dist/real-time-vad";
import { encodeWAV } from "@ricky0123/vad-web/dist/utils";

import { PIECE_TYPE, SAMPLE_RATE } from "@/voice/wav";

const MODEL = "v5";
const MODEL_FILE = "silero_vad_v5.onnx";
/** What the model takes at once. */
const FRAME = 512;

/** What counts as speech, in a microphone as in a recording. */
const SPEECH: FrameProcessorOptions = {
  ...getDefaultRealTimeVADOptions(MODEL),
  /**
   * A pause this long ends what is being said. Whoever goes on after it is no
   * trouble: that is taken together with what they said before.
   */
  redemptionMs: 600,
  /** Shorter sounds are a cough or a door. */
  minSpeechMs: 250,
  /** Kept from before speech was noticed, so its first sound is not cut off. */
  preSpeechPadMs: 400,
  /** What is being said when listening stops still counts as said. */
  submitUserSpeechOnPause: true,
};

/** After this much silence Filly gets to work already, in case that was all. */
const EARLY_MS = 150;
/** Not for long dictation, where every pause would send all of it again. */
const MAX_EARLY_MS = 10_000;
const FRAME_MS = (FRAME / SAMPLE_RATE) * 1_000;

/** Sarvam, the strictest speech model Medispeak has, takes 30 seconds at once. */
const PIECE = 28 * SAMPLE_RATE;
/** How far before that a gap to cut in may be, and how short it is. */
const LOOK_BACK = 8 * SAMPLE_RATE;
const GAP = 0.1 * SAMPLE_RATE;

/** Frames of a recording to look at before the page gets a turn. */
const FRAMES_AT_ONCE = 32;

// Next to this plugin's own files, not CARE's. See vite.config.ts.
const FILES = new URL(/* @vite-ignore */ __VAD_PATH__, import.meta.url).href;

function configure({ env }: typeof ort) {
  env.logLevel = "error";
  env.wasm.wasmPaths = FILES;
  // More need headers that CARE does not send.
  env.wasm.numThreads = 1;
}

const wavOf = (samples: Float32Array) =>
  new Blob([encodeWAV(samples, 1, SAMPLE_RATE, 1, 16)], {
    type: PIECE_TYPE,
  });

/** Cuts long speech where it is quietest, which is seldom inside a word. */
function cut(samples: Float32Array) {
  const pieces: Float32Array[] = [];
  let rest = samples;
  while (rest.length > PIECE) {
    let end = PIECE;
    let quietest = Infinity;
    for (let from = PIECE - LOOK_BACK; from < PIECE; from += GAP) {
      const loudness = rest
        .subarray(from, from + GAP)
        .reduce((sum, sample) => sum + sample ** 2, 0);
      if (loudness >= quietest) continue;
      quietest = loudness;
      end = from + GAP / 2;
    }
    pieces.push(rest.subarray(0, end));
    rest = rest.subarray(end);
  }
  return [...pieces, rest];
}

function concat(parts: Float32Array[]) {
  const whole = new Float32Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** Puts short utterances together, so a long recording takes few requests. */
function join(utterances: Float32Array[]) {
  const pieces: Float32Array[][] = [];
  let length = Infinity;
  for (const piece of utterances.flatMap(cut)) {
    if (length + piece.length > PIECE) {
      pieces.push([]);
      length = 0;
    }
    pieces.at(-1)!.push(piece);
    length += piece.length;
  }
  return pieces.map(concat);
}

interface Listener {
  onStart(): void;
  /** They paused. This is all of it, unless they go on. */
  onPause(recording: Blob): void;
  /** They went on, so what was said until the pause is not all of it. */
  onGoOn(): void;
  /** What was said, as recordings of less than half a minute. */
  onEnd(recordings: Blob[]): void;
  signal: AbortSignal;
}

/** Cuts what the microphone hears into utterances, inside the browser. */
export async function listenForSpeech(
  microphone: MediaStream,
  { onStart, onPause, onGoOn, onEnd, signal }: Listener,
) {
  /** The same sound as the detector keeps, which it only gives at the end. */
  let frames: Float32Array[] = [];
  let isSpeaking = false;
  let isSpeech = false;
  let quiet = 0;
  let isPaused = false;
  const goOn = () => {
    if (isPaused) onGoOn();
    isPaused = false;
    quiet = 0;
  };
  const onFrame = (probability: number, frame: Float32Array) => {
    if (!isSpeaking) frames = frames.slice(-SPEECH.preSpeechPadMs / FRAME_MS);
    frames.push(frame);
    if (probability >= SPEECH.negativeSpeechThreshold) return goOn();
    quiet += FRAME_MS;
    if (!isSpeech || isPaused || quiet < EARLY_MS) return;
    if (frames.length * FRAME_MS > MAX_EARLY_MS) return;
    isPaused = true;
    onPause(wavOf(concat(frames)));
  };
  const finish = () => {
    isSpeaking = isSpeech = isPaused = false;
    quiet = 0;
  };

  const detector = await MicVAD.new({
    ...SPEECH,
    model: MODEL,
    baseAssetPath: FILES,
    ortConfig: configure,
    getStream: async () => microphone,
    // Whoever opened the microphone also closes it.
    pauseStream: async () => {},
    startOnLoad: false,
    onFrameProcessed: ({ isSpeech }, frame) => onFrame(isSpeech, frame),
    onSpeechStart: () => {
      isSpeaking = true;
    },
    onSpeechRealStart: () => {
      isSpeech = true;
      onStart();
    },
    onVADMisfire: finish,
    onSpeechEnd: (samples) => {
      finish();
      onEnd(cut(samples).map(wavOf));
    },
  });
  await detector.start();
  const stop = () => void detector.destroy();
  if (signal.aborted) stop();
  signal.addEventListener("abort", stop);
}

function loadModel(signal?: AbortSignal) {
  configure(ort);
  return Silero.new(ort, async () =>
    (await fetch(`${FILES}${MODEL_FILE}`, { signal })).arrayBuffer(),
  );
}

/** Loads the detector ahead, so that the first call does not wait for it. */
export async function prepare() {
  await (await loadModel()).release();
}

/** The speech in a recording, without its silence, in the same small pieces. */
export async function findSpeech(samples: Float32Array, signal: AbortSignal) {
  const model = await loadModel(signal);
  const detector = new FrameProcessor(
    model.process,
    model.reset_state,
    SPEECH,
    FRAME_MS,
  );
  const utterances: Float32Array[] = [];
  const onEvent = (event: FrameProcessorEvent) => {
    if (event.msg === Message.SpeechEnd) utterances.push(event.audio);
  };
  try {
    detector.resume();
    for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
      await detector.process(samples.subarray(at, at + FRAME), onEvent);
      if ((at / FRAME) % FRAMES_AT_ONCE) continue;
      await new Promise((resolve) => setTimeout(resolve));
      signal.throwIfAborted();
    }
    detector.endSegment(onEvent);
  } finally {
    void model.release();
  }
  return join(utterances).map(wavOf);
}
