import type { Coc7Sheet } from "../../domain/sheet.js";
import { findSkill, recordValue } from "../../domain/skills.js";
import type { BcdiceRand } from "../../ports/dice-expression.js";
import type { CheckModule, CheckSpec, Difficulty } from "../types.js";
import { COC7_SKILLS } from "./skills.js";

/**
 * checks.ts — CoC7's checks (ADR-0019 检定, #133): d100 roll-under against the
 * skill, three difficulty bands (no DC), a bonus or penalty die. BCDice's
 * Cthulhu7th `CC(n)<=X[h|e]` judges it — the band suffix keeps the skill value
 * as the target, so its fumble range is the rulebook's (96+ only when the
 * required roll is under 50).
 */

const BANDS = {
  regular: { label: "普通", suffix: "", names: ["regular", "normal", "普通", "常规", "r"] },
  hard: { label: "困难", suffix: "h", names: ["hard", "困难", "h"] },
  extreme: { label: "极难", suffix: "e", names: ["extreme", "极难", "极限", "e"] },
} as const;
type Band = keyof typeof BANDS;

function band(raw: string | undefined): Band | undefined {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "") return "regular";
  return (Object.keys(BANDS) as Band[]).find((b) =>
    (BANDS[b].names as readonly string[]).includes(v),
  );
}

const MODIFIERS = [
  { id: "bonus", label: "奖励骰" },
  { id: "penalty", label: "惩罚骰" },
] as const;

/** BCDice's `CC(n)`: one extra tens die, kept low (bonus) or high (penalty). */
const diceCount = (modifier?: string) =>
  modifier === "bonus" ? 1 : modifier === "penalty" ? -1 : 0;

/**
 * The value a CoC7 check rolls against (#81). The check names a standard entry
 * (resolved upstream by the SkillResolverPort): a skill reads the sheet under any
 * of its spellings, else its rulebook BASE value — an unlisted skill is a
 * beginner's roll, never 0; a characteristic reads `attributes`; 理智 reads
 * `sanity` (starting SAN = POW when unset); 幸运 reads `luck` (or a legacy skills
 * entry), else 50. A name outside the vocabulary keeps the legacy literal lookup.
 */
function skillValue(label: string, sheet: Coc7Sheet): number {
  const entry = findSkill(COC7_SKILLS, label);
  if (entry === undefined) return sheet.skills[label] ?? 0;
  const attrs = sheet.attributes ?? {};
  switch (entry.kind) {
    case "skill": {
      const listed = recordValue(entry, sheet.skills);
      if (listed !== undefined) return listed;
      return typeof entry.base === "function" ? entry.base(attrs) : (entry.base ?? 0);
    }
    case "characteristic":
      return recordValue(entry, attrs) ?? recordValue(entry, sheet.skills) ?? 0;
    case "sanity":
      return sheet.sanity ?? recordValue(entry, sheet.skills) ?? attrs["意志"] ?? 0;
    case "luck":
      return sheet.luck ?? recordValue(entry, sheet.skills) ?? recordValue(entry, attrs) ?? 50;
  }
}

/**
 * The d100s BCDice rolled: each `tens_d10` (already 0,10,…,90) with the one
 * `normal` d10 (its 10 reads as 0); an all-zeros roll is 100, not 0. One per
 * tens die — a bonus or penalty die adds one.
 */
function d100s(rands: ReadonlyArray<BcdiceRand>): number[] {
  const units = (rands.find((d) => d.kind === "normal")?.value ?? 0) % 10;
  const tens = rands.filter((d) => d.kind === "tens_d10").map((d) => d.value);
  return (tens.length > 0 ? tens : [0]).map((t) => (t + units === 0 ? 100 : t + units));
}

const TIER_LABEL: Readonly<Record<string, string>> = {
  critical: "大成功",
  extreme: "极难成功",
  hard: "困难成功",
  regular: "成功",
  fail: "失败",
  fumble: "大失败",
};

function compose(check: CheckSpec, sheet: Coc7Sheet): { command: string } {
  const n = diceCount(check.modifier);
  const dice = n === 0 ? "" : `(${n})`;
  const suffix = BANDS[band(check.difficulty) ?? "regular"].suffix;
  return { command: `CC${dice}<=${skillValue(check.skill, sheet)}${suffix}` };
}

export const coc7Checks: CheckModule<Coc7Sheet> = {
  skills: COC7_SKILLS,
  modes: [{ id: "check", label: "检定" }],
  difficulty: {
    describe: [
      "- 掷 d100 与技能值比较，掷得低算过——**不设目标数字**，难度只是三档之一。",
      "- `call_check` 的 difficulty 只有三档：省略（普通）、`hard`（困难，阈值减半）、`extreme`（极难，1/5）。",
      "- 叙事与点名 cue 里也用这套话（「掷个困难侦查」），不要报「难度 12」这种数字。",
    ].join("\n"),
    brief: "难度：省略=普通、hard=困难、extreme=极难",
    parse(raw): Difficulty | { refusal: string } {
      const b = band(raw);
      if (b === undefined)
        return {
          refusal: `CoC 的难度只有普通（省略）、困难（hard）、极难（extreme），没有 DC 或目标数；「${raw}」不是其中之一。`,
        };
      return { value: b, label: BANDS[b].label };
    },
  },
  modifiers: MODIFIERS,

  compose,

  interpret(ev, check, sheet) {
    const { command } = compose(check, sheet);
    const value = skillValue(check.skill, sheet);
    // A bonus die keeps the lowest d100, a penalty die the highest.
    const rolls = d100s(ev.detailedRands);
    const n = diceCount(check.modifier);
    const total = n > 0 ? Math.min(...rolls) : n < 0 ? Math.max(...rolls) : rolls[0]!;
    // The level reached — but a roll that missed the called band is a failure.
    const tier = ev.critical
      ? "critical"
      : ev.fumble
        ? "fumble"
        : !ev.success
          ? "fail"
          : total <= Math.floor(value / 5)
            ? "extreme"
            : total <= Math.floor(value / 2)
              ? "hard"
              : "regular";
    const shown = rolls.length > 1 ? `${rolls.join("/")} → ${total}` : `${total}`;
    const detail = `${command} → ${shown} → ${TIER_LABEL[tier]}（${check.skill}）`;
    return { total, success: ev.success, tier, detail };
  },
};
