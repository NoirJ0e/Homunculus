/**
 * forced-dice.ts — a {@link DicePort} whose every roll lands on a chosen
 * success level (#141/#142: the bench hands the DM「死胡同上的大成功」or「威逼
 * 的普通成功」on purpose). It is the real judge — {@link NativeDice}, the
 * system composing the command and reading the verdict — with the d100 picked:
 * it tries each face 1..100 against the roller's card and keeps the faces that
 * reach the tier, then rolls the middle one. So the detail the DM sees is a
 * genuine roll line (「CC<=45 → 23 → 成功（潜行）」), consistent with the card.
 */
import { NativeDice } from "../../src/adapters/dice/native-dice.js";
import type { CardStore } from "../../src/ports/card-store.js";
import type { ActorId } from "../../src/domain/ids.js";
import type { DicePort, DiceSumResult, RollRequest, RollResult } from "../../src/ports/dice.js";

export class ForcedDice implements DicePort {
  constructor(
    private readonly cards: CardStore,
    /** The system's tier (CoC: critical | extreme | hard | regular | fail | fumble). */
    private readonly tier: string,
    /** Told of each roll as it resolves. */
    private readonly onRoll?: (result: RollResult) => void,
  ) {}

  async roll(req: RollRequest): Promise<RollResult> {
    // `face:30` — that exact d100 (a tier alone can't say 「reached regular but
    // not the hard the check asked for」: both read as fail).
    const face = /^face:(\d+)$/.exec(this.tier)?.[1];
    if (face !== undefined) {
      const r = await new NativeDice(this.cards, () => (Number(face) - 1) / 100 + 1e-6).roll(req);
      this.onRoll?.(r);
      return r;
    }
    const hits: RollResult[] = [];
    for (let face = 1; face <= 100; face++) {
      // NativeEvaluator's d100 is floor(rng × 100) + 1: this rng rolls `face`.
      const r = await new NativeDice(this.cards, () => (face - 1) / 100 + 1e-6).roll(req);
      if (r.tier === this.tier) hits.push(r);
    }
    const r = hits[Math.floor((hits.length - 1) / 2)];
    if (r === undefined)
      throw new Error(`ForcedDice: no roll of 「${req.skill}」 reaches 「${this.tier}」`);
    this.onRoll?.(r);
    return r;
  }

  /** #150 — plain dice (理智损失, 伤害) aren't forced: each lands mid-range. */
  rollDice(actor: ActorId, expr: string): Promise<DiceSumResult> {
    return new NativeDice(this.cards, () => 0.5).rollDice(actor, expr);
  }
}
