/// <reference types="vite/client" />

/** Where the build puts the speech detector, seen from its scripts. */
declare const __VAD_PATH__: string;

/** In browsers already, but not yet in TypeScript's own types. */
interface FocusOptions {
  focusVisible?: boolean;
}

interface ImportMetaEnv {
  /** ISO 639-1 codes, for sites whose plugin config names no languages. */
  readonly REACT_FILLY_LANGUAGES?: string;
}
