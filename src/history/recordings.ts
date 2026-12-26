/**
 * What was said to Filly lately, kept in this browser only, so it can be played
 * or used again. It is a convenience: where the browser has no room for it or
 * does not allow it, everything else goes on without.
 */
import type { Mode } from "@/lib/config";

const DATABASE = "care_fillylive";
/** What is known about each recording. */
const RECORDINGS = "recordings";
/** Its sound, in the pieces it came in, so a crash loses only the last one. */
const PARTS = "parts";

// They hold what patients say, so little is kept and not for long.
export const KEPT_HOURS = 48;
export const KEPT_COUNT = 20;
const KEPT_BYTES = 400 * 1024 * 1024;

/** What is known about a call. It changes while the call goes on. */
export interface Facts {
  /** CARE's id of it, which it is filed under there and in Medispeak. */
  sessionId: string;
  mode: Mode;
  /** How many times somebody spoke. */
  segments: number;
  /** Whether Filly got to the end of it. */
  isDone: boolean;
}

export interface Recording extends Facts {
  id: string;
  /** The clinician who made it. On a shared computer others can't see it. */
  userId: string;
  /** Whose record was open, if any. */
  patientId: string | null;
  from: "call" | "file";
  startedAt: number;
  durationMs: number;
  bytes: number;
}

export type Origin = Pick<Recording, "userId" | "patientId" | "from">;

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
export const update = (id: string, facts: Facts) =>
  transact("readwrite", async (recordings) => {
    const saved = await resultOf<Recording | undefined>(recordings.get(id));
    if (saved) recordings.put({ ...saved, ...facts });
  });

/** Adds sound to a recording, which begins with its first part. */
export const append = (recording: Recording, part: Blob) =>
  transact("readwrite", async (recordings, parts) => {
    const saved = await resultOf<Recording | undefined>(
      recordings.get(recording.id),
    );
    recordings.put({ ...recording, bytes: (saved?.bytes ?? 0) + part.size });
    parts.add(part, [
      recording.id,
      await resultOf(parts.count(partsOf(recording.id))),
    ]);
  });

/** All of its sound, or null when it is gone. */
export const load = (id: string) =>
  transact("readonly", async (_, parts) => {
    const blobs = await resultOf<Blob[]>(parts.getAll(partsOf(id)));
    return blobs.length ? new Blob(blobs, { type: blobs[0].type }) : null;
  });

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
