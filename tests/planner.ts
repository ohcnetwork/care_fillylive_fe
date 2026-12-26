import type { Page, Route } from "@playwright/test";

import { test as base, expect } from "./care";
import { SESSION, listed } from "./model";

declare global {
  interface Window {
    /** Says "aah-eeh-ooh" into the microphone for so many milliseconds. */
    talk(ms: number): Promise<void>;
    /** The same as sound, with silence around it. */
    recording(ms: number): Promise<number[]>;
  }
}

/** Runs in the page: a microphone with a voice that tests can turn on. */
function installVoice() {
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
    let syllables = 0;
    const speak = (start: number, ms: number) => {
      for (let at = 0; at < ms / 1_000; at += SYLLABLE) {
        const vowel = VOWELS[syllables % VOWELS.length];
        mouth.forEach(({ frequency }, i) =>
          frequency.setTargetAtTime(vowel[i], start + at, 0.03),
        );
        throat.frequency.setTargetAtTime(
          PITCHES[syllables++ % PITCHES.length],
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

/** The samples in a request to write something out. */
function soundIn(form: string) {
  const [boundary] = form.split("\r\n", 1);
  const from = form.indexOf("data", form.indexOf("WAVEfmt ")) + 8;
  return form.slice(from, form.indexOf(`\r\n${boundary}`, from));
}

export interface Item {
  type: string;
  role?: string;
  content?: { text: string }[];
  call_id?: string;
  output?: string;
}

interface Step {
  instructions: string;
  tools: { name: string }[];
  items: Item[];
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

/**
 * Stands in for the two models of plan mode. The microphone, the speech
 * detector and everything after it are real.
 */
export class Planner {
  /** What was sent to be written out, as raw form data. */
  utterances: string[] = [];
  /** How often a pause was not the end, so that more was sent after it. */
  superseded = 0;
  /** The tokens that were used. */
  tokens: string[] = [];
  /** Set to refuse the next request, or every one. */
  refuse: { status: number; code?: string; once?: boolean } | null = null;
  #words: string[] = [];
  #text = "";
  #steps: { route: Route; request: Step }[] = [];
  #ids = 0;

  constructor(private readonly page: Page) {}

  async install() {
    await this.page.addInitScript(installVoice);
    await this.page.route(`${SESSION}/plan/*`, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS")
        return route.fulfill({ headers: CORS });
      this.tokens.push(request.headers().authorization);
      if (this.refuse) {
        const { status, code, once } = this.refuse;
        if (once) this.refuse = null;
        return this.#answer(route, { error: { code } }, status);
      }
      if (request.url().endsWith("/steps"))
        return this.#steps.push({ route, request: request.postDataJSON() });
      const form = request.postDataBuffer()!.toString("latin1");
      return this.#answer(route, { text: this.#write(form) });
    });
  }

  /** The next words, or the same ones for what was sent before it was over. */
  #write(form: string) {
    const last = this.utterances.at(-1);
    const before = last && soundIn(last);
    const now = soundIn(form);
    if (before && now.length > before.length && now.startsWith(before)) {
      this.superseded++;
      this.utterances.pop();
    } else this.#text = this.#words.shift() ?? "";
    this.utterances.push(form);
    return this.#text;
  }

  /** The clinician says this. Without words it is only noise. */
  async hears(words = "", ms = 900) {
    this.finds(words);
    await this.talk(ms);
  }

  /** What the next pieces of speech turn out to be. */
  finds(...words: string[]) {
    this.#words.push(...words);
  }

  /** Their answer to a question, after the time it takes to react. */
  async answers(words: string) {
    await this.page.waitForTimeout(700);
    await this.hears(words);
  }

  talk(ms = 900) {
    return this.page.evaluate((ms) => window.talk(ms), ms);
  }

  /** Waits until the model is asked for a step, without answering. */
  async asked() {
    await expect
      .poll(() => this.#steps.length, {
        message: "the model was asked for a step",
        timeout: 10_000,
      })
      .toBeGreaterThan(0);
    return this.#steps[0].request;
  }

  /** The latest reference of a control, from anything the model was told. */
  async ref(control: RegExp) {
    return (await this.control(control)).ref;
  }

  /** The same with its name, which is what it takes to press it. */
  async control(control: RegExp) {
    const { items } = await this.asked();
    const line = items
      .flatMap(({ output, content = [] }) => [
        output ?? "",
        ...content.map(({ text }) => text),
      ])
      .join("\n")
      .split("\n")
      .findLast((line) => control.test(line) && /^e\d+ /.test(line));
    expect(line, `the model was told about ${control}`).toBeDefined();
    return listed(line!);
  }

  /** Answers the next step with these calls. Returns what was asked. */
  async calls(...calls: [name: string, args?: object][]) {
    return this.#decide(
      calls.map(([name, args = {}]) => ({
        type: "function_call",
        name,
        call_id: `call_${++this.#ids}`,
        arguments: JSON.stringify(args),
      })),
    );
  }

  async writes(text: string) {
    return this.#decide([
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ]);
  }

  /** Forgets a step that was given up. */
  drop() {
    this.#steps.shift();
  }

  get waiting() {
    return this.#steps.length;
  }

  async #decide(output: object[]) {
    const request = await this.asked();
    const { route } = this.#steps.shift()!;
    await this.#answer(route, { output });
    return request;
  }

  #answer(route: Route, json: object, status = 200) {
    return route.fulfill({ status, headers: CORS, json });
  }
}

/** The last result a tool gave, or the last thing that was said. */
export const lastOf = ({ items }: Step) => {
  const last = items.at(-1)!;
  return last.output ?? last.content?.map(({ text }) => text).join("") ?? "";
};

export const test = base.extend<{ planner: Planner }>({
  planner: [
    async ({ page }, use) => {
      const planner = new Planner(page);
      await planner.install();
      await use(planner);
    },
    { auto: true },
  ],
});
