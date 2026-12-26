import { type Page, type Request, type Route, expect } from "@playwright/test";

import { installVoice } from "./voice";

export const MEDISPEAK_URL = "http://medispeak.test/api/v2";
const RESPONSES = `${MEDISPEAK_URL}/scribe_sessions/s1/responses`;

/** Silence between two things said. After 0.6 seconds the first one is over. */
const PAUSE_MS = 1_500;

/** Some tools take long, but nobody should wait longer than they do. */
const OFTEN = { timeout: 40_000, intervals: [50] };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

interface Item {
  type: string;
  role?: string;
  content?: { text: string }[];
  call_id?: string;
  output?: string;
  summary?: string;
}

/** What Medispeak is asked for: the next step of a conversation. */
interface Step {
  instructions: string;
  tools: { name: string }[];
  items: Item[];
}

const textOf = ({ output, content = [] }: Item) =>
  output ?? content.map(({ text }) => text).join("");

/** What the model knows of a control from the line it got on it. */
function listed(line: string) {
  const [, ref, name] = /^(e\d+) \S+ ("(?:[^"\\]|\\.)*")/.exec(line)!;
  return { ref, name: JSON.parse(name) as string };
}

/** The samples in a request to write something out. */
function soundIn(form: string) {
  const [boundary] = form.split("\r\n", 1);
  const from = form.indexOf("data", form.indexOf("WAVEfmt ")) + 8;
  return form.slice(from, form.indexOf(`\r\n${boundary}`, from));
}

/**
 * Stands in for Medispeak and the two models behind it. Tests say what the
 * clinician says and what the model decides. The microphone, the speech
 * detector and everything after it are real.
 */
export class Model {
  /** What the plugin asked CARE for when the call began. */
  session: { mode: string; language: string[] } | null = null;
  /** What was sent to be written out, as raw form data. */
  utterances: string[] = [];
  /** The number that each of those came with, also those sent too early. */
  turns: string[] = [];
  /** How often a pause was not the end, so that more was sent after it. */
  superseded = 0;
  /** The tokens that were used. */
  tokens: string[] = [];
  /** How many steps the model was asked for. */
  steps = 0;
  /** How often something was sent to be written out, or refused. */
  #sent = 0;
  /** Set to refuse the next request, or every one. */
  refuse: { status: number; code?: string; once?: boolean } | null = null;
  #words: (string | null)[] = [];
  #text: string | null = "";
  #waiting: { route: Route; step: Step }[] = [];
  #latest: Step | null = null;
  #ids = 0;
  #lastTalk = 0;

  constructor(private readonly page: Page) {}

  async install() {
    await this.page.addInitScript(installVoice);
    // A step that Filly gave up needs no answer.
    this.page.on("requestfailed", (request) => this.#forget(request));
    await this.page.route(
      "**/api/care_filly/v1/medispeak/sessions",
      (route) => {
        this.session = route.request().postDataJSON();
        return route.fulfill({
          json: {
            session_id: "care1",
            medispeak_session_id: "s1",
            token: "mss_test",
          },
        });
      },
    );
    await this.page.route(`${RESPONSES}**`, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS")
        return route.fulfill({ headers: CORS });
      this.tokens.push(request.headers().authorization);
      if (request.url() !== RESPONSES) this.#sent++;
      if (this.refuse) {
        const { status, code, once } = this.refuse;
        if (once) this.refuse = null;
        return this.#refuse(route, status, code);
      }
      if (request.url() === RESPONSES) {
        this.#latest = request.postDataJSON() as Step;
        this.#waiting.push({ route, step: this.#latest });
        return this.steps++;
      }
      const text = this.#write(request.postDataBuffer()!.toString("latin1"));
      if (text === null) return this.#refuse(route, 502, "provider_error");
      return route.fulfill({ headers: CORS, json: { text } });
    });
  }

  /** The next words, or the same ones for what was sent before it was over. */
  #write(form: string) {
    const last = this.utterances.at(-1);
    const before = last && soundIn(last);
    const now = soundIn(form);
    this.turns.push(/name="turn"\s+(\d+)/.exec(form)![1]);
    if (before && now.startsWith(before)) {
      if (now.length > before.length) this.superseded++;
      this.utterances.pop();
    } else this.#text = this.#words.shift() ?? "";
    this.utterances.push(form);
    return this.#text;
  }

  #refuse(route: Route, status: number, code?: string) {
    return route.fulfill({ status, headers: CORS, json: { error: { code } } });
  }

  #forget(request: Request) {
    this.#waiting = this.#waiting.filter(
      ({ route }) => route.request() !== request,
    );
  }

  /**
   * The clinician says this. Empty is only noise, and null could not be
   * written out.
   */
  async hears(words: string | null = "", ms = 900) {
    this.finds(words);
    // Any sooner, and it would still be part of the last thing they said.
    const quiet = Date.now() - this.#lastTalk;
    if (quiet < PAUSE_MS) await this.page.waitForTimeout(PAUSE_MS - quiet);
    const sent = this.#sent;
    // Slower than they are, so the next answer is to a step that knows of this.
    if (words !== "") this.#waiting = [];
    await this.talk(ms);
    if (words === "") return;
    await expect
      .poll(() => this.#sent, { message: "it was heard", ...OFTEN })
      .toBeGreaterThan(sent);
  }

  /** Their answer to a question, after the time it takes to react. */
  async answers(words: string | null) {
    await this.page.waitForTimeout(700);
    await this.hears(words);
  }

  /** What the next pieces of speech turn out to be. */
  finds(...words: (string | null)[]) {
    this.#words.push(...words);
  }

  async talk(ms = 900) {
    await this.page.evaluate((ms) => window.talk(ms), ms);
    this.#lastTalk = Date.now();
  }

  /** The languages that the last thing said may be in. */
  languages() {
    const fields = this.utterances
      .at(-1)!
      .matchAll(/name="languages\[\]"\s+(\w+)/g);
    return [...fields].map(([, code]) => code);
  }

  /** What the hospital can keep about the last thing Filly did. */
  async summary() {
    const { items } = await this.asked();
    return items.findLast(({ type }) => type === "function_call_output")!
      .summary;
  }

  /** Whether the model is being waited for. */
  get isAsked() {
    return this.#waiting.length > 0;
  }

  /** Waits until the model is asked for a step, without answering. */
  async asked() {
    await expect
      .poll(() => this.isAsked, {
        message: "the model was asked for a step",
        ...OFTEN,
      })
      .toBe(true);
    return this.#waiting[0].step;
  }

  /** The last result a tool gave, or the last thing that was said. */
  async last() {
    return textOf((await this.asked()).items.at(-1)!);
  }

  /** Text the plugin told the model outside of tool results. */
  told() {
    return (this.#latest?.items ?? [])
      .filter(({ role }) => role === "system")
      .map(textOf)
      .join("\n---\n");
  }

  /** The latest reference of a control, from anything the model was told. */
  async ref(control: RegExp) {
    return (await this.control(control)).ref;
  }

  /** The same with its name, which is what it takes to press it. */
  async control(control: RegExp) {
    const { items } = await this.asked();
    const line = items
      .map(textOf)
      .join("\n")
      .split("\n")
      .findLast((line) => control.test(line) && /^e\d+ /.test(line));
    expect(line, `the model was told about ${control}`).toBeDefined();
    return listed(line!);
  }

  /** The model calls a tool. Returns what the tool answered. */
  async calls(name: string, args: object = {}) {
    return this.answerTo(await this.asks(name, args));
  }

  async asks(name: string, args: object = {}) {
    return (await this.decides([name, args]))[0];
  }

  /** The next step is to call these tools. Returns the ids of the calls. */
  async decides(...calls: [name: string, args?: object][]) {
    const output = calls.map(([name, args = {}]) => ({
      type: "function_call",
      name,
      call_id: `call_${++this.#ids}`,
      arguments: JSON.stringify(
        name === "fill_form" ? { no_place: [], ...args } : args,
      ),
    }));
    await this.#answer(output);
    return output.map(({ call_id }) => call_id);
  }

  /** What a tool answered. The model is told with the next step. */
  async answerTo(id: string) {
    const find = () =>
      this.#latest?.items.find(
        ({ type, call_id }) =>
          type === "function_call_output" && call_id === id,
      )?.output;
    await expect
      .poll(find, { message: "the tool answered", ...OFTEN })
      .toBeDefined();
    return find()!;
  }

  /** The next step is only to say this. */
  writes(text: string) {
    const content = [{ type: "output_text", text }];
    return this.#answer([{ type: "message", role: "assistant", content }]);
  }

  /** The next step fails, like when too much was asked at once. */
  async fails() {
    await this.asked();
    await this.#refuse(this.#waiting.shift()!.route, 502, "provider_error");
  }

  async #answer(output: object[]) {
    await this.asked();
    const { route } = this.#waiting.shift()!;
    await route.fulfill({ headers: CORS, json: { output } });
  }
}
