import type { CampaignHouseRule, RuleSystem } from "../../domain/campaign.js";
import type { CampaignId } from "../../domain/ids.js";
import { onShelfOf, type LibraryEntry, type ScenarioLibrary } from "../../ports/scenario-store.js";
import { parseRuleIds, type HouseRulePick } from "../house-rules.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * open-campaign-handler.ts — 「用这本开团」(ADR-0020 #136): a campaign starts
 * from a book on the invoker's shelf, at the version they picked (the latest
 * when none). The book decides the rule system; the invoker owns the new
 * campaign and is seated in it; their page goes to it.
 *
 * ADR-0022 #147 — with the 村规 they ticked (`houseRules`: ids, comma-
 * separated): each must be one they can see and that applies to the book's
 * system, or nothing opens and the reply says which one wouldn't do.
 */
export interface OpenCampaignDeps {
  readonly library: ScenarioLibrary;
  /** Make the campaign from this version of the book, with the 村规 it
   *  enables (copied); returns its id. */
  readonly open: (
    owner: string,
    book: LibraryEntry,
    houseRules: readonly CampaignHouseRule[],
  ) => CampaignId;
  /** The 村规 a player enables for a campaign of this system, copied — or why not. */
  readonly enableHouseRules?: (
    player: string,
    system: RuleSystem,
    ids: readonly string[],
  ) => HouseRulePick;
  /** Send the invoker's page to the new campaign. */
  readonly goto: (campaign: CampaignId) => void;
  readonly reply: (text: string) => Promise<void>;
}

export function createOpenCampaignHandler(deps: OpenCampaignDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const id = event.options["book"];
    const raw = event.options["version"];
    const version = raw === undefined || raw === "" ? undefined : Number(raw);
    const book =
      id === undefined || (version !== undefined && !Number.isInteger(version))
        ? undefined
        : deps.library.get(id, version);
    // Someone else's private book is not on this shelf: say only that it isn't there.
    if (!book || !onShelfOf(book, event.invokerId)) {
      await deps.reply("书架上没有这本。");
      return;
    }
    const ids = parseRuleIds(event.options["houseRules"]);
    let rules: readonly CampaignHouseRule[] = [];
    if (ids.length > 0) {
      const picked = deps.enableHouseRules?.(event.invokerId, book.system, ids) ?? {
        ok: false as const,
        reason: "这里启用不了村规。",
      };
      if (!picked.ok) {
        await deps.reply(`没开团：${picked.reason}`);
        return;
      }
      rules = picked.rules;
    }
    deps.goto(deps.open(event.invokerId, book, rules));
  };
}
