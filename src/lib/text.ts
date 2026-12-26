/** For comparing what was asked for with what the screen says. */
export const simplify = (text: string) =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `quote` is in `text`, whatever the punctuation. */
export function quotes(text: string, quote: string) {
  const bare = (words: string) =>
    ` ${simplify(words.replace(/[^\p{L}\p{M}\p{N}]+/gu, " "))} `;
  return !!quote.trim() && bare(text).includes(bare(quote));
}

/** Whether `text` has these words, whole: "25 mg" does not mention "5 mg". */
export const mentions = (text: string, words: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}.,])${escape(simplify(words))}(?![\\p{L}\\p{N}])`,
    "u",
  ).test(simplify(text));
