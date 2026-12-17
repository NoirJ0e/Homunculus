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

/** How the DM steers a table (ADR-0019 #130). */
export type Steering = "scenario" | "spine";

/**
 * A table steers by its prepared scenario when it has one; otherwise by the
 * template spine (ADR-0007) — every campaign has a bible, so no table is left
 * with neither. A system without prep never has a scenario.
 */
export function steeringFor(system: string | undefined, hasScenario: boolean): Steering {
  return ruleSystem(system).capabilities.prep && hasScenario ? "scenario" : "spine";
}
