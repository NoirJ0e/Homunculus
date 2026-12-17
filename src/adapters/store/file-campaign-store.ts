import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { campaignId } from "../../domain/ids.js";
import type { CampaignId } from "../../domain/ids.js";
import type { CampaignSetup } from "../../domain/campaign.js";
import type { CampaignStore } from "../../ports/campaign-store.js";
import { campaignDir, readJsonFile, writeFileEnsuringDir } from "./layout.js";

/**
 * File-backed {@link CampaignStore}: the setup lives at
 * `<dataDir>/campaigns/<campaignId>/bible.json` (ADR-0012; the name is from
 * when it held the whole campaign bible). Campaign-keyed per call so one
 * instance serves all campaigns. Inject `dataDir` for tests.
 */
export class FileCampaignStore implements CampaignStore {
  constructor(private readonly dataDir: string) {}

  get(campaign: CampaignId): CampaignSetup | undefined {
    const json = readJsonFile(this.pathFor(campaign));
    if (json === undefined) return undefined;
    // A file from before ADR-0020 also carries the old bible's spine and
    // secret: only the setup is read back.
    const { system, tone, era, levelBand, bespokeRules } = JSON.parse(json) as CampaignSetup;
    return {
      system,
      tone,
      ...(era !== undefined && { era }),
      ...(levelBand !== undefined && { levelBand }),
      ...(bespokeRules !== undefined && { bespokeRules }),
    };
  }

  set(campaign: CampaignId, setup: CampaignSetup): void {
    writeFileEnsuringDir(this.pathFor(campaign), JSON.stringify(setup));
  }

  /** Every campaign with a setup on record (the lobby list). */
  list(): CampaignId[] {
    const root = join(this.dataDir, "campaigns");
    if (!existsSync(root)) return [];
    return readdirSync(root)
      .map((d) => campaignId(d))
      .filter((c) => existsSync(this.pathFor(c)));
  }

  private pathFor(campaign: CampaignId): string {
    return join(campaignDir(this.dataDir, campaign), "bible.json");
  }
}
