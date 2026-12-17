import type { RuleSystem } from "./campaign.js";

/**
 * sheet.ts — the mechanical character sheet, one shape per rule system
 * (ADR-0019, #131). The cards stay ours: the dice authority (BCDice, ADR-0013)
 * reads them to resolve checks, it never owns them. `system` tells the shapes
 * apart; whatever reads a field of one system narrows on it first. The field
 * names are the ones cards on disk already use, so they read back unchanged
 * (each system's `sheet.normalize`, src/rules/<id>/sheet.ts).
 */

/** A CoC7 investigator: occupation + 八大属性 + skill percentages. */
export interface Coc7Sheet {
  readonly system: "coc7";
  /** The investigator's occupation (e.g. "记者"). */
  readonly occupation?: string;
  /** 八大属性 `{力量,体质,体型,敏捷,外貌,智力,意志,教育}`. Optional: legacy
   *  `{system, skills}` cards have none. */
  readonly attributes?: Record<string, number>;
  /** Skill percentages `{ 侦查: 60 }` — what a CoC7 check rolls against. */
  readonly skills: Record<string, number>;
  /** Current sanity (理智). */
  readonly sanity?: number;
  /** Luck (幸运) — a rolled value, not a skill (#82). */
  readonly luck?: number;
}

/** A D&D5e adventurer: race + class + level + six abilities + proficiencies. */
export interface Dnd5eSheet {
  readonly system: "dnd5e";
  /** e.g. "半精灵". */
  readonly race?: string;
  /** e.g. "游侠". */
  readonly characterClass?: string;
  /** Character level — drives the proficiency bonus. */
  readonly level?: number;
  /** Six ability scores `{力量,敏捷,体质,智力,感知,魅力}`. */
  readonly attributes?: Record<string, number>;
  /** Proficient skills / saves — they add the proficiency bonus (the BCDice
   *  adapter folds ability mod + proficiency into the `±mod`). */
  readonly proficiencies?: readonly string[];
  /** Legacy per-skill d20 modifiers — NativeDice (the offline fallback) adds
   *  them; BCDice derives D&D checks from `attributes` + `proficiencies`. */
  readonly modifiers?: Record<string, number>;
}

/** A character sheet — which one, `system` says. */
export type CharacterSheet = Coc7Sheet | Dnd5eSheet;

/** The sheet shape for one system. */
export type SheetOf<S extends RuleSystem> = Extract<CharacterSheet, { readonly system: S }>;
