import type { i18n } from "i18next";

const english = new WeakMap<i18n, Map<string, Reverse>>();

interface Reverse {
  exact: Map<string, string[]>;
  templates: { pattern: RegExp; text: string }[];
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Turns "Save {{count}} items" into a pattern that matches "Save 3 items". */
const toPattern = (template: string) =>
  new RegExp(
    `^${template
      .split(/\{\{.*?\}\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+?")}$`,
  );

function build(i18n: i18n, language: string): Reverse {
  const exact = new Map<string, string[]>();
  const templates: Reverse["templates"] = [];
  const namespaces = [
    i18n.options.defaultNS,
    i18n.options.fallbackNS,
  ].flat() as string[];

  for (const namespace of new Set(namespaces.filter(Boolean))) {
    const local = i18n.getResourceBundle(language, namespace) ?? {};
    const source = i18n.getResourceBundle("en", namespace) ?? {};
    for (const [key, translated] of Object.entries(local)) {
      const text = source[key];
      if (typeof translated !== "string" || typeof text !== "string") continue;
      const label = clean(translated);
      // A template with no words of its own would match every label.
      if (!label.replace(/\{\{.*?\}\}|[\s\p{P}]/gu, "")) continue;
      if (label.includes("{{"))
        templates.push({ pattern: toPattern(label), text });
      else exact.set(label, [...(exact.get(label) ?? []), text]);
    }
  }
  return { exact, templates };
}

function reverseOf(i18n: i18n) {
  const language = i18n.resolvedLanguage ?? "en";
  const byLanguage = english.get(i18n) ?? new Map<string, Reverse>();
  english.set(i18n, byLanguage);
  const reverse = byLanguage.get(language) ?? build(i18n, language);
  // Before the translations arrive there is nothing worth remembering.
  if (reverse.exact.size) byLanguage.set(language, reverse);
  return reverse;
}

/** Whether this is a fixed label of CARE, not a name or a value in it. */
export const isOwnLabel = (i18n: i18n, label: string) =>
  reverseOf(i18n).exact.has(clean(label));

/**
 * What a label says in English, using CARE's own translations in reverse, so
 * one set of safety rules covers every language. One label can stand for
 * several English texts. Empty means it is not one of CARE's own labels.
 */
export function inEnglish(i18n: i18n, label: string): string[] {
  if ((i18n.resolvedLanguage ?? "en") === "en") return [label];

  const reverse = reverseOf(i18n);
  const wanted = clean(label);
  const found = [
    ...(reverse.exact.get(wanted) ?? []),
    ...reverse.templates
      .filter(({ pattern }) => pattern.test(wanted))
      .map(({ text }) => text),
  ];
  if (found.length) return found;
  // Untranslated labels fall back to English in CARE.
  return /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]*$/u.test(label) ? [label] : [];
}
