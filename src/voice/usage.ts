interface TokenDetails {
  text_tokens?: number;
  audio_tokens?: number;
}

export interface ResponseUsage {
  input_token_details?: TokenDetails & {
    cached_tokens?: number;
    cached_tokens_details?: TokenDetails;
  };
  output_token_details?: TokenDetails;
}

/** Running totals for the call, in the shape Medispeak meters. */
export class Usage {
  readonly totals = {
    text_input: 0,
    audio_input: 0,
    cached_input: 0,
    text_output: 0,
    audio_output: 0,
    transcription_seconds: 0,
  };

  addResponse({ input_token_details, output_token_details }: ResponseUsage) {
    const input = input_token_details ?? {};
    const cached = input.cached_tokens_details ?? {};
    // Cached tokens cost far less, so they are counted once, separately.
    this.totals.text_input +=
      (input.text_tokens ?? 0) - (cached.text_tokens ?? 0);
    this.totals.audio_input +=
      (input.audio_tokens ?? 0) - (cached.audio_tokens ?? 0);
    this.totals.cached_input += input.cached_tokens ?? 0;
    this.totals.text_output += output_token_details?.text_tokens ?? 0;
    this.totals.audio_output += output_token_details?.audio_tokens ?? 0;
  }

  addTranscription(seconds = 0) {
    this.totals.transcription_seconds += seconds;
  }
}
