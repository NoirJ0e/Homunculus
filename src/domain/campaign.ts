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
  /** ADR-0022 #147 — the 村规 this table enabled, each as it stood when
   *  enabled (later edits to the rule don't reach it); #140 — 机制村规 too.
   *  Absent: none. */
  readonly houseRules?: readonly CampaignHouseRule[];
}

/**
 * A 文字村规 as a campaign keeps it (ADR-0022 #147): a copy of the version
 * that was current when it was enabled — the way a campaign keeps its copy of
 * the book. Its texts go into the prompts: the DM's, the agent-played
 * characters' (npc), the card assistant's (chargen).
 */
export interface CampaignHouseRule {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly text: { readonly dm: string; readonly npc?: string; readonly chargen?: string };
  /** ADR-0022 #140 — a 机制村规 (written in code, `src/rules/house/`): what it
   *  does beyond its text comes from the module of this id. */
  readonly mechanical?: true;
}
