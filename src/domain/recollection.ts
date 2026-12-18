/**
 * 回忆 (recollection) — what an agent-played character remembers (ADR-0023).
 *
 * Written only by dreaming, from what the character WITNESSED (posts stamped
 * with who was there, #151): never from the ledger or the scenario's truth, so
 * it can be wrong — lied to, biased, misremembered — the way a person is.
 * Every entry cites the posts it came from, by their place in the record (seq);
 * an entry that cites nothing, or a post they didn't witness, is refused.
 */

/** One thing they remember, or believe. */
export interface RecollectionEntry {
  /** "memory": what happened, as they saw it. "belief": what they take to be
   *  true — told by someone, or concluded. */
  readonly kind: "memory" | "belief";
  /** First person, in their own words. */
  readonly text: string;
  /** The posts this comes from (seq = index in the record). */
  readonly cites: readonly number[];
  /** belief: how they came to it (「阿彩说的」「我自己猜的」). */
  readonly source?: string;
  /** belief: how sure they are (「七成」「拿不准」). */
  readonly confidence?: string;
}

export interface Recollection {
  readonly entries: readonly RecollectionEntry[];
  /** The first seq not yet dreamt over: what comes after is still raw. */
  readonly cursor: number;
  /** #156 — how dreams changed who they are (teammates): each change, what it
   *  was before, the posts it rests on, and the cursor it was made at. */
  readonly changelog?: readonly PersonaChange[];
  /** #158 — they died: read-only from here (sealed, never deleted — a D&D
   *  resurrection would unseal it). `at` = the record's length then. */
  readonly sealed?: { readonly at: number };
  /** #159 — the campaigns before this one (an AI teammate brought from its
   *  card): fixed here, never rewritten by this campaign's dreams. */
  readonly past?: readonly PastCampaign[];
}

/**
 * #159 — one campaign a teammate came through, as it is carried to the next:
 * what the book was, how it ended, and what they kept of it (the ending dream's
 * recollection, cites dropped — they pointed into that campaign's record).
 */
export interface PastCampaign {
  readonly campaign: string;
  /** The book's title. */
  readonly title: string;
  /** The ending reached, in words (absent: it stopped without one). */
  readonly ending?: string;
  /** ISO time it ended (or was written back). */
  readonly endedAt: string;
  readonly entries: readonly Omit<RecollectionEntry, "cites">[];
  readonly changelog?: readonly PersonaChange[];
}

export interface PersonaChange {
  readonly kind: "temperament" | "relationship" | "goal";
  readonly subject?: string;
  readonly from?: string;
  readonly to: string;
  readonly cites: readonly number[];
  readonly at: number;
}

export interface DreamCheck {
  readonly accepted: readonly RecollectionEntry[];
  readonly rejected: readonly {
    readonly entry: RecollectionEntry;
    readonly reason: "no-cite" | "not-witnessed";
  }[];
}

/** Keep what a dream wrote only where it cites posts the character witnessed. */
export function checkDream(
  entries: readonly RecollectionEntry[],
  witnessed: ReadonlySet<number>,
): DreamCheck {
  const accepted: RecollectionEntry[] = [];
  const rejected: { entry: RecollectionEntry; reason: "no-cite" | "not-witnessed" }[] = [];
  for (const entry of entries) {
    if (entry.text.trim().length === 0 || entry.cites.length === 0)
      rejected.push({ entry, reason: "no-cite" });
    else if (!entry.cites.every((s) => witnessed.has(s)))
      rejected.push({ entry, reason: "not-witnessed" });
    else accepted.push(entry);
  }
  return { accepted, rejected };
}
