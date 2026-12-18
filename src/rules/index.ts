import type { RuleSystem } from "../domain/campaign.js";
import type { ScenarioTerms } from "../domain/scenario-check.js";
import type { CharacterSheet } from "../domain/sheet.js";
import { coc7 } from "./coc7/index.js";
import { dnd5e } from "./dnd5e/index.js";
import type { RuleSystemModule } from "./types.js";

export type {
  ChargenAction,
  ChargenButton,
  ChargenCandidate,
  ChargenFinish,
  ChargenMode,
  ChargenModule,
  ChargenSnapshot,
  PersonaDraft,
  RuleSystemModule,
  SheetModule,
  StagedChargen,
  StageReply,
  CheckModifier,
  CheckLadder,
  CheckModule,
  CheckOutcome,
  CheckSpec,
  Difficulty,
  BookModule,
  BookSection,
  Vocabulary,
} from "./types.js";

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

/** #134 — what the scenario checker is told about a book's system: what a
 *  player character is called, and the sections only its books have. */
export function scenarioTerms(id?: string): ScenarioTerms {
  const r = ruleSystem(id);
  return { character: r.vocabulary.character, sections: r.books?.sections ?? [] };
}

/** Whether an id names a registered system. */
export const isRuleSystem = (id: string): id is RuleSystem => RULE_SYSTEMS.some((s) => s.id === id);

/**
 * A card read off disk, as its system's sheet (#131) — old `{system, skills}`
 * shapes included; `undefined` if it isn't a sheet of a known system. A card
 * with no `system` is the default system's (cards have always carried one).
 */
export function readSheet(raw: unknown): CharacterSheet | undefined {
  const system =
    typeof raw === "object" && raw !== null ? (raw as { system?: unknown }).system : undefined;
  if (system !== undefined && (typeof system !== "string" || !isRuleSystem(system)))
    return undefined;
  return ruleSystem(system).sheet.normalize(raw);
}
