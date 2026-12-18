import type { CampaignId, ActorId } from "../domain/ids.js";
import type { Recollection, RecollectionEntry } from "../domain/recollection.js";

/**
 * Dreaming (ADR-0023 #152): a character digests what it witnessed into its
 * recollection, offline, in its own words.
 *
 * What a dream is given is exactly this — who they are, what they remembered,
 * and the posts they witnessed since. There is no field for the ledger, the
 * scenario's truth or anything the DM alone knows: a dream cannot correct a
 * lie the character was told, because it never sees the truth.
 */
export interface DreamLine {
  /** Its place in the record — what entries cite. */
  readonly seq: number;
  /** Who said it, by name. */
  readonly speaker: string;
  readonly prose: string;
  /** Who was there, by name. */
  readonly present: readonly string[];
}

export interface DreamInput {
  readonly name: string;
  /** Who they are: the same identity their turns are played from. */
  readonly persona: string;
  /** An AI teammate, or a scenario character (ADR-0018). */
  readonly kind: "investigator" | "character";
  /** What they remembered before tonight. */
  readonly previous: readonly RecollectionEntry[];
  /** What they witnessed since. */
  readonly lines: readonly DreamLine[];
  /** #154 — the campaign has ended: fold it down to what is worth carrying. */
  readonly ending?: true;
}

export interface Dreamer {
  /** Their whole recollection, rewritten: the old merged with the new. */
  dream(input: DreamInput): Promise<readonly RecollectionEntry[]>;
}

/** Where each character's recollection is kept, per campaign. */
export interface RecollectionStore {
  load(campaign: CampaignId, actor: ActorId): Recollection | undefined;
  save(campaign: CampaignId, actor: ActorId, recollection: Recollection): void;
  /** #155 — every character's recollection in a campaign. */
  list(campaign: CampaignId): { actor: ActorId; recollection: Recollection }[];
}
