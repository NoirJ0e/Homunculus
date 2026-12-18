import type { ZodRawShape } from "zod";
import type { RuleSystem } from "../../domain/campaign.js";
import type { CharacterSheet } from "../../domain/sheet.js";
import type { HouseRuleText } from "../../ports/house-rule-store.js";
import type { Holdings } from "../../ports/resource-store.js";
import type { CheckModule, CheckOutcome, CheckSpec } from "../types.js";

/**
 * types.ts — what a 机制村规 is to the table (ADR-0022 #140): a house rule
 * written in code, that changes how play works, not only what the prompts
 * say. It is listed, enabled (copied by id + version) and locked at 开场 like
 * a 文字村规, and its text goes into the same prompts; on top, it may hook
 * into the engine at these points — each optional, each one concrete:
 *
 *   - resources: a counter each character keeps (with a cap), this campaign only;
 *   - tools:     DM tools (「发放一个暂存的大成功」) that read and change them;
 *   - afterRoll: a choice offered to the roller once a roll is made, before
 *                the DM hears it (the result waits at the roller until chosen).
 *
 * A new rule of the same kind is one module under `src/rules/house/`.
 */
export interface MechanicalHouseRule {
  /** Stable id (ASCII) — what a campaign's setup keeps. */
  readonly id: string;
  /** Its name (「暂存的大成功」). */
  readonly label: string;
  /** Bumped when what it does or says changes; a campaign records the one
   *  it enabled. */
  readonly version: number;
  /** The systems it applies to: it is offered only to their campaigns. */
  readonly systems: readonly RuleSystem[];
  /** What it adds to the prompts, as a 文字村规's (#147). */
  readonly text: HouseRuleText;
  readonly resources?: readonly HouseResource[];
  readonly tools?: readonly HouseRuleTool[];
  /** After a roll: the choice its roller may make, or undefined for none. */
  afterRoll?(roll: RollContext): RollOffer | undefined;
}

/** A counter each character keeps under a rule (「暂存的大成功」, at most 1). */
export interface HouseResource {
  readonly id: string;
  readonly label: string;
  readonly max: number;
}

/** A DM tool a rule adds. Parameter names must be ASCII (the model API's
 *  rule); `run` gets what they validated to. */
export interface HouseRuleTool {
  readonly name: string;
  readonly description: string;
  readonly params: ZodRawShape;
  run(args: Readonly<Record<string, unknown>>, table: HouseToolContext): HouseToolReply;
}

/** What a rule's tool can see and do at its table. */
export interface HouseToolContext {
  /** A character at the table, by name; undefined = no one there by that id. */
  nameOf(actor: string): string | undefined;
  /** What a character holds. */
  held(actor: string): Holdings;
  /** Change a character's count of one of the rule's resources by `delta`,
   *  kept within 0..its max; returns the count now. */
  add(actor: string, resource: string, delta: number): number;
}

/** What the DM is told back (`ok: false` = refused, and why). */
export interface HouseToolReply {
  readonly ok: boolean;
  readonly text: string;
}

/** A roll just made, as an after-roll hook sees it. */
export interface RollContext {
  readonly outcome: CheckOutcome;
  readonly check: CheckSpec;
  /** The campaign's system's checks (its ladder, its words). */
  readonly checks: CheckModule;
  readonly sheet: CharacterSheet;
  /** What the roller holds. */
  readonly held: Holdings;
}

/** A choice put to the roller before the result goes to the DM. */
export interface RollOffer {
  /** The take button (「用掉它：失败 → 成功」). */
  readonly take: string;
  /** The other button (「不用」). */
  readonly decline: string;
  /** The question in a sentence, for an AI teammate's agent. */
  readonly question: string;
  /** The roll if taken: what the DM is then given. */
  readonly outcome: CheckOutcome;
  /** The line the table sees when it is taken. */
  readonly note: string;
  /** What taking it costs: resource id → count. */
  readonly spend: Holdings;
}
