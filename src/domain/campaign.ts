/**
 * The rule system a campaign runs under. ORTHOGONAL to tone/genre: you can run a
 * 克系恐怖 (CoC-flavoured) game under D&D5e. The system is what decides which
 * CHARACTER OPTIONS are legal — a half-elf ranger is a D&D5e construct that has
 * no meaning under CoC7 (which has occupations + stats, no races/classes). The
 * card verifier checks card-vs-SYSTEM fit, not card-vs-tone.
 */
export type RuleSystem = "coc7" | "dnd5e";

/**
 * CampaignSetup — what a campaign is set up as, copied from its book when it
 * is opened (ADR-0020): the rule system and the setting. All NON-secret —
 * players know it; the card verifier adjudicates against it. The story itself
 * is the campaign's scenario copy, not here.
 */
export interface CampaignSetup {
  /** The book's rule system. */
  readonly system: RuleSystem;
  /** Tonal genre (e.g. "克系恐怖"). Flavour, not a legality axis. */
  readonly tone: string;
  /** The era / setting (CoC: 「1920 年代波士顿」). */
  readonly era?: string;
  /** [minLevel, maxLevel] power band — systems with levels only. */
  readonly levelBand?: readonly [number, number];
  /** Residual bucket for bespoke mechanics — essentially empty in v1. */
  readonly bespokeRules?: Record<string, unknown>;
}
