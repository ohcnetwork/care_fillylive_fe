/** What a language is called in another one, or in itself. */
export const languageName = (code: string, locale = code) =>
  new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
