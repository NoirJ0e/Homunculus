import type { CheckMode } from "../domain/agent.js";
import type { ActorId } from "../domain/ids.js";
import type { ThrownDice } from "../domain/post.js";

/**
 * Dice port — the dice/rules authority (ADR-0001, ADR-0002, ADR-0013). The dice
 * authority owns mechanical resolution and is the sole writer of mechanical
 * state; the AIDM only reads. The production implementation is BCDice in-process
 * (ADR-0013); `NativeDice` remains the offline/test fallback on the same port.
 * What a roll means — the command, the success levels, what the extra dice do —
 * is the rule system's (`checks`, ADR-0019 #133); the port carries the
 * system's words without knowing them.
 *
 * Historically named `SealDicePort` after the planned SealDice sidecar (ADR-0001);
 * renamed to `DicePort` once ADR-0013 dropped SealDice for BCDice.
 */
export interface RollRequest {
  readonly actorId: ActorId;
  readonly skill: string;
  /**
   * The difficulty, in the rule system's own terms (its `checks.difficulty`):
   * CoC7 `hard` / `extreme`, D&D5e the DC or AC. Absent → the system's default.
   */
  readonly difficulty?: string;
  /** What kind of roll (check / attack / save); absent → "check". */
  readonly mode?: CheckMode;
  /**
   * The extra dice the roller declared — one of the system's `checks.modifiers`
   * ids (e.g. CoC7 `bonus` / `penalty`). Absent → a straight roll.
   */
  readonly modifier?: string;
}

export interface RollResult {
  readonly actorId: ActorId;
  readonly skill: string;
  readonly total: number;
  readonly success: boolean;
  /** The system's success level (CoC7 critical / extreme / hard / regular /
   *  fail / fumble; D&D5e crit / hit / miss / success / fail / fumble). */
  readonly tier?: string;
  /** Human-readable roll breakdown, e.g. "CC<=60 → 37 → 成功（侦查）". */
  readonly detail: string;
  /** #149 — the dice as they landed, for the page to show. */
  readonly dice?: ThrownDice;
}

/** #150 — a plain roll's outcome: its total, the dice line, the dice. */
export interface DiceSumResult {
  readonly total: number;
  /** e.g. 「(1D6+1D4) ＞ 4[4]+2[2] ＞ 6」. */
  readonly detail: string;
  readonly dice: ThrownDice;
}

export interface DicePort {
  roll(req: RollRequest): Promise<RollResult>;
  /** #150 — roll plain dice for an actor (`call_roll`: 理智损失, 伤害), in
   *  the actor's rule system. Absent: the table can't roll them. */
  rollDice?(actor: ActorId, expr: string): Promise<DiceSumResult>;
}
