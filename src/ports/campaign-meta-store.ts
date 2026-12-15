import type { CampaignId } from "../domain/ids.js";

/**
 * Per-campaign meta that is neither bible nor roster (ADR-0012): the campaign
 * OWNER (whose id the `isOwner` authority predicate checks for owner-scoped
 * commands) and its lobby title. Captured at genesis — the local player who
 * opened the campaign owns it (#65); `set-roster` still claims an owner-less
 * campaign (pre-#65 data).
 */
export interface CampaignMeta {
  /** The campaign owner's id (the local player in the Web substrate). */
  readonly ownerId: string;
  /** Display name for the lobby list (the premise, set at genesis). */
  readonly title?: string;
  /** ADR-0017 #100 — the owner chose to see the whole scenario (default:
   *  blindbox — they play with the rest of the table). */
  readonly spoiler?: boolean;
}

export interface CampaignMetaStore {
  get(campaign: CampaignId): CampaignMeta | undefined;
  set(campaign: CampaignId, meta: CampaignMeta): void;
}
