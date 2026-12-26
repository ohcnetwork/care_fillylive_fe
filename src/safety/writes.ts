/**
 * accepted: CARE's server took every change.
 * rejected: it refused at least one.
 * unknown:  it has not answered yet, or a file is still on its way.
 */
export type SaveResult = "accepted" | "rejected" | "unknown";

/**
 * Requests that only look something up or remember a preference. CARE sends
 * some of them by itself when a page opens.
 */
const HARMLESS =
  /\/(?:token\/refresh|availability_stats|get_slots_for_day|retrieve_by_accession_identifier|search|search_retrieve|analyse|by_resources|default_account|preview|preview_search|expand|expand_slug|lookup_code|set_preferences|set_slug_preference|(?:add|remove|clear)_(?:favou?rites?|recent_views?)|live_calls\/\d+)\/?$/;

/** Saves only a file's details. The file itself follows separately. */
const UPLOAD = /\/upload-file\/?$/;

const originOf = (url: string) => new URL(url, location.href).origin;

/** The address of a request that changes something in CARE, or null. */
function changeIn(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : null;
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return null;
  const { origin, pathname } = new URL(
    request?.url ?? input.toString(),
    location.href,
  );
  const care = (window as { CARE_API_URL?: string }).CARE_API_URL ?? "";
  if (origin !== originOf(care) || HARMLESS.test(pathname)) return null;
  return pathname;
}

/**
 * Watches every change CARE sends to its server during a call. A label can
 * mislead and a request cannot, so whatever Filly set off waits here until the
 * clinician agrees to it. What the clinician does by hand is never touched.
 */
export class Writes {
  readonly #fetch = window.fetch;
  /** Whether Filly's was the last hand on the screen. */
  #holding = false;
  #held: ((agreed: boolean) => void)[] = [];
  #results: { result: SaveResult }[] = [];

  constructor(
    ended: AbortSignal,
    private readonly onHeld: () => void,
    /** What CARE shows when the clinician did not agree. */
    private readonly refusal: () => string,
  ) {
    window.fetch = this.#send;
    ended.addEventListener("abort", () => {
      this.pass();
      this.answer(false);
      // Someone may have wrapped ours since; then it just passes things on.
      if (window.fetch === this.#send) window.fetch = this.#fetch;
    });
  }

  hold() {
    this.#holding = true;
  }

  pass() {
    this.#holding = false;
  }

  /** The clinician agreed. Returns how to find out what came of it. */
  allow(): () => SaveResult | null {
    this.pass();
    const results = (this.#results = []) as { result: SaveResult }[];
    return () => {
      if (!results.length) return null;
      const all = results.map(({ result }) => result);
      if (all.includes("rejected")) return "rejected";
      return all.includes("unknown") ? "unknown" : "accepted";
    };
  }

  /** Sends what is waiting, or turns it down. */
  answer(agreed: boolean) {
    for (const answer of this.#held.splice(0)) answer(agreed);
  }

  #send: typeof fetch = async (input, init) => {
    const change = changeIn(input, init);
    if (change === null) return this.#fetch.call(window, input, init);
    if (this.#holding && !(await this.#ask()))
      return Response.json({ detail: this.refusal() }, { status: 403 });

    const write: { result: SaveResult } = { result: "unknown" };
    this.#results.push(write);
    const response = await this.#fetch.call(window, input, init);
    if (!response.ok) write.result = "rejected";
    else if (!UPLOAD.test(change)) write.result = "accepted";
    return response;
  };

  #ask() {
    return new Promise<boolean>((answer) => {
      this.#held.push(answer);
      this.onHeld();
    });
  }
}
