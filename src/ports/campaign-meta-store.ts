import type { CampaignId } from "../domain/ids.js";

/**
 * Per-campaign meta that is neither setup nor roster (ADR-0012): the campaign
 * OWNER (whose id the `isOwner` authority predicate checks for owner-scoped
 * commands) and its lobby title. Captured when it is opened — the player who
 * opened the campaign owns it (#65); `set-roster` still claims an owner-less
 * campaign (pre-#65 data).
 */
export interface CampaignMeta {
  /** The campaign owner's id (the local player in the Web substrate). */
  readonly ownerId: string;
  /** Display name for the lobby list (the book's title, set when opened). */
  readonly title?: string;
  /** ADR-0017 #100 — the owner chose to see the whole scenario (default:
   *  blindbox — they play with the rest of the table). */
  readonly spoiler?: boolean;
  /** ADR-0022 #147 — when the table first opened (开场). From then on its
   *  村规 are locked, across restarts too. */
  readonly startedAt?: string;
}

export interface CampaignMetaStore {
  get(campaign: CampaignId): CampaignMeta | undefined;
  set(campaign: CampaignId, meta: CampaignMeta): void;
}
