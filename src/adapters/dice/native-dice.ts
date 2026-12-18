import type { CardStore } from "../../ports/card-store.js";
import type { BcdiceEval, BcdiceEvaluator, BcdiceRand } from "../../ports/dice-expression.js";
import { BcdiceDice } from "./bcdice-dice.js";

/**
 * NativeDice — the offline dice/judge (ADR-0001 修订): the same
 * {@link BcdiceDice} judge — the rule system composes the command and reads
 * the verdict (#133) — over {@link NativeEvaluator}, a seeded stand-in for
 * BCDice instead of the library. Replayable runs and tests use it.
 */
export class NativeDice extends BcdiceDice {
  constructor(cards: CardStore, rng: () => number) {
    super(cards, new NativeEvaluator(rng));
  }
}

/**
 * NativeEvaluator — a deterministic {@link BcdiceEvaluator} for the commands
 * the rule systems compose, nothing more: CoC7 `CC(n)<=X[r|h|e|c]` and D&D5e
 * `AR|AT±m>=T[A|D]`. Anything else is unrecognized (`null`), as BCDice would.
 *
 * All randomness flows through the injected `rng: () => number` returning
 * [0,1): no `Math.random`, no clock, no network. The first d100 is one draw
 * (`rng 0.36` → 37), each d20 one draw (`0.55` → 12).
 */
export class NativeEvaluator implements BcdiceEvaluator {
  constructor(private readonly rng: () => number) {}

  async eval(_systemId: string, command: string): Promise<BcdiceEval | null> {
    const cc = /^CC(?:\((-?\d+)\))?<=(\d+)([rhec]?)$/i.exec(command);
    if (cc) return this.coc7(command, Number(cc[1] ?? 0), Number(cc[2]), cc[3]!.toLowerCase());
    const d20 = /^A([RT])([+-]\d+)?>=(\d+)([AD]?)$/i.exec(command);
    if (/^[+-]?(\d*D\d+|\d+)([+-](\d*D\d+|\d+))*$/i.test(command) && /D/i.test(command))
      return this.sum(command);
    if (d20)
      return this.dnd5e(
        command,
        d20[1]!.toUpperCase() === "T",
        Number(d20[2] ?? 0),
        Number(d20[3]),
        d20[4]!.toUpperCase(),
      );
    return null;
  }

  /** #150 — a plain sum, BCDice-style: 「(1D6+1D4) ＞ 4[4]+2[2] ＞ 6」. */
  private sum(command: string): BcdiceEval {
    const rands: BcdiceRand[] = [];
    const parts: string[] = [];
    let total = 0;
    for (const [, sign, count, sides, n] of command.matchAll(/([+-]?)(?:(\d*)D(\d+)|(\d+))/gi)) {
      const k = sign === "-" ? -1 : 1;
      if (n !== undefined) {
        total += k * Number(n);
        parts.push(`${sign}${n}`);
        continue;
      }
      const faces = Array.from({ length: count === "" ? 1 : Number(count) }, () =>
        this.die(Number(sides)),
      );
      for (const value of faces) rands.push({ kind: "normal", sides: Number(sides), value });
      const sub = faces.reduce((a, b) => a + b, 0);
      total += k * sub;
      parts.push(`${sign}${sub}[${faces.join(",")}]`);
    }
    return {
      text: `(${command.toUpperCase()}) ＞ ${parts.join("")} ＞ ${total}`,
      success: false,
      failure: false,
      critical: false,
      fumble: false,
      detailedRands: rands,
    };
  }

  /** d100 roll-under with |n| extra tens dice (bonus keeps the lowest). */
  private coc7(command: string, n: number, skill: number, band: string): BcdiceEval {
    const first = this.die(100);
    const units = first % 10;
    const tens = [first === 100 ? 0 : first - units];
    for (let i = 0; i < Math.abs(n); i++) tens.push((this.die(10) - 1) * 10);
    const rolls = tens.map((t) => (t + units === 0 ? 100 : t + units));
    const roll = n > 0 ? Math.min(...rolls) : n < 0 ? Math.max(...rolls) : rolls[0]!;
    // `c` (needs a critical): like BCDice, the target is 0 — only a 01 succeeds.
    const target =
      band === "h"
        ? Math.floor(skill / 2)
        : band === "e"
          ? Math.floor(skill / 5)
          : band === "c"
            ? 0
            : skill;
    const critical = roll === 1;
    const fumble = !critical && (target < 50 ? roll >= 96 : roll === 100);
    const success = critical || (!fumble && roll <= target);
    const detailedRands: BcdiceRand[] = [
      ...tens.map((value) => ({ kind: "tens_d10", sides: 10, value })),
      { kind: "normal", sides: 10, value: units === 0 ? 10 : units },
    ];
    return {
      text: `(${command}) ＞ ${rolls.join(", ")} ＞ ${roll}`,
      success,
      failure: !success,
      critical,
      fumble,
      detailedRands,
    };
  }

  /** d20 (two with advantage / disadvantage) + mod vs a target; attacks crit
   *  on a natural 20 and fumble on a natural 1. */
  private dnd5e(
    command: string,
    attack: boolean,
    mod: number,
    target: number,
    adv: string,
  ): BcdiceEval {
    const d20s = adv === "" ? [this.die(20)] : [this.die(20), this.die(20)];
    const roll = adv === "A" ? Math.max(...d20s) : adv === "D" ? Math.min(...d20s) : d20s[0]!;
    const critical = attack && roll === 20;
    const fumble = attack && roll === 1;
    const success = critical || (!fumble && roll + mod >= target);
    return {
      text: `(${command}) ＞ [${d20s.join(",")}]${mod >= 0 ? "+" : ""}${mod} ＞ ${roll + mod}`,
      success,
      failure: !success,
      critical,
      fumble,
      detailedRands: d20s.map((value) => ({ kind: "normal", sides: 20, value })),
    };
  }

  /** A fair die in [1, sides] from the injected rng. */
  private die(sides: number): number {
    return Math.floor(this.rng() * sides) + 1;
  }
}
