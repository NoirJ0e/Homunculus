import type { CampaignId } from "../domain/ids.js";

/**
 * Resource store (ADR-0022 #140): what each character holds under the table's
 * 机制村规 — 「暂存的大成功」 1 — kept with the campaign's runtime state, not on
 * the card: it lasts this campaign only, and survives a restart.
 */

/** One character's holdings: resource id → how many (absent = 0). */
export type Holdings = Readonly<Record<string, number>>;

/** A campaign's: actor id → their holdings. */
export type CharacterResources = Readonly<Record<string, Holdings>>;

export interface ResourceStore {
  /** The campaign's holdings; undefined = nobody holds anything yet. */
  get(campaign: CampaignId): CharacterResources | undefined;
  set(campaign: CampaignId, resources: CharacterResources): void;
}
