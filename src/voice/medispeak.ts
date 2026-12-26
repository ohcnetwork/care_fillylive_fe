import { callCare } from "@/lib/care";
import type { Settings } from "@/lib/settings";
import type { Brief } from "@/voice/call";
import type { Usage } from "@/voice/usage";

/** Why a call could not start or had to end, as the UI explains it. */
export type Ending =
  | "microphone"
  | "not_allowed"
  | "not_set_up"
  | "limit"
  | "time_limit"
  | "replaced"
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

interface LiveCall {
  id: string | number;
  status: string;
  end_reason: string | null;
}

export interface Offer extends Brief {
  sdp: string;
  /** Left out: the one Medispeak is set to. */
  voice?: string;
  output: "audio" | "text";
}

/** Part of a conversation, in the shape of OpenAI's Realtime API. */
export interface Item {
  type: "message" | "function_call" | "function_call_output";
  role?: "user" | "system" | "assistant";
  content?: { type: string; text: string }[];
}

export interface FunctionCall extends Item {
  type: "function_call";
  name: string;
  call_id: string;
  arguments: string;
}

/** After this the clinician is better off saying it again. */
const PATIENCE_MS = 30_000;

const CODES: Record<string, Ending> = {
  live_not_configured: "not_set_up",
  plan_not_configured: "not_set_up",
  session_expired: "time_limit",
  usage_limit_exceeded: "limit",
  insufficient_credit: "limit",
};

const END_REASONS: Record<string, Ending> = {
  time_limit: "time_limit",
  usage_limit: "limit",
  replaced: "replaced",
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
 * One voice session: CARE vouches for the clinician, Medispeak opens a call or
 * takes each step of plan mode.
 */
export class MedispeakSession {
  #callUrl = "";

  private constructor(
    /** CARE's own id for it. */
    readonly id: string,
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
          mode: "live",
          language: languages,
        }),
      }),
    );
    return new MedispeakSession(
      session.session_id,
      `${medispeakUrl}/scribe_sessions/${session.medispeak_session_id}`,
      session.token,
    );
  }

  async #fetch(url: string, options: RequestInit) {
    const attempt = () => {
      const headers: HeadersInit = { Authorization: `Bearer ${this.token}` };
      if (typeof options.body === "string")
        headers["Content-Type"] = "application/json";
      return fetch(url, { ...options, headers });
    };
    const response = await attempt();
    if (response.status !== 401) return response;
    // A token lasts a quarter of an hour, and plan mode can go on for longer.
    const renewed = await read<{ token: string }>(
      callCare(`${SESSIONS}/${this.id}/token`, { method: "POST" }),
    );
    this.token = renewed.token;
    return attempt();
  }

  /** Returns the speech provider's answer to the browser's offer. */
  async open(offer: Offer, signal: AbortSignal) {
    const call = await read<LiveCall & { sdp: string; token: string }>(
      this.#fetch(`${this.url}/live_calls`, {
        method: "POST",
        signal,
        body: JSON.stringify(offer),
      }),
    );
    // Outlasts the call, which the first one may not.
    this.token = call.token;
    this.#callUrl = `${this.url}/live_calls/${call.id}`;
    return call.sdp;
  }

  /** Tells Medispeak what was used. Returns why the call must end, if so. */
  async report({ totals }: Usage, finished = false): Promise<Ending | null> {
    if (!this.#callUrl) return null;
    const call = await read<LiveCall>(
      this.#fetch(this.#callUrl, {
        method: "PATCH",
        // Still gets through when the page is closing.
        keepalive: true,
        body: JSON.stringify({ usage: totals, finished }),
      }),
    );
    if (call.status !== "ended") return null;
    return END_REASONS[call.end_reason ?? ""] ?? "failed";
  }

  /** Plan mode: what was said in a recording. Empty when that was nothing. */
  async transcribe(recording: Blob, languages: string[], signal: AbortSignal) {
    const body = new FormData();
    body.append("audio", recording, "speech.wav");
    for (const language of languages) body.append("languages[]", language);
    const { text } = await this.#plan<{ text: string }>(
      "utterances",
      body,
      signal,
    );
    return text;
  }

  /** Plan mode: what to say or call next in this conversation. */
  async decide(
    conversation: Omit<Brief, "languages"> & { items: Item[] },
    signal: AbortSignal,
  ) {
    const body = JSON.stringify(conversation);
    const { output } = await this.#plan<{ output: Item[] }>(
      "steps",
      body,
      signal,
    );
    return output;
  }

  #plan<T>(what: string, body: BodyInit, signal: AbortSignal) {
    return read<T>(
      this.#fetch(`${this.url}/plan/${what}`, {
        method: "POST",
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE_MS)]),
      }),
    );
  }
}
