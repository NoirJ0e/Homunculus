/**
 * dice-expression.ts — evaluating a dice expression in a rule system (the
 * BCDice seam, ADR-0013): the engine's checks and the player's free /roll
 * both go through it. Port-level so commands don't reach into the adapter
 * (#124); the live implementation is `LibBcdiceEvaluator`.
 */
import type { ShownDie } from "../domain/post.js";

/** One die BCDice rolled, from its `detailedRands` (e.g. `tens_d10` value 30). */
export interface BcdiceRand {
  readonly kind: string;
  readonly sides: number;
  readonly value: number;
}

/** BCDice's structured verdict for one evaluated command. */
export interface BcdiceEval {
  readonly text: string;
  readonly success: boolean;
  readonly failure: boolean;
  readonly critical: boolean;
  readonly fumble: boolean;
  readonly detailedRands: ReadonlyArray<BcdiceRand>;
}

/**
 * The BCDice evaluation seam: load a game system and evaluate one command,
 * returning the structured verdict (or `null` if the system doesn't recognize
 * the command). The real implementation wraps npm `bcdice`; tests stub it.
 */
export interface BcdiceEvaluator {
  eval(systemId: string, command: string): Promise<BcdiceEval | null>;
}

/** #149 — BCDice's dice as the page shows them, read plainly (a system that
 *  reads its dice otherwise — CoC's tens die — says so in `interpret`). */
export function shownDice(rands: ReadonlyArray<BcdiceRand>): ShownDie[] {
  return rands.map((d) => ({ sides: d.sides, face: String(d.value) }));
}
