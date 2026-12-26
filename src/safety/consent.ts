/**
 * Decides whether spoken words are a clear yes. Every word has to belong to a
 * yes and nothing may be asked, so "yes, but change the dose" and "is it okay?"
 * both fail. The clinician can always press the button instead.
 *
 * Words cover CARE's six languages, in their own script and in Latin letters.
 */
const YES = new Set(
  [
    "yes yeah yep yup ok okay sure confirm confirmed",
    "हाँ हां जी haan han haa ji",
    "അതെ ശരി ഉവ്വ് ഓക്കേ athe sheri",
    "ஆம் ஆமா ஆமாம் சரி ஓகே aam aama sari",
    "ಹೌದು ಸರಿ ಓಕೆ howdu haudu",
    "होय हो hoy",
  ]
    .join(" ")
    .split(" "),
);

/** Phrases that are a yes only as a whole. */
const YES_PHRASES =
  /^(please )?(go ahead|do it|save it|submit it|send it|press it)( please| now)?$/;

const HARMLESS = new Set(
  [
    "please go ahead do it that that's thats right fine good now save",
    "submit press send filly thank thanks you",
    "ठीक है कर दो करो दीजिए सेव theek hai kar do karo",
    "ചെയ്യൂ ചെയ്തോളൂ സേവ് cheyyu",
    "செய் செய்யுங்கள் சேவ் seyyunga",
    "ಮಾಡಿ ಸೇವ್ maadi",
    "ठीक आहे करा kara",
  ]
    .join(" ")
    .split(" "),
);

/** A yes made of two words that mean little by themselves. */
const YES_OPENINGS = /^(ठीक है|theek hai|ठीक आहे)( |$)/;

const MAX_WORDS = 8;

const wordsOf = (said: string) =>
  said
    .toLowerCase()
    .replaceAll("’", "'")
    // Invisible, and only sometimes there between the same letters.
    .replace(/[\u200c\u200d]/g, "")
    .split(/[^\p{L}\p{M}\p{N}']+/u)
    .filter(Boolean);

export function isClearYes(said: string) {
  if (/[?？]/.test(said)) return false;
  const words = wordsOf(said);
  const phrase = words.join(" ");
  if (YES_PHRASES.test(phrase)) return true;
  return (
    words.length <= MAX_WORDS &&
    (words.some((word) => YES.has(word)) || YES_OPENINGS.test(phrase)) &&
    words.every((word) => YES.has(word) || HARMLESS.has(word))
  );
}

/** "Save" and "submit". The other scripts add endings, so those are stems. */
const SAVE = new Set(["save", "submit"]);
const SAVE_STEMS =
  /^(?:सेव|सबमिट|सहेज|जतन|സേവ|സബ്മിറ്റ|സൂക്ഷിക്ക|சேவ்|சப்மிட்|சேமி|ಸೇವ್|ಸಬ್ಮಿಟ್|ಉಳಿಸ)/u;

/** Anything that could turn the request around. */
const NOT =
  /^(?:no|not|don't|dont|never|wait|stop|later|cancel|before|without|unless|मत|नहीं|ना|नको|नका|വേണ്ട|.*രുത്|வேண்டாம்|.*ாதே|.*ாதீர்கள்|ಬೇಡ|.*ಬೇಡಿ)$/u;

/** Said while Filly works, these mean that it has to stop right there. */
const STOP =
  /(?:^| )(?:wait|stop|cancel|don't|dont|hold on|no no|leave (?:it|that)|रुक|रुको|रुकिए|मत|थांब|थांबा|नको|(?:നിർ|നിര്)ത്ത(?:്|ൂ)|വേണ്ട|മതി|நிறுத்து|நிறுத்துங்க|நிறுத்துங்கள்|வேண்டாம்|போதும்|ನಿಲ್ಲಿಸು|ನಿಲ್ಲಿಸಿ|ಬೇಡ|ಸಾಕು)(?: |$)/u;
/** Further on in more words than this it is mostly about the patient. */
const SHORT = 5;

export function isStop(said: string) {
  const words = wordsOf(said);
  const start = words.length > SHORT ? words.slice(0, 2) : words;
  return STOP.test(start.join(" "));
}

/** What happens to a draft. "Save it" never means one of these. */
const DRAFTS = new Set(["discard", "resume"]);

/**
 * Whether these words name what the button does, or ask to save where it does
 * that. A miss only means that Filly asks, so when in doubt this says no.
 */
export function asksFor(verbs: string[], said: string) {
  const words = wordsOf(said);
  const saves = !verbs.some((verb) => DRAFTS.has(verb));
  return (
    !words.some((word) => NOT.test(word)) &&
    words.some(
      (word) =>
        verbs.includes(word) ||
        (saves && (SAVE.has(word) || SAVE_STEMS.test(word))),
    )
  );
}
