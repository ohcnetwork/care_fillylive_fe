import { callCare } from "@/lib/care";
import type { Settings } from "@/lib/settings";
import type { Brief } from "@/voice/responses";

/** Why a call could not start or had to end, as the UI explains it. */
export type Ending =
  | "microphone"
  | "microphone_lost"
  | "not_listening"
  | "not_allowed"
  | "not_set_up"
  | "limit"
  | "time_limit"
  | "idle"
  | "file_unreadable"
  | "file_silent"
  | "file_too_long"
  | "failed";

export class CallFailed extends Error {
  constructor(readonly ending: Ending) {
    super(ending);
  }
}

interface Message {
  type: "message";
  role: "user" | "system" | "assistant";
  content: { type: string; text: string }[];
}

export interface FunctionCall {
  type: "function_call";
  name: string;
  call_id: string;
  arguments: string;
}

interface FunctionCallOutput {
  type: "function_call_output";
  call_id: string;
  output: string;
  /** For the hospital's records, if it keeps any. The model never sees it. */
  summary?: string;
}

/** Part of a conversation, in the shape of OpenAI's Responses API. */
export type Item = Message | FunctionCall | FunctionCallOutput;

/** After this the clinician is better off saying it again. */
const PATIENCE_MS = 30_000;

const CODES: Record<string, Ending> = {
  responses_not_configured: "not_set_up",
  session_expired: "time_limit",
  usage_limit_exceeded: "limit",
  insufficient_credit: "limit",
};

const failed = () => {
  throw new CallFailed("failed");
};

async function read<T>(request: Promise<Response>) {
  const response = await request.catch(failed);
  if (response.ok) return (await response.json()) as T;
  if (response.status === 403) throw new CallFailed("not_allowed");
  const body = await response.json().catch(() => null);
  throw new CallFailed(CODES[body?.error?.code] ?? "failed");
}

const SESSIONS = "/api/care_filly/v1/medispeak/sessions";

/**
 * One session: CARE vouches for the clinician, Medispeak writes out what they
 * say and asks the model what is next.
 */
export class MedispeakSession {
  private constructor(
    /** Medispeak's number for it. */
    readonly id: string,
    private readonly careId: string,
    private readonly url: string,
    private token: string,
  ) {}

  static async create(
    { medispeakUrl, languages }: Settings,
    facilityId: string,
    signal: AbortSignal,
  ) {
    const session = await read<{
      session_id: string;
      medispeak_session_id: string;
      token: string;
    }>(
      callCare(SESSIONS, {
        method: "POST",
        signal,
        body: JSON.stringify({
          facility_id: facilityId,
          mode: "responses",
          language: languages,
        }),
      }),
    );
    return new MedispeakSession(
      session.medispeak_session_id,
      session.session_id,
      `${medispeakUrl}/scribe_sessions/${session.medispeak_session_id}/responses`,
      session.token,
    );
  }

  /**
   * What was said in a recording. Empty when that was nothing. All that is sent
   * for the same `turn` is the same speech, and the longest of it counts.
   */
  async transcribe(
    recording: Blob,
    turn: number,
    languages: string[],
    signal: AbortSignal,
  ) {
    const body = new FormData();
    body.append("audio", recording, "speech.wav");
    body.append("turn", String(turn));
    for (const language of languages) body.append("languages[]", language);
    const url = `${this.url}/utterances`;
    const { text } = await this.#post<{ text: string }>(url, body, signal);
    return text;
  }

  /** What to say or call next in this conversation. */
  async decide(
    conversation: Omit<Brief, "languages"> & { items: Item[] },
    signal: AbortSignal,
  ) {
    const body = JSON.stringify(conversation);
    const { output } = await this.#post<{ output: Item[] }>(
      this.url,
      body,
      signal,
    );
    return output;
  }

  #post<T>(url: string, body: BodyInit, signal: AbortSignal) {
    const until = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE_MS)]);
    const attempt = () => {
      const headers: HeadersInit = { Authorization: `Bearer ${this.token}` };
      if (typeof body === "string")
        headers["Content-Type"] = "application/json";
      return fetch(url, { method: "POST", headers, body, signal: until });
    };
    return read<T>(
      attempt().then(async (response) => {
        if (response.status !== 401) return response;
        // A token lasts a quarter of an hour, and a call can go on for longer.
        await this.#renew();
        return attempt();
      }),
    );
  }

  async #renew() {
    const { token } = await read<{ token: string }>(
      callCare(`${SESSIONS}/${this.careId}/token`, { method: "POST" }),
    );
    this.token = token;
  }
}
