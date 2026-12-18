/**
 * dice-sum.ts — a plain dice roll, counted (#150): some NdM added together,
 * plus or minus a constant — 「1D4」 理智损失, 「1D6+1D4」 伤害. What the DM may
 * ask a player to roll (`call_roll`), and what the page's dice tray must hold
 * for it. No system's words: a check's dice are its rule system's.
 */

/** The dice a roll needs, by kind, and the constant added (#150). */
export interface DiceNeed {
  readonly dice: readonly { readonly sides: number; readonly count: number }[];
  readonly add: number;
}

/** Bounds a request must stay within (a tray holds no more). */
const MAX_DICE = 20;
const MAX_SIDES = 100;
const MAX_ADD = 99;

/** Read 「2D6+1D4-1」 as its dice and constant; undefined when it isn't a
 *  plain sum of dice (a subtracted die, 0 dice, a d1, too many dice). */
export function parseDiceSum(expr: string): DiceNeed | undefined {
  const s = expr.replace(/\s+/g, "");
  if (!/^[+-]?(\d*[dD]\d+|\d+)([+-](\d*[dD]\d+|\d+))*$/.test(s)) return undefined;
  const counts = new Map<number, number>();
  let add = 0;
  for (const [, sign, count, sides, n] of s.matchAll(/([+-]?)(?:(\d*)[dD](\d+)|(\d+))/g)) {
    if (n !== undefined) {
      add += sign === "-" ? -Number(n) : Number(n);
      continue;
    }
    const c = count === "" ? 1 : Number(count);
    const m = Number(sides);
    if (sign === "-" || c < 1 || m < 2 || m > MAX_SIDES) return undefined;
    counts.set(m, (counts.get(m) ?? 0) + c);
  }
  const dice = [...counts].map(([sides, count]) => ({ sides, count }));
  const total = dice.reduce((t, d) => t + d.count, 0);
  if (total < 1 || total > MAX_DICE || Math.abs(add) > MAX_ADD) return undefined;
  return { dice, add };
}

/** The need written out the BCDice way: 「1D100+1D10」, 「2D6+1D4-1」 (bigger
 *  dice first). */
export function diceSumText(need: DiceNeed): string {
  const dice = [...need.dice].sort((a, b) => b.sides - a.sides).map((d) => `${d.count}D${d.sides}`);
  const add = need.add > 0 ? `+${need.add}` : need.add < 0 ? `${need.add}` : "";
  return dice.join("+") + add;
}

/** Whether two needs ask for the same dice and constant. */
export function sameNeed(a: DiceNeed, b: DiceNeed): boolean {
  return diceSumText(a) === diceSumText(b);
}
