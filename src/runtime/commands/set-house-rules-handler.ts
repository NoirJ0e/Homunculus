import type { CampaignHouseRule, RuleSystem } from "../../domain/campaign.js";
import type { CampaignId } from "../../domain/ids.js";
import { parseRuleIds, type HouseRulePick } from "../house-rules.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * set-house-rules-handler.ts — the owner changes which 村规 the table enables
 * (ADR-0022 #147), before 开场 only: `houseRules` (ids, comma-separated; empty
 * = none) replaces the enabled set with fresh copies of those rules' current
 * versions. Once the table has opened the rules are locked — changing them
 * mid-campaign would leave what they already did unaccounted for; a new
 * campaign is the way to other rules. Owner-scoped by the router.
 */
export interface SetHouseRulesDeps {
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  /** The campaign's rule system; undefined = no such campaign. */
  readonly systemOf: (campaign: CampaignId) => RuleSystem | undefined;
  /** The table has opened once: its 村规 are locked. */
  readonly isLocked: (campaign: CampaignId) => boolean;
  /** The 村规 a player enables for a campaign of this system, copied — or why not. */
  readonly enableHouseRules: (
    player: string,
    system: RuleSystem,
    ids: readonly string[],
  ) => HouseRulePick;
  /** Replace the campaign's enabled 村规. */
  readonly save: (campaign: CampaignId, rules: readonly CampaignHouseRule[]) => void;
  readonly reply: (text: string) => Promise<void>;
}

export const RULES_LOCKED = "已经开场了，村规锁定；要换规则就开一场新团。";

export function createSetHouseRulesHandler(deps: SetHouseRulesDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const campaign = deps.resolveCampaign(event);
    const system = deps.systemOf(campaign);
    if (system === undefined) {
      await deps.reply("没有这场团。");
      return;
    }
    if (deps.isLocked(campaign)) {
      await deps.reply(RULES_LOCKED);
      return;
    }
    const picked = deps.enableHouseRules(
      event.invokerId,
      system,
      parseRuleIds(event.options["houseRules"]),
    );
    if (!picked.ok) {
      await deps.reply(`村规没改：${picked.reason}`);
      return;
    }
    deps.save(campaign, picked.rules);
    await deps.reply(
      picked.rules.length > 0
        ? `本团村规：${picked.rules.map((r) => `「${r.label}」v${r.version}`).join("、")}。`
        : "本团不启用村规。",
    );
  };
}
