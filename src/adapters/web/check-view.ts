import type { CheckCall } from "../../domain/agent.js";
import { ruleSystem } from "../../rules/index.js";
import { parseDiceSum } from "../../domain/dice-sum.js";
import type { CheckView } from "./protocol.js";

/** A pending check as the page's check card gets it (#133): what kind of roll
 *  and the extra dice to offer are already the campaign's system's words, so
 *  the page knows no system. The difficulty only when the system shows it to
 *  the roller (#145: CoC's 「需要连续 3 次大成功」) — never a DC. */
export function checkView(system: string | undefined, check: CheckCall): CheckView {
  // #150 — plain dice the DM asked for: what for, and the dice themselves.
  const asked = check.expr === undefined ? undefined : parseDiceSum(check.expr);
  if (asked) return { skill: check.skill, label: "掷骰", modifiers: [], need: asked };
  const checks = ruleSystem(system).checks;
  const mode = checks.modes.find((m) => m.id === (check.mode ?? checks.modes[0]!.id));
  const d = check.difficulty === undefined ? undefined : checks.difficulty.parse(check.difficulty);
  return {
    skill: check.skill,
    label: mode?.label ?? checks.modes[0]!.label,
    ...(d !== undefined && !("refusal" in d) && d.shown && { requirement: d.label }),
    modifiers: checks.modifiers.map(({ id, label }) => ({ id, label, need: checks.dice(id) })),
    need: checks.dice(),
  };
}
