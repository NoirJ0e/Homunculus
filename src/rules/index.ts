import type { RuleSystem } from "../domain/campaign.js";
import { coc7 } from "./coc7/index.js";
import { dnd5e } from "./dnd5e/index.js";
import type { RuleSystemModule } from "./types.js";

export type { RuleSystemModule } from "./types.js";

/**
 * index.ts — the rule-system registry (ADR-0019). Asked whenever something
 * depends on a campaign's system; `DEFAULT_SYSTEM` is the one place that says
 * what "no campaign yet" means (it used to be six `?? "coc7"`s).
 */
export const RULE_SYSTEMS: readonly RuleSystemModule[] = [coc7, dnd5e];

export const DEFAULT_SYSTEM: RuleSystem = "coc7";

/** A system's module; an unknown or missing id is the default system. */
export function ruleSystem(id?: string): RuleSystemModule {
  return (
    RULE_SYSTEMS.find((s) => s.id === id) ?? RULE_SYSTEMS.find((s) => s.id === DEFAULT_SYSTEM)!
  );
}

/** Whether an id names a registered system. */
export const isRuleSystem = (id: string): id is RuleSystem => RULE_SYSTEMS.some((s) => s.id === id);
