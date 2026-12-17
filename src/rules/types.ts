import type { RuleSystem } from "../domain/campaign.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #130 capabilities →
 * …).
 */
export interface RuleSystemModule {
  readonly id: RuleSystem;
  /** Full name (「克苏鲁的呼唤第 7 版」). */
  readonly label: string;
  /** Short name (「CoC7」). */
  readonly shortLabel: string;
  /** BCDice's game-system id. */
  readonly bcdiceId: string;
  /** One line: what playing it is like, what a character is (the writing
   *  and card assistants say it). */
  readonly pitch: string;
  /** What this system supports (the page shows only what works). */
  readonly capabilities: {
    /** The prep agents can write a book for it (ADR-0020: a campaign is
     *  opened from a book, so without books it can't be played yet). */
    readonly writeBooks: boolean;
    /** Cards can be made in the vault, outside any campaign (ADR-0016). */
    readonly vault: boolean;
    /** A vault card can be brought to a campaign's seat. */
    readonly seat: boolean;
    /** A card is built in stages, the player rolling their own dice (#84);
     *  otherwise the assistant drafts whole cards. */
    readonly stagedChargen: boolean;
  };
}
