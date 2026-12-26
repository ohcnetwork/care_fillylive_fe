import { type Page, expect } from "@playwright/test";

const MEDISPEAK = "http://medispeak.test/api/v2";
export const SESSION = `${MEDISPEAK}/scribe_sessions/s1`;
const CALLS = `${SESSION}/live_calls`;

interface Sent {
  type: string;
  at: number;
  item?: {
    type: string;
    call_id?: string;
    output?: string;
    content?: { text: string }[];
  };
}

declare global {
  interface Window {
    model: {
      answer(sdp: string): Promise<string>;
      emit(event: object): void;
      hangUp(): void;
      sent: Sent[];
      /** When the model last spoke, to time how fast the plugin answers. */
      emitted: number;
    };
  }
}

/** Runs in the page: the far end of a real WebRTC call. */
function installModel() {
  let peer: RTCPeerConnection;
  let channel: RTCDataChannel;
  window.model = {
    sent: [],
    emitted: 0,
    async answer(sdp) {
      peer = new RTCPeerConnection();
      peer.ondatachannel = (event) => {
        channel = event.channel;
        channel.onmessage = ({ data }) =>
          window.model.sent.push({
            ...JSON.parse(data),
            at: performance.now(),
          });
      };
      await peer.setRemoteDescription({ type: "offer", sdp });
      await peer.setLocalDescription();
      // The provider's answer comes with its addresses, so this one does too.
      while (peer.iceGatheringState !== "complete")
        await new Promise((done) => setTimeout(done, 20));
      return peer.localDescription!.sdp;
    },
    emit(event) {
      window.model.emitted = performance.now();
      channel.send(JSON.stringify(event));
    },
    hangUp: () => channel.close(),
  };
}

/**
 * Stands in for the speech model and for Medispeak. Tests say what the
 * clinician says and what the model decides; everything between is real.
 */
/** What the model knows of a control from the line it got on it. */
export function listed(line: string) {
  const [, ref, name] = /^(e\d+) \S+ ("(?:[^"\\]|\\.)*")/.exec(line)!;
  return { ref, name: JSON.parse(name) as string };
}

export class Model {
  /** What the plugin asked Medispeak for when it opened the call. */
  offer: {
    instructions: string;
    tools: { name: string }[];
    languages: string[];
    voice?: string;
    output: string;
  } | null = null;
  reports: { usage: Record<string, number>; finished: boolean }[] = [];
  /** The tokens those reports came with. */
  tokens = new Set<string>();
  /** Set to make Medispeak refuse the call, or end it at the next report. */
  refuse: { status: number; code: string } | null = null;
  endReason: string | null = null;
  #ids = 0;

  constructor(private readonly page: Page) {}

  async install() {
    await this.page.addInitScript(installModel);
    await this.page.route("**/api/care_filly/v1/medispeak/sessions", (route) =>
      route.fulfill({
        json: {
          session_id: "care1",
          medispeak_session_id: "s1",
          token: "mss_test",
        },
      }),
    );
    await this.page.route(`${CALLS}**`, async (route) => {
      const headers = { "Access-Control-Allow-Origin": "*" };
      const request = route.request();
      if (request.method() === "PATCH") {
        this.reports.push(request.postDataJSON());
        this.tokens.add(request.headers().authorization);
        return route.fulfill({
          headers,
          json: {
            id: 1,
            status: this.endReason ? "ended" : "active",
            end_reason: this.endReason,
          },
        });
      }
      if (this.refuse)
        return route.fulfill({
          headers,
          status: this.refuse.status,
          json: { error: { code: this.refuse.code, message: "No" } },
        });
      this.offer = request.postDataJSON();
      const sdp = await this.page.evaluate(
        (offer) => window.model.answer(offer),
        request.postDataJSON().sdp,
      );
      return route.fulfill({
        headers,
        status: 201,
        json: {
          id: 1,
          status: "active",
          end_reason: null,
          sdp,
          token: "mss_call",
        },
      });
    });
  }

  emit(event: object) {
    return this.page.evaluate((e) => window.model.emit(e), event);
  }

  hangUp() {
    return this.page.evaluate(() => window.model.hangUp());
  }

  sent() {
    return this.page.evaluate(() => window.model.sent);
  }

  /** Text the plugin told the model outside of tool results. */
  async told() {
    return (await this.sent())
      .flatMap(({ item }) => item?.content ?? [])
      .map(({ text }) => text)
      .join("\n---\n");
  }

  /** The reference of a control, from anything the plugin has sent so far. */
  async ref(control: RegExp) {
    return (await this.control(control)).ref;
  }

  /** The same with its name, which is what it takes to press it. */
  async control(control: RegExp) {
    const everything = async () =>
      (await this.sent())
        .flatMap(({ item }) => [
          item?.output ?? "",
          ...(item?.content ?? []).map(({ text }) => text),
        ])
        .join("\n")
        .split("\n")
        .filter((line) => control.test(line) && /^e\d+ /.test(line));
    await expect
      .poll(async () => (await everything()).length, {
        message: `the model was told about ${control}`,
      })
      .toBeGreaterThan(0);
    return listed((await everything()).at(-1)!);
  }

  async startsTalking() {
    const id = `item_${++this.#ids}`;
    await this.emit({
      type: "input_audio_buffer.speech_started",
      item_id: id,
    });
    return id;
  }

  /** One turn of the clinician. Without `caption` it could not be written out. */
  async hears(words: string, { caption = true } = {}) {
    const item_id = await this.startsTalking();
    await this.emit({ type: "input_audio_buffer.speech_stopped", item_id });
    if (caption)
      await this.emit({
        type: "conversation.item.input_audio_transcription.completed",
        item_id,
        transcript: words,
        usage: { type: "duration", seconds: 1 },
      });
  }

  /** The clinician's answer to a question, after the time it takes to react. */
  async answers(words: string, options = {}) {
    await this.page.waitForTimeout(700);
    await this.hears(words, options);
  }

  /** The model calls a tool. Returns what the tool answered. */
  async calls(name: string, args: object = {}) {
    const id = await this.asks(name, args);
    return this.answerTo(id);
  }

  async asks(name: string, args: object = {}) {
    return (await this.decides([name, args]))[0];
  }

  /** One turn of the model that calls these tools without speaking. */
  async decides(...calls: [name: string, args?: object][]) {
    const output = calls.map(([name, args = {}]) => ({
      type: "function_call",
      name,
      call_id: `call_${++this.#ids}`,
      arguments: JSON.stringify(args),
    }));
    await this.emit({ type: "response.created" });
    await this.emit({
      type: "response.done",
      response: {
        status: "completed",
        output,
        usage: {
          input_token_details: { text_tokens: 100, cached_tokens: 0 },
          output_token_details: { text_tokens: 10 },
        },
      },
    });
    return output.map(({ call_id }) => call_id);
  }

  /** The provider turns a reply down, like when too much came at once. */
  async fails() {
    await this.emit({ type: "response.created" });
    await this.emit({
      type: "response.done",
      response: {
        status: "failed",
        status_details: { error: { code: "rate_limit_exceeded" } },
      },
    });
  }

  async answerTo(id: string) {
    const find = async () =>
      (await this.sent()).find(({ item }) => item?.call_id === id)?.item
        ?.output;
    await expect
      .poll(find, { message: "the tool answered", timeout: 40_000 })
      .toBeDefined();
    return (await find())!;
  }

  /** Answers the way it does where the clinician wants nothing spoken. */
  async writes(words: string) {
    await this.emit({ type: "response.created" });
    await this.emit({ type: "response.output_item.added" });
    await this.emit({ type: "response.output_text.delta", delta: words });
    await this.emit({
      type: "response.done",
      response: { status: "completed", output: [] },
    });
  }

  async says(words: string) {
    await this.emit({ type: "response.created" });
    await this.emit({ type: "response.output_item.added" });
    await this.emit({ type: "output_audio_buffer.started" });
    await this.emit({
      type: "response.output_audio_transcript.delta",
      delta: words,
    });
    await this.emit({
      type: "response.done",
      response: { status: "completed", output: [] },
    });
    await this.emit({ type: "output_audio_buffer.stopped" });
  }
}

export const MEDISPEAK_URL = MEDISPEAK;
