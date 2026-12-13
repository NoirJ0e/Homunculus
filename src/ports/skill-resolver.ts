import type { RuleSystem } from "../domain/campaign.js";
import type { SkillEntry } from "../domain/skills.js";

/**
 * SkillResolverPort — maps whatever a GM (or player) called a check ("目击",
 * "Spot", "roll str") to one STANDARD entry of the campaign's system (#81), or
 * refuses with candidates so the caller can re-ask with a standard name. A check
 * never silently falls through to a value of 0 again.
 *
 * Production: exact match first, then a typed-decision judge (TypeSafe Jev via
 * OpenRouter) above a confidence threshold; without a judge (no key, or it
 * failed) a non-exact name is refused.
 */
export type SkillResolution =
  | {
      readonly ok: true;
      readonly entry: SkillEntry;
      /** How it was decided: an exact spelling, or the judge model. */
      readonly via: "exact" | "judge";
      /** The judge's confidence (0–1); absent for an exact match. */
      readonly confidence?: number;
    }
  | {
      readonly ok: false;
      /** Best guesses (the judge's top picks), possibly empty. */
      readonly candidates: readonly SkillEntry[];
    };

export interface SkillResolverPort {
  resolve(system: RuleSystem, text: string): Promise<SkillResolution>;
}
