import type { RuleSystem } from "../domain/campaign.js";
import type { SystemSectionName } from "../domain/scenario.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { PersonaSeed } from "../domain/soul.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #130 capabilities →
 * #131 sheet → #134 vocabulary, books → …).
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
  /** The words the prompts use for it (#134). */
  readonly vocabulary: Vocabulary;
  /** Books written for it (#134); absent = the prep agents can't write one
   *  yet (ADR-0020: a campaign is opened from a book, so it can't be played
   *  yet either). */
  readonly books?: BookModule;
  /** What this system supports (the page shows only what works). */
  readonly capabilities: {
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
  /** The card verifier's rules for this system (bullet lines): which
   *  character options are legal, and what a complete card carries. */
  readonly legalityRules: { readonly options: string; readonly structure: string };
  /** A card read from disk (old shapes included) as this system's sheet;
   *  `undefined` if it isn't one. */
  normalize(raw: unknown): S | undefined;
}

/**
 * The words a system's prompts use (ADR-0019 词汇, #134): the DM, the
 * characters, the writers and the checker say 「调查员」「KP」 at a CoC table
 * and 「冒险者」「DM」 at a D&D one. Only the words some prompt needs.
 */
export interface Vocabulary {
  /** A player character (调查员 / 冒险者). */
  readonly character: string;
  /** What the characters do together, as a verb (查案 / 冒险). */
  readonly pursuit: string;
  /** The game master, as the writers and a book's notes call them (KP / DM). */
  readonly host: string;
  /** A scenario of this system (调查模组 / 冒险模组). */
  readonly module: string;
  /** Its genre in a word, an example of a tone (克系恐怖 / 剑与魔法). */
  readonly genre: string;
}

/**
 * A system's books (ADR-0019 写本, #134): present = the writing assistant
 * offers it and the prep agents can write one. Says what a book of this
 * system has that other systems' books don't.
 */
export interface BookModule {
  /** The era a book is set in when the player doesn't mind (「1920 年代」). */
  readonly defaultEra?: string;
  /** The scenario sections only this system's books have (CoC: 恐怖时刻 and
   *  their sanity loss). A book of this system must have them — its draft
   *  isn't finished and the checker fails without them; other books never do. */
  readonly sections: readonly BookSection[];
}

/** One system-only scenario section — beats placed on a node — and what
 *  each writer is told about it. */
export interface BookSection {
  readonly key: SystemSectionName;
  /** 「恐怖时刻」 */
  readonly label: string;
  /** What the section is, for its writing tool. */
  readonly hint: string;
  /** How to write it well: a line of the craft every writer reads. */
  readonly craft: string;
  /** Full prep: the places specialist writes it alongside them; its line. */
  readonly brief: string;
  /** What the import's patch pass fills in when a module never wrote it. */
  readonly patch: string;
  /** What the red team calls out when it is weak. */
  readonly flaw: string;
}
