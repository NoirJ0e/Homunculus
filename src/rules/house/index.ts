import type { CampaignHouseRule } from "../../domain/campaign.js";
import { stashedCritical } from "./stashed-critical.js";
import type { MechanicalHouseRule } from "./types.js";

export type {
  HouseResource,
  HouseRuleTool,
  HouseToolContext,
  HouseToolReply,
  MechanicalHouseRule,
  RollContext,
  RollOffer,
} from "./types.js";

/**
 * index.ts — the 机制村规 registry (ADR-0022 #140): the house rules written in
 * code. They are listed beside the 文字村规 for the systems they apply to and
 * enabled the same way; a campaign keeps which (id + version), and the table
 * asks here for what they do.
 */
export const MECHANICAL_HOUSE_RULES: readonly MechanicalHouseRule[] = [stashedCritical];

/** A 机制村规 by id; undefined = not one. */
export const mechanicalRule = (id: string): MechanicalHouseRule | undefined =>
  MECHANICAL_HOUSE_RULES.find((r) => r.id === id);

/** The 机制村规 among a campaign's enabled rules (in their order). */
export const mechanicalRulesOf = (
  rules: readonly CampaignHouseRule[] | undefined,
): MechanicalHouseRule[] =>
  (rules ?? []).flatMap((r) => {
    const m = r.mechanical ? mechanicalRule(r.id) : undefined;
    return m ? [m] : [];
  });
