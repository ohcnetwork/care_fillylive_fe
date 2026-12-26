import type { Page } from "@playwright/test";

declare global {
  interface Window {
    /** Says "aah-eeh-ooh" into the microphone for so many milliseconds. */
    talk(ms: number): Promise<void>;
    /** The same as sound, with silence around it. */
    recording(ms: number): Promise<number[]>;
  }
}

/** Runs in the page: a microphone with a voice that tests can turn on. */
export function installVoice() {
  // The resonances that make a buzz sound like "ah", "ee", "oh" and "eh".
  const VOWELS = [
    [700, 1_200, 2_600],
    [300, 2_300, 3_000],
    [450, 800, 2_600],
    [550, 1_800, 2_500],
  ];
  const PITCHES = [130, 165, 115, 150, 185, 125, 140];
  const SYLLABLE = 0.2;

  const createVoice = (context: BaseAudioContext) => {
    const voice = context.createGain();
    voice.gain.value = 0;
    const throat = new OscillatorNode(context, { type: "sawtooth" });
    const mouth = [1, 0.6, 0.3].map((gain) => {
      const resonance = new BiquadFilterNode(context, {
        type: "bandpass",
        Q: 8,
      });
      throat.connect(resonance);
      resonance.connect(new GainNode(context, { gain })).connect(voice);
      return resonance;
    });
    // A voice is never one steady tone.
    const tune = new OscillatorNode(context, { frequency: 3 });
    tune.connect(new GainNode(context, { gain: 20 })).connect(throat.frequency);
    throat.start();
    tune.start();
    const speak = (start: number, ms: number) => {
      const syllables = Math.ceil(ms / 1_000 / SYLLABLE);
      for (let i = 0; i < syllables; i++) {
        const at = i * SYLLABLE;
        // It ends with "ah". After an "ee" the detector goes on hearing it.
        const vowel = VOWELS[(syllables - 1 - i) % VOWELS.length];
        mouth.forEach(({ frequency }, j) =>
          frequency.setTargetAtTime(vowel[j], start + at, 0.03),
        );
        throat.frequency.setTargetAtTime(
          PITCHES[i % PITCHES.length],
          start + at,
          0.05,
        );
        voice.gain.linearRampToValueAtTime(1, start + at + SYLLABLE / 2);
        voice.gain.linearRampToValueAtTime(0.25, start + at + SYLLABLE);
      }
      voice.gain.linearRampToValueAtTime(0, start + ms / 1_000 + 0.05);
    };
    return { voice, speak };
  };

  let context: AudioContext;
  let speak: (start: number, ms: number) => void;
  navigator.mediaDevices.getUserMedia = async () => {
    context = new AudioContext();
    const microphone = context.createMediaStreamDestination();
    const created = createVoice(context);
    created.voice.connect(microphone);
    // No room is ever completely silent, and the detector does not expect it.
    const second = context.createBuffer(
      1,
      context.sampleRate,
      context.sampleRate,
    );
    const noise = second.getChannelData(0);
    noise.forEach((_, i) => (noise[i] = (Math.random() - 0.5) / 500));
    const room = new AudioBufferSourceNode(context, {
      buffer: second,
      loop: true,
    });
    room.connect(microphone);
    room.start();
    speak = created.speak;
    return microphone.stream;
  };
  window.talk = async (ms) => {
    speak(context.currentTime, ms);
    await new Promise((done) => setTimeout(done, ms));
  };
  window.recording = async (ms) => {
    const RATE = 16_000;
    const PAUSE = 1;
    const seconds = ms / 1_000 + 2 * PAUSE;
    const offline = new OfflineAudioContext(1, seconds * RATE, RATE);
    const { voice, speak } = createVoice(offline);
    voice.connect(offline.destination);
    voice.gain.setValueAtTime(0, PAUSE);
    if (ms) speak(PAUSE, ms);
    const samples = (await offline.startRendering()).getChannelData(0);
    return Array.from(samples, (sample) =>
      Math.round(Math.max(-1, Math.min(1, sample)) * 32_767),
    );
  };
}

/** An audio file in which somebody speaks for so many milliseconds. */
export async function audioFile(page: Page, ms: number) {
  const samples = await page.evaluate((ms) => window.recording(ms), ms);
  const sound = Buffer.alloc(44 + samples.length * 2);
  sound.write("RIFF", 0);
  sound.writeUInt32LE(sound.length - 8, 4);
  sound.write("WAVEfmt ", 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(16_000, 24);
  sound.writeUInt32LE(32_000, 28);
  sound.writeUInt16LE(2, 32);
  sound.writeUInt16LE(16, 34);
  sound.write("data", 36);
  sound.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, i) => sound.writeInt16LE(sample, 44 + i * 2));
  return { name: "visit.wav", mimeType: "audio/wav", buffer: sound };
}
