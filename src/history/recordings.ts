import { PIECE_TYPE, joinPieces, msOf } from "@/voice/wav";

/**
 * What was said to Filly lately, kept in this browser only, so it can be played
 * or used again. It is a convenience: where the browser has no room for it or
 * does not allow it, everything else goes on without.
 */

const DATABASE = "care_fillylive";
/** What is known about each recording. */
const RECORDINGS = "recordings";
/** Its sound: each piece of speech by itself, without the silence between. */
const PARTS = "parts";

// They hold what patients say, so little is kept and not for long.
export const KEPT_HOURS = 48;
export const KEPT_COUNT = 20;
const KEPT_BYTES = 400 * 1024 * 1024;

export interface Recording {
  id: string;
  /** The clinician who made it. On a shared computer others can't see it. */
  userId: string;
  /** Whose record was open, if any. */
  patientId: string | null;
  from: "call" | "file";
  startedAt: number;
  /** Medispeak's number for the session it was last used in. */
  sessionId: string;
  /** How many pieces of speech there are, and how long and large together. */
  segments: number;
  durationMs: number;
  bytes: number;
  /** Whether a form was open while they spoke, which it could fill in again. */
  isInForm: boolean;
  /** Whether Filly got to the end of it. */
  isDone: boolean;
}

export type Origin = Pick<Recording, "userId" | "patientId" | "from">;

const NOTHING = { segments: 0, durationMs: 0, bytes: 0, isInForm: false };

const resultOf = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let database: Promise<IDBDatabase> | null = null;

function open() {
  if (database) return database;
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(RECORDINGS, { keyPath: "id" });
    request.result.createObjectStore(PARTS);
  };
  database = resultOf(request);
  // Next time it may work.
  database.catch(() => (database = null));
  return database;
}

/** Runs `work` on both stores. Resolves once all of it is written. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (recordings: IDBObjectStore, parts: IDBObjectStore) => Promise<T>,
) {
  const transaction = (await open()).transaction([RECORDINGS, PARTS], mode);
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  const result = await work(
    transaction.objectStore(RECORDINGS),
    transaction.objectStore(PARTS),
  );
  await done;
  return result;
}

const partsOf = (id: string) => IDBKeyRange.bound([id], [id, []]);

/** Notes something about a recording that is still there. */
export const update = (id: string, facts: Partial<Recording>) =>
  transact("readwrite", async (recordings) => {
    const saved = await resultOf<Recording | undefined>(recordings.get(id));
    if (saved) recordings.put({ ...saved, ...facts });
  });

/** Adds speech to a recording, which begins with the first of it. */
export const append = (
  started: Origin &
    Pick<Recording, "id" | "startedAt" | "sessionId" | "isInForm">,
  pieces: Blob[],
) =>
  transact("readwrite", async (recordings, parts) => {
    const { id } = started;
    const saved = await resultOf<Recording | undefined>(recordings.get(id));
    const { segments, durationMs, bytes, isInForm } = saved ?? NOTHING;
    pieces.forEach((piece, i) => parts.add(piece, [id, segments + i]));
    recordings.put({
      ...started,
      segments: segments + pieces.length,
      durationMs: durationMs + msOf(pieces),
      bytes: pieces.reduce((sum, { size }) => sum + size, bytes),
      isInForm: started.isInForm || isInForm,
      isDone: false,
    });
  });

/** All of its sound, or null when it is gone. */
export async function load(id: string) {
  const pieces = await transact("readonly", (_, parts) =>
    resultOf<Blob[]>(parts.getAll(partsOf(id))),
  );
  if (!pieces.length) return null;
  if (pieces.length === 1) return pieces[0];
  const [{ type }] = pieces;
  // Before 28 December 2026 the microphone was recorded whole, or a file kept.
  if (type !== PIECE_TYPE) return new Blob(pieces, { type });
  return joinPieces(pieces);
}

export const remove = (...ids: string[]) =>
  transact("readwrite", async (recordings, parts) => {
    for (const id of ids) {
      recordings.delete(id);
      parts.delete(partsOf(id));
    }
  });

const all = () =>
  transact("readonly", (recordings) =>
    resultOf<Recording[]>(recordings.getAll()),
  );

/** One clinician's recordings, the latest first. */
export const list = async (userId: string) =>
  (await all())
    .filter((recording) => recording.userId === userId)
    .sort((a, b) => b.startedAt - a.startedAt);

/** Deletes what is too old, whoever made it, and what one clinician has too many of. */
export async function tidy(userId: string) {
  const oldest = Date.now() - KEPT_HOURS * 60 * 60 * 1_000;
  let bytes = 0;
  const tooMany = (await list(userId)).filter((recording, i) => {
    bytes += recording.bytes;
    return i >= KEPT_COUNT || bytes > KEPT_BYTES;
  });
  const tooOld = (await all()).filter(({ startedAt }) => startedAt < oldest);
  await remove(...[...tooOld, ...tooMany].map(({ id }) => id));
}
