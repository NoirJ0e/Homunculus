import type { RuleSystem } from "../domain/campaign.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { PersonaSeed } from "../domain/soul.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #130 capabilities →
 * #131 sheet → …).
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
  /** The character sheet: its defaults, presets, how it reads (#131). */
  readonly sheet: SheetModule;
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

/**
 * A system's character sheet (ADR-0019 卡面, #131): the standard card, the
 * archetype presets (sheet and persona, this system's only — a D&D table asking
 * for 「医生」 never lands on CoC's doctor), how a card is shown, what the card
 * verifier is told this system allows, and reading a card from disk.
 *
 * Methods take a sheet of THIS system: callers ask the sheet's own module,
 * `ruleSystem(sheet.system).sheet.summary(sheet)`.
 */
export interface SheetModule<S extends CharacterSheet = CharacterSheet> {
  /** The standard card — the default archetype's preset (same reference). */
  defaultSheet(): S;
  /** Archetype → sheet (CoC7 occupations, D&D5e classes). */
  readonly presets: Readonly<Record<string, S>>;
  /** The archetype an empty seat gets (调查员 / 战士) — a key of both tables. */
  readonly defaultArchetype: string;
  /** Archetype → one-click persona (ADR-0006), same keys as {@link presets}. */
  readonly personaPresets: Readonly<Record<string, PersonaSeed>>;
  /** What the character is, in a word or two (「记者」「半精灵 游侠 3 级」) —
   *  shown beside the name. */
  headline(sheet: S): string | undefined;
  /** The sheet as display lines (「属性：力量 50、…」) — the one rendering the
   *  verifier, the seat assistant, the vault page and the adaptation roster use. */
  summary(sheet: S): readonly string[];
  /** What this character is strong at, as display lines (CoC: occupation and
   *  skills of 50+) — the adaptation reads only these, so the table's real
   *  strengths aren't drowned in base values. */
  strengths(sheet: S): readonly string[];
  /** The card verifier's rules for this system (bullet lines): which
   *  character options are legal, and what a complete card carries. */
  readonly legalityRules: { readonly options: string; readonly structure: string };
  /** A card read from disk (old shapes included) as this system's sheet;
   *  `undefined` if it isn't one. */
  normalize(raw: unknown): S | undefined;
}
