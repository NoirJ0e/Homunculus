import type { CheckMode } from "../domain/agent.js";
import type { RuleSystem } from "../domain/campaign.js";
import type { SystemSectionName } from "../domain/scenario.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { Hurt, Vitals } from "../domain/vitals.js";
import type { SkillEntry } from "../domain/skills.js";
import type { ThrownDice } from "../domain/post.js";
import type { DiceNeed } from "../domain/dice-sum.js";
import type { PersonaSeed } from "../domain/soul.js";
import type { ContestNeed } from "../domain/scenario-ledger.js";
import type { ZodRawShape } from "zod";
import type { RollRequest } from "../ports/dice.js";
import type { BcdiceEval } from "../ports/dice-expression.js";

/**
 * types.ts — what a rule system is to the table (ADR-0019). Every decision of
 * the form "this campaign is CoC / D&D, so …" asks its system's module; this
 * interface grows one concern at a time (#128 identity → #130 capabilities →
 * #131 sheet → #132 chargen → #133 checks → #134 vocabulary, books → …).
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
  /** Staged card creation (#132). Absent = cards of this system can't be
   *  made yet: no card room opens, no AI teammate is built in stages. */
  readonly chargen?: ChargenModule;
  /** Checks: the skill list, difficulty, extra dice, the BCDice command and
   *  what its verdict means (#133). */
  readonly checks: CheckModule;
  /** The words the prompts use for it (#134). */
  readonly vocabulary: Vocabulary;
  /** Books written for it (#134); absent = the prep agents can't write one
   *  yet (ADR-0020: a campaign is opened from a book, so it can't be played
   *  yet either). */
  readonly books?: BookModule;
  /** 体力 and death, judged by the engine (ADR-0023 #157). Absent = this
   *  system's characters aren't hurt by the engine yet: the DM narrates. */
  readonly vitals?: VitalsModule;
  /** What this system supports (the page shows only what works). */
  readonly capabilities: {
    /** Cards can be made in the vault, outside any campaign (ADR-0016). */
    readonly vault: boolean;
    /** A vault card can be brought to a campaign's seat. */
    readonly seat: boolean;
  };
}

// ── 体力与死亡 (ADR-0023 #157) ──────────────────────────────────────────────

export interface VitalsModule {
  /** Max HP from the sheet; undefined = the sheet doesn't say. */
  maxHp(sheet: CharacterSheet): number | undefined;
  /** One blow of `amount`: where it leaves them, and what the DM does now. */
  hurt(v: Vitals, amount: number): Hurt;
  /** First aid / medicine kept the dying alive; anyone else is unchanged. */
  stabilize(v: Vitals): Vitals;
  /** The check a dying character makes; failing it kills. */
  readonly dyingCheck: string;
}

// ── staged card creation (ADR-0019 开卡, #132) ─────────────────────────────

/** Who a character is — the same in every system (ADR-0006): what the card
 *  assistant settles with the player before (or after) the numbers. */
export interface PersonaDraft {
  readonly name: string;
  readonly background: string;
  readonly temperament: string;
  readonly goals: readonly string[];
  readonly voice: string;
}

/** What a stage call answers: a fact to report back, or why it was refused. */
export type StageReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly text: string };

/** Who drives the builder: an AI teammate's agent on rails, or a human player
 *  with the card assistant (the order is theirs; the dice are their buttons). */
export type ChargenMode = "agent" | "player";

/** What a card assistant's prompt is told about where the card is made. */
export interface ChargenPromptContext {
  readonly mode: ChargenMode;
  /** A vault card (ADR-0016): made for no campaign — no tone; the player
   *  picks the era. */
  readonly vault: boolean;
  /** The campaign's tone / era / level band (non-secret, from its book). */
  readonly tone?: string;
  readonly era?: string;
  readonly levelBand?: readonly [number, number];
  /** An AI teammate's free-text wish (「我想要个多金的侦探」, #83). */
  readonly request?: string;
}

/**
 * A system's card creation (ADR-0019 开卡, #132): a builder per card, the
 * prompt its assistant works from, and what a fresh card room says first.
 */
export interface ChargenModule {
  /** A fresh card. @param rng uniform in [0, 1) */
  create(rng: () => number, mode: ChargenMode): StagedChargen;
  /** A finished card brought back to life (#88, a vault card seated at a
   *  campaign); `undefined` if the sheet isn't this system's. */
  restore(
    rng: () => number,
    card: { readonly persona: PersonaDraft; readonly sheet: CharacterSheet },
  ): StagedChargen | undefined;
  /** The card assistant's system prompt: this system's rules, stages and
   *  tools, for an AI teammate's agent or a player's assistant. */
  prompt(ctx: ChargenPromptContext): string;
  /** A fresh card room's first message, in a campaign / in the vault. */
  readonly onboarding: { readonly campaign: string; readonly vault: string };
}

/**
 * One card being built. The system decides what is legal; the page renders
 * its {@link snapshot}, the player's buttons call {@link panel}, the assistant
 * gets {@link actions} as tools.
 */
export interface StagedChargen {
  /** A button on the player's panel (their own dice) — an `action` / `arg`
   *  pair from the snapshot's buttons and candidates. */
  panel(action: string, arg?: string): StageReply;
  /** The assistant's tools; `agentOnly` ones go to an AI teammate's agent only. */
  readonly actions: readonly ChargenAction[];
  /** Where the card stands, for the page. */
  snapshot(): ChargenSnapshot;
  /** What is still missing before the card can be submitted (empty = done). */
  missing(): readonly string[];
  /** The finished card, or why not yet. */
  finish(): ChargenFinish;
}

export type ChargenFinish =
  | { readonly ok: true; readonly persona: PersonaDraft; readonly sheet: CharacterSheet }
  | { readonly ok: false; readonly reason: string };

/** A tool the system gives the card assistant. Parameter names must be ASCII
 *  (the model API's rule); `run` gets what the parameters validated to. */
export interface ChargenAction {
  readonly name: string;
  readonly description: string;
  readonly params: ZodRawShape;
  readonly agentOnly?: boolean;
  run(args: Readonly<Record<string, unknown>>): StageReply;
}

/** A button on the card panel: sends `chargen {action, arg}`. */
export interface ChargenButton {
  readonly action: string;
  readonly label: string;
  readonly arg?: string;
  readonly disabled?: boolean;
}

/** What the card panel renders — no system knowledge on the page. */
export interface ChargenSnapshot {
  readonly persona?: PersonaDraft;
  /** The card's name so far (「未命名调查员」 until there is one). */
  readonly title: string;
  /** What the character is, beside the name (「记者」). */
  readonly headline?: string;
  /** The card so far, folded under the name on a phone. */
  readonly sections: readonly { readonly label: string; readonly lines: readonly string[] }[];
  /** Rolled versions to pick one from, each with its own button. */
  readonly candidates: readonly ChargenCandidate[];
  /** The player's own buttons (their dice). */
  readonly buttons: readonly ChargenButton[];
  /** One-line tips beside the buttons (「不想掷骰的话…」). */
  readonly hints: readonly string[];
  readonly missing: readonly string[];
}

export interface ChargenCandidate {
  /** 「第 1 版」 */
  readonly label: string;
  /** 「总和 325」 */
  readonly note?: string;
  readonly summary: string;
  readonly choose: ChargenButton;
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
  /** The roller's check card says it (CoC7 「需要连续 3 次大成功」: they roll
   *  more than once). Absent = the DM's alone (a D&D DC). */
  readonly shown?: boolean;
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
  /** #149 — the dice as the system reads them (CoC: tens die 「30」, the
   *  bonus die not kept marked dropped); absent → BCDice's, read plainly. */
  readonly dice?: ThrownDice;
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
    /** #145 — a social contest's need, worked out by the engine from the
     *  evidence the table holds, as this system's difficulty. Absent = the
     *  system doesn't rate contests by evidence (D&D, deferred): the DM's
     *  difficulty stands. */
    contest?(need: ContestNeed): Difficulty;
  };
  /** The extra dice a roller may declare (none = a straight roll). */
  readonly modifiers: readonly CheckModifier[];
  /** #150 — the dice a roll of this system takes, with that extra-dice
   *  declaration (CoC 1D100, a bonus die one D10 more; D&D 1D20, advantage
   *  2D20) — what the page's dice tray must hold. */
  dice(modifier?: string): DiceNeed;
  /** #144 — the DM's check rules in this system's words. Absent: the
   *  generic wording (its contests aren't rated by evidence — D&D, deferred). */
  readonly dmRules?: {
    /** What its best result is called (CoC 「大成功」). */
    readonly critical: string;
    /** How a social contest's difficulty is set — the engine's ladder for
     *  pressing a key character, the DM's for a favour (prompt lines, `- `
     *  bullets, indented under the contest rule). */
    readonly contests: string;
    /** #150 — what plain dice its players roll at the DM's ask (`call_roll`):
     *  the prompt's examples, in this system's words (CoC 理智损失, 伤害). */
    readonly rolls?: string;
  };
  /** The BCDice command for this roll by this sheet. An unreadable difficulty
   *  rolls at the default (call_check refuses those before they get here).
   *  `times` > 1: the command is rolled that many times in a row and every
   *  roll must succeed (CoC7 「连续 N 次大成功」) — the chain stops at the first
   *  roll BCDice doesn't call a success. Absent = once. */
  compose(check: CheckSpec, sheet: S): { readonly command: string; readonly times?: number };
  /** BCDice's verdicts on that command — one per roll made, in order — as
   *  this system's outcome. */
  interpret(results: readonly BcdiceEval[], check: CheckSpec, sheet: S): CheckOutcome;
  /** ADR-0022 #140 — its results in order, worst to best, and a roll moved
   *  one step up them (what a 机制村规 like 「暂存的大成功」 does). Absent:
   *  this system's results can't be stepped. */
  readonly ladder?: CheckLadder<S>;
}

/** A system's results as a ladder (CoC7 大失败 → 失败 → 成功 → 困难成功 →
 *  极难成功 → 大成功). */
export interface CheckLadder<S extends CharacterSheet = CharacterSheet> {
  /** Worst to best: `id` is an outcome's `tier`, `label` what people are told. */
  readonly tiers: readonly { readonly id: string; readonly label: string }[];
  /** This roll one step up from the level it reached, its success judged
   *  again against the check's difficulty (a step that still misses it is
   *  still a failure); undefined at the top. `detail` is left as it was. */
  raise(outcome: CheckOutcome, check: CheckSpec, sheet: S): CheckOutcome | undefined;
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
