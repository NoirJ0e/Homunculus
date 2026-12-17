import type { RuleSystem } from "../domain/campaign.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #129 genesis fields →
 * #130 capabilities → …).
 */
export interface RuleSystemModule {
  readonly id: RuleSystem;
  /** Full name (「克苏鲁的呼唤第 7 版」). */
  readonly label: string;
  /** Short name (「CoC7」). */
  readonly shortLabel: string;
  /** BCDice's game-system id. */
  readonly bcdiceId: string;
  /** One line for the concierge: what playing it is like, what a character is. */
  readonly pitch: string;
  /** What this system supports (the page shows only what works). */
  readonly capabilities: {
    /** Cards can be made in the vault, outside any campaign (ADR-0016). */
    readonly vault: boolean;
  };
}
