import type { Coc7Sheet } from "../../domain/sheet.js";
import type { ShownDie } from "../../domain/post.js";
import { findSkill, recordValue } from "../../domain/skills.js";
import type { BcdiceRand } from "../../ports/dice-expression.js";
import type { CheckModule, CheckSpec, Difficulty } from "../types.js";
import { COC7_SKILLS } from "./skills.js";

/**
 * checks.ts — CoC7's checks (ADR-0019 检定, #133): d100 roll-under against the
 * skill, three difficulty bands (no DC), a bonus or penalty die. BCDice's
 * Cthulhu7th `CC(n)<=X[h|e]` judges it — the band suffix keeps the skill value
 * as the target, so its fumble range is the rulebook's (96+ only when the
 * required roll is under 50). #145 adds two requirements beyond the bands:
 * 「需要大成功」 (`critical`, BCDice's `c` suffix: only a 01 succeeds) and
 * 「需要连续 N 次大成功」 (`critical:N`: the same roll N times in a row, the
 * first miss ends it) — what a social contest with no evidence behind it takes.
 */

const BANDS = {
  regular: { label: "普通", suffix: "", names: ["regular", "normal", "普通", "常规", "r"] },
  hard: { label: "困难", suffix: "h", names: ["hard", "困难", "h"] },
  extreme: { label: "极难", suffix: "e", names: ["extreme", "极难", "极限", "e"] },
  critical: { label: "需要大成功", suffix: "c", names: ["critical", "大成功", "c"] },
} as const;
type Band = keyof typeof BANDS;

/** A difficulty read: its band, and for `critical` how many in a row. */
interface Level {
  readonly band: Band;
  readonly times: number;
}

/** `critical:3` / `critical×3` / 「连续 3 次大成功」 → 3 criticals in a row. */
const CHAIN = [/^(?:critical|大成功|c)\s*[:×x*]\s*(\d+)$/, /^连续\s*(\d+)\s*次大成功$/];

function level(raw: string | undefined): Level | undefined {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "") return { band: "regular", times: 1 };
  for (const re of CHAIN) {
    const m = re.exec(v);
    if (m) return Number(m[1]) >= 1 ? { band: "critical", times: Number(m[1]) } : undefined;
  }
  const b = (Object.keys(BANDS) as Band[]).find((k) =>
    (BANDS[k].names as readonly string[]).includes(v),
  );
  return b && { band: b, times: 1 };
}

/** The difficulty a level is carried and told as. */
function difficultyOf({ band, times }: Level): Difficulty {
  if (band !== "critical") return { value: band, label: BANDS[band].label };
  return times === 1
    ? { value: "critical", label: "需要大成功", shown: true }
    : { value: `critical:${times}`, label: `需要连续 ${times} 次大成功`, shown: true };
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

/** #149 — one d100 throw as the page shows it: each tens die 「00」–「90」
 *  (the ones not kept dropped) and the units die 「0」–「9」. */
function shown(rands: ReadonlyArray<BcdiceRand>, kept: number): ShownDie[] {
  const tens = rands.filter((d) => d.kind === "tens_d10");
  const units = rands.find((d) => d.kind === "normal");
  return [
    ...(tens.length > 0 ? tens : [{ value: 0 }]).map((d, i) => ({
      sides: 10,
      face: String(d.value).padStart(2, "0"),
      ...(tens.length > 1 && i !== kept && { dropped: true }),
    })),
    { sides: 10, face: String((units?.value ?? 0) % 10) },
  ];
}

const TIER_LABEL: Readonly<Record<string, string>> = {
  critical: "大成功",
  extreme: "极难成功",
  hard: "困难成功",
  regular: "成功",
  fail: "失败",
  fumble: "大失败",
};

/** ADR-0022 #140 — the levels a roll reaches, worst to best. */
const LADDER = ["fumble", "fail", "regular", "hard", "extreme", "critical"] as const;

/** Which levels meet a band (a `critical:N` chain: no single step does). */
const MEETS: Readonly<Record<Band, readonly string[]>> = {
  regular: ["regular", "hard", "extreme", "critical"],
  hard: ["hard", "extreme", "critical"],
  extreme: ["extreme", "critical"],
  critical: ["critical"],
};

/**
 * The level a roll reached, whatever the band asked: `interpret` calls a
 * 40 on a hard check of 60 「失败」 (it missed the band), but the roll itself
 * came to a regular success — that is the rung it stands on.
 */
function reached(tier: string, total: number, value: number): string {
  if (tier === "critical" || tier === "fumble") return tier;
  if (total <= Math.floor(value / 5)) return "extreme";
  if (total <= Math.floor(value / 2)) return "hard";
  return total <= value ? "regular" : "fail";
}

function compose(check: CheckSpec, sheet: Coc7Sheet): { command: string; times: number } {
  const n = diceCount(check.modifier);
  const dice = n === 0 ? "" : `(${n})`;
  const { band, times } = level(check.difficulty) ?? { band: "regular", times: 1 };
  return { command: `CC${dice}<=${skillValue(check.skill, sheet)}${BANDS[band].suffix}`, times };
}

export const coc7Checks: CheckModule<Coc7Sheet> = {
  skills: COC7_SKILLS,
  modes: [{ id: "check", label: "检定" }],
  difficulty: {
    describe: [
      "- 掷 d100 与技能值比较，掷得低算过——**不设目标数字**，难度只是三档之一。",
      "- `call_check` 的 difficulty 只有三档：省略（普通）、`hard`（困难，阈值减半）、`extreme`（极难，1/5）。",
      "- 比三档更高的要求：`critical`（需要大成功）、`critical:N`（需要连续 N 次大成功：连掷 N 次，任何一次不是大成功就失败）。对重要人物的社交对抗不用自己写——指明 npc 与 against，引擎按证据算。",
      "- 叙事与点名 cue 里也用这套话（「掷个困难侦查」），不要报「难度 12」这种数字。",
    ].join("\n"),
    brief:
      "难度：省略=普通、hard=困难、extreme=极难、critical=需要大成功、critical:N=需要连续 N 次大成功",
    parse(raw): Difficulty | { refusal: string } {
      const l = level(raw);
      if (l === undefined)
        return {
          refusal: `CoC 的难度只有普通（省略）、困难（hard）、极难（extreme），以及需要大成功（critical）、需要连续 N 次大成功（critical:N），没有 DC 或目标数；「${raw}」不是其中之一。`,
        };
      return difficultyOf(l);
    },
    contest(need) {
      return difficultyOf(
        need.level === "criticals"
          ? { band: "critical", times: need.count }
          : { band: need.level, times: 1 },
      );
    },
  },
  modifiers: MODIFIERS,
  dice(modifier) {
    const n = Math.abs(diceCount(modifier));
    return {
      dice: [{ sides: 100, count: 1 }, ...(n > 0 ? [{ sides: 10, count: n }] : [])],
      add: 0,
    };
  },
  dmRules: {
    critical: "大成功",
    contests: [
      "  - 冲着他隐瞒的东西去（他的一条谎言，或一个核心结论）：`call_check` 时填 `npc`（人物 id）和 `against`（谎言的 about id，或核心结论 id），**难度由引擎按玩家已发现的相关线索算**——全部在手 → 不用掷，他按卡上写的松口；拿到一部分 → 困难；一条没有但有间接线索或合理推理（填 `basis=true`）→ 极难；完全没有依据、硬逼 → 连续 N 次大成功（N = 相关线索的条数）。",
      "  - 不涉及谎言的请求（借钥匙、帮个忙）没有可数的线索：不填 npc/against，你按玩家给的筹码套同一阶梯——筹码足够 → 不用掷；有一些 → `hard`；只有间接的 → `extreme`；空口白话 → `critical`（需要大成功）。",
    ].join("\n"),
    rolls:
      "  - 理智损失：理智检定掷完之后，按团本写的「成功/失败」两项（如 0/1D4），成功取前一项、失败取后一项——是骰子就 `call_roll`（如 `1D4`），是常数（0、1）就不用掷，直接说扣几点。\n" +
      "  - 调查员造成的伤害：命中之后 `call_roll` 武器的伤害骰加伤害加值（如徒手 `1D3+1D4`），`target` 填挨打的人；大成功的贯穿伤害等加成照规则写进骰子。\n" +
      "  - 怪物、坠落、火焰等世界的伤害：`deal_damage`，引擎来掷。\n" +
      "  - 体力、重伤、昏迷、濒死、死亡由引擎按规则判定，它会告诉你接下来做什么（如濒死者每轮 `call_check` 体质，急救或医学成功后 `stabilize`）——照做，不要自己宣布谁死了。",
  },

  compose,

  interpret(results, check, sheet) {
    const { command, times } = compose(check, sheet);
    const value = skillValue(check.skill, sheet);
    const n = diceCount(check.modifier);
    const each = results.map((ev) => {
      // A bonus die keeps the lowest d100, a penalty die the highest.
      const rolls = d100s(ev.detailedRands);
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
      const shownText = rolls.length > 1 ? `${rolls.join("/")} → ${total}` : `${total}`;
      const dice = shown(ev.detailedRands, rolls.indexOf(total));
      return { total, tier, shownText, dice, success: ev.success };
    });
    // A chain (#145) succeeds only if every one of its rolls did; it is read
    // by its last roll — the critical that completed it, or the miss that ended it.
    const last = each[each.length - 1]!;
    const success = each.length === times && each.every((r) => r.success);
    const { band } = level(check.difficulty) ?? { band: "regular" };
    const need =
      band !== "critical"
        ? ""
        : times === 1
          ? "，需要大成功"
          : success
            ? `，连续 ${times} 次大成功`
            : `，需要连续 ${times} 次大成功，第 ${each.length} 次没掷出`;
    const head = times > 1 ? `${command} ×${times}` : command;
    const detail = `${head} → ${each.map((r) => r.shownText).join(" / ")} → ${TIER_LABEL[last.tier]}（${check.skill}${need}）`;
    return { total: last.total, success, tier: last.tier, detail, dice: each.map((r) => r.dice) };
  },

  // ADR-0022 #140 — one step up from the level the (last) roll reached; it
  // succeeds if that level meets the band, else it is still 「失败」. A chain
  // of criticals (#145) is never completed by one step.
  ladder: {
    tiers: LADDER.map((id) => ({ id, label: TIER_LABEL[id]! })),
    raise(outcome, check, sheet) {
      const at = reached(outcome.tier, outcome.total, skillValue(check.skill, sheet));
      const next = LADDER[LADDER.indexOf(at as (typeof LADDER)[number]) + 1];
      if (next === undefined) return undefined;
      const { band, times } = level(check.difficulty) ?? { band: "regular", times: 1 };
      const success = times === 1 && MEETS[band].includes(next);
      return { ...outcome, success, tier: success ? next : "fail" };
    },
  },
};
