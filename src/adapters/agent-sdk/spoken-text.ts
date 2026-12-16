/**
 * spoken-text.ts — what a character actually says, out of a model reply.
 *
 * A reply sometimes opens with an English note-to-self before the line ("I
 * need to stay in character…" — seen in a #105 rehearsal and at the table).
 * Leading lines without CJK are dropped when CJK follows.
 */
const CJK = /[㐀-鿿]/;

/** For the table: a reply with no CJK at all is kept (a character may well
 *  speak English). */
export function dropNoteToSelf(reply: string): string {
  const lines = reply.split("\n");
  const first = lines.findIndex((l) => CJK.test(l));
  return first <= 0 ? reply : lines.slice(first).join("\n").trim();
}

/** For a rehearsal, where every line is Chinese: no CJK means no line. */
export function spokenLine(reply: string): string {
  const t = reply.trim();
  return CJK.test(t) ? dropNoteToSelf(t).trim() : "";
}
