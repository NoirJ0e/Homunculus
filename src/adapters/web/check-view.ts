import type { CheckCall } from "../../domain/agent.js";
import { ruleSystem } from "../../rules/index.js";
import type { CheckView } from "./protocol.js";

/** A pending check as the page's check card gets it (#133): what kind of roll
 *  and the extra dice to offer are already the campaign's system's words, so
 *  the page knows no system. Never the difficulty (players don't see DCs). */
export function checkView(system: string | undefined, check: CheckCall): CheckView {
  const checks = ruleSystem(system).checks;
  const mode = checks.modes.find((m) => m.id === (check.mode ?? checks.modes[0]!.id));
  return {
    skill: check.skill,
    label: mode?.label ?? checks.modes[0]!.label,
    modifiers: checks.modifiers.map(({ id, label }) => ({ id, label })),
  };
}
