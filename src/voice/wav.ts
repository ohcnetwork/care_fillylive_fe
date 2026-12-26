/** Every piece of speech is this kind of file, with one channel. */
export const PIECE_TYPE = "audio/wav";
export const SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
/** What comes before the samples in every piece of speech. */
const HEADER = 44;

const soundOf = (piece: Blob) => piece.slice(HEADER);

const lengthOf = (pieces: Blob[]) =>
  pieces.reduce((sum, { size }) => sum + size - HEADER, 0);

export const msOf = (pieces: Blob[]) =>
  (lengthOf(pieces) / BYTES_PER_SAMPLE / SAMPLE_RATE) * 1_000;

/** One sound, of pieces of speech that follow each other. */
export async function joinPieces(pieces: Blob[]) {
  const length = lengthOf(pieces);
  const header = new DataView(await pieces[0].slice(0, HEADER).arrayBuffer());
  // The two places that say how much follows.
  header.setUint32(4, HEADER - 8 + length, true);
  header.setUint32(HEADER - 4, length, true);
  return new Blob([header, ...pieces.map(soundOf)], { type: PIECE_TYPE });
}
