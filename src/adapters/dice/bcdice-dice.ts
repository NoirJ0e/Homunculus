import type { DicePort, RollRequest, RollResult } from "../../ports/dice.js";
import type { CardStore } from "../../ports/card-store.js";
import { ruleSystem } from "../../rules/index.js";

/**
 * BcdiceDice — the BCDice-backed {@link DicePort} (ADR-0013), the production
 * mechanical judge. It reads the roller's card from a {@link CardStore} (cards
 * stay ours — BCDice only judges), asks the card's rule system for the command
 * (`checks.compose`), lets BCDice evaluate it, and asks the system what the
 * verdict means (`checks.interpret`, ADR-0019 #133). It knows no system: CoC's
 * bonus dice and D&D's advantage are the systems' words, carried through.
 *
 * BCDice's Opal-internal RNG is sealed behind the injected
 * {@link BcdiceEvaluator} seam, so the engine/AIDM only ever see the port and
 * unit tests stay deterministic. `NativeDice` is this same judge over a seeded
 * offline evaluator.
 */

export type { BcdiceRand, BcdiceEval, BcdiceEvaluator } from "../../ports/dice-expression.js";
import type { BcdiceEvaluator } from "../../ports/dice-expression.js";

export class BcdiceDice implements DicePort {
  constructor(
    private readonly cards: CardStore,
    private readonly evaluator: BcdiceEvaluator,
  ) {}

  async roll(req: RollRequest): Promise<RollResult> {
    const sheet = this.cards.read(req.actorId);
    if (!sheet) {
      throw new Error(`BcdiceDice: no character sheet for "${req.actorId}"`);
    }
    const system = ruleSystem(sheet.system);
    const { actorId, ...check } = req;
    const { command } = system.checks.compose(check, sheet);
    const ev = await this.evaluator.eval(system.bcdiceId, command);
    if (!ev) {
      throw new Error(`BcdiceDice: "${command}" not recognized by ${system.bcdiceId}`);
    }
    const outcome = system.checks.interpret(ev, check, sheet);
    return { actorId, skill: req.skill, ...outcome };
  }
}
