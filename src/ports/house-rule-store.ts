import type { RuleSystem } from "../domain/campaign.js";
import type { Visibility } from "./scenario-store.js";

/**
 * House-rule store (ADR-0022): the table's own 文字村规, kept the way books
 * are (ADR-0020) — each has an owner and a visibility, and every edit is a new
 * version (the earlier ones stay: a campaign that enabled one keeps the
 * version it enabled, #147).
 */

/** A house rule — what stays the same across its versions. */
export interface HouseRule {
  readonly id: string;
  /** Its name (「暂存的大成功」). */
  readonly label: string;
  /** The rule systems it applies to (never empty): a CoC rule is not offered
   *  to a D&D campaign. */
  readonly systems: readonly RuleSystem[];
  /** Who wrote it. */
  readonly ownerId: string;
  /** Public rules are everyone's to see and enable; private ones only the owner's. */
  readonly visibility: Visibility;
  readonly createdAt: string;
}

/** The rule's text, per prompt it is added to (ADR-0022). */
export interface HouseRuleText {
  /** For the DM (required, non-empty). */
  readonly dm: string;
  /** For the NPC players. */
  readonly npc?: string;
  /** For the card assistant. */
  readonly chargen?: string;
}

/** One version of a house rule. Versions are kept, never overwritten. */
export interface HouseRuleVersion {
  /** 1, 2, 3… */
  readonly version: number;
  readonly updatedAt: string;
  readonly text: HouseRuleText;
  /** What changed in this version. */
  readonly note?: string;
}

/** A house rule as read: its identity and one version of it. */
export type HouseRuleEntry = HouseRule & HouseRuleVersion;

/** What a new version is made of. The name and systems may change with it;
 *  they are the rule's (its latest), not kept per version — a campaign copies
 *  what it needs when it enables one (#147). */
export interface HouseRuleRevision {
  readonly label: string;
  readonly systems: readonly RuleSystem[];
  readonly text: HouseRuleText;
  readonly note?: string;
}

/** Public rules are everyone's to see; private ones only their owner's (no
 *  viewer = everyone's, for the server itself) — as {@link onShelfOf} for books. */
export const visibleTo = (rule: HouseRule, viewer?: string): boolean =>
  viewer === undefined || rule.visibility === "public" || rule.ownerId === viewer;

export interface HouseRuleStore {
  /** The latest version of each rule `viewer` can see (public + their own;
   *  everyone's when no viewer is given), newest first. */
  list(viewer?: string): HouseRuleEntry[];
  /** One version of a rule; the latest when none is given. */
  get(id: string, version?: number): HouseRuleEntry | undefined;
  /** A rule's versions, oldest first (without their text). */
  versions(id: string): readonly Omit<HouseRuleVersion, "text">[];
  /** A new rule, as version 1. */
  add(rule: HouseRule, first: { readonly text: HouseRuleText }): HouseRuleEntry;
  /** A new version of a rule; the earlier ones stay. */
  revise(id: string, next: HouseRuleRevision): HouseRuleEntry;
  /** Who can see it — the rule's, not a version's. */
  setVisibility(id: string, visibility: Visibility): HouseRuleEntry;
}
