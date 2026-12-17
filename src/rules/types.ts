import type { CheckMode } from "../domain/agent.js";
import type { RuleSystem } from "../domain/campaign.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { SkillEntry } from "../domain/skills.js";
import type { PersonaSeed } from "../domain/soul.js";
import type { RollRequest } from "../ports/dice.js";
import type { BcdiceEval } from "../ports/dice-expression.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #130 capabilities →
 * #131 sheet → #133 checks → …).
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
  /** Checks: the skill list, difficulty, extra dice, the BCDice command and
   *  what its verdict means (#133). */
  readonly checks: CheckModule;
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
  /** The card verifier's rules for this system (bullet lines): which
   *  character options are legal, and what a complete card carries. */
  readonly legalityRules: { readonly options: string; readonly structure: string };
  /** A card read from disk (old shapes included) as this system's sheet;
   *  `undefined` if it isn't one. */
  normalize(raw: unknown): S | undefined;
}

/** One kind of roll a system has (检定 / 攻击 / 豁免). */
export interface CheckModeOption {
  readonly id: CheckMode;
  readonly label: string;
}

/** Extra dice the roller declares (CoC7 奖励骰 / 惩罚骰, D&D5e 优势 / 劣势) —
 *  the check card's buttons; `id` travels as `RollRequest.modifier`. */
export interface CheckModifier {
  readonly id: string;
  readonly label: string;
}

/** A difficulty as its system reads it: `value` is what the pending check
 *  carries (CoC7 `hard`, D&D5e `15`), `label` what people are told (「困难」). */
export interface Difficulty {
  readonly value: string;
  readonly label: string;
}

/** One roll, as the system composes and reads it (the request minus who). */
export type CheckSpec = Omit<RollRequest, "actorId">;

/** What a roll came to: the number, whether it met the difficulty, the
 *  system's success level, and the line the table sees. */
export interface CheckOutcome {
  readonly total: number;
  readonly success: boolean;
  /** CoC7: critical | extreme | hard | regular | fail | fumble;
   *  D&D5e: crit | hit | miss (attacks), success | fail, fumble. */
  readonly tier: string;
  readonly detail: string;
}

/**
 * A system's checks (ADR-0019 检定, #133): the standard skill list, the kinds of
 * roll, how difficulty is said, the extra dice a roller may declare, and the
 * BCDice command for a roll plus what BCDice's verdict means. The engine, the
 * ports and the page carry these words without knowing them; the dice adapter
 * is `compose → BCDice → interpret`.
 *
 * Methods take a sheet of THIS system, like {@link SheetModule}.
 */
export interface CheckModule<S extends CharacterSheet = CharacterSheet> {
  /** The standard check vocabulary (#81). */
  readonly skills: readonly SkillEntry[];
  /** The kinds of roll this system has; the first is the default. */
  readonly modes: readonly CheckModeOption[];
  readonly difficulty: {
    /** What the DM is told about difficulty (prompt lines, `- ` bullets). */
    readonly describe: string;
    /** The same in one phrase (the DM's opening turn). */
    readonly brief: string;
    /** What the DM wrote, as this system's difficulty — or why it isn't one
     *  (a CoC DM writing 「DC 15」). Absent → the default difficulty. */
    parse(raw?: string): Difficulty | { readonly refusal: string };
  };
  /** The extra dice a roller may declare (none = a straight roll). */
  readonly modifiers: readonly CheckModifier[];
  /** The BCDice command for this roll by this sheet. An unreadable difficulty
   *  rolls at the default (call_check refuses those before they get here). */
  compose(check: CheckSpec, sheet: S): { readonly command: string };
  /** BCDice's verdict on that command, as this system's outcome. */
  interpret(result: BcdiceEval, check: CheckSpec, sheet: S): CheckOutcome;
}
