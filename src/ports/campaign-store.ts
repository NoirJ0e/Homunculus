import type { CampaignId } from "../domain/ids.js";
import type { CampaignSetup } from "../domain/campaign.js";

/**
 * Persistence for each campaign's {@link CampaignSetup} (its book's system and
 * setting, ADR-0020), keyed by campaign (ADR-0012). A campaign exists once its
 * setup is on record.
 */
export interface CampaignStore {
  get(campaign: CampaignId): CampaignSetup | undefined;
  set(campaign: CampaignId, setup: CampaignSetup): void;
}
