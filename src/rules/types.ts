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
  /**
   * #129 — what creating a campaign of this system asks beyond premise/tone/
   * climax: D&D a level band, CoC an era. The concierge asks these, the
   * genesis tool takes them, the bible and the card legality carry them.
   */
  readonly genesisFields: readonly GenesisField[];
  /** What this system supports (the page shows only what works). */
  readonly capabilities: {
    /** Campaigns get a scenario (ADR-0017): the 母本 library, a new one
     *  written in the background, imports. Without it the DM steers by the
     *  template spine (ADR-0007). */
    readonly prep: boolean;
    /** Cards can be made in the vault, outside any campaign (ADR-0016). */
    readonly vault: boolean;
    /** A vault card can be brought to a campaign's seat. */
    readonly seat: boolean;
    /** A card is built in stages, the player rolling their own dice (#84);
     *  otherwise the assistant drafts whole cards. */
    readonly stagedChargen: boolean;
  };
}

/** One thing a campaign of this system is created with (#129). */
export interface GenesisField {
  readonly key: "levelBand" | "era";
  /** How the concierge asks for it. */
  readonly ask: string;
  /** Must be given (else the campaign isn't created). */
  readonly required: boolean;
}
