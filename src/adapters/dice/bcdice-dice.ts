import type { DicePort, DiceSumResult, RollRequest, RollResult } from "../../ports/dice.js";
import type { ActorId } from "../../domain/ids.js";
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
import { shownDice, type BcdiceEval, type BcdiceEvaluator } from "../../ports/dice-expression.js";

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
    const { command, times = 1 } = system.checks.compose(check, sheet);
    // #145 — a chain (CoC7 「连续 N 次大成功」) rolls again while each roll
    // succeeds; the first miss ends it.
    const evs: BcdiceEval[] = [];
    while (evs.length < times) {
      const ev = await this.evaluator.eval(system.bcdiceId, command);
      if (!ev) {
        throw new Error(`BcdiceDice: "${command}" not recognized by ${system.bcdiceId}`);
      }
      evs.push(ev);
      if (!ev.success) break;
    }
    const outcome = system.checks.interpret(evs, check, sheet);
    const dice = outcome.dice ?? evs.map((ev) => shownDice(ev.detailedRands));
    return { actorId, skill: req.skill, ...outcome, dice };
  }

  /** #150 — plain dice (an expression `call_roll` already checked), in the
   *  actor's system; BCDice writes the line, its last number is the total. */
  async rollDice(actor: ActorId, expr: string): Promise<DiceSumResult> {
    const sheet = this.cards.read(actor);
    const system = sheet ? ruleSystem(sheet.system).bcdiceId : "DiceBot";
    const ev = await this.evaluator.eval(system, expr);
    const total = Number(/(-?\d+)\s*$/.exec(ev?.text ?? "")?.[1]);
    if (!ev || !Number.isFinite(total)) {
      throw new Error(`BcdiceDice: "${expr}" not recognized by ${system}`);
    }
    return { total, detail: ev.text, dice: [shownDice(ev.detailedRands)] };
  }
}
