import type { Dnd5eSheet } from "../../domain/sheet.js";
import { findSkill } from "../../domain/skills.js";
import type { CheckModule, CheckSpec, Difficulty } from "../types.js";
import { DND5E_SKILLS } from "./skills.js";

/**
 * checks.ts — D&D5e's checks (ADR-0019 检定, #133): d20 + modifier against a
 * target number — a DC for checks and saves, the target's AC for attacks —
 * with advantage / disadvantage. BCDice's DungeonsAndDragons5 judges it:
 * `AR±mod>=DC[A|D]` for checks and saves, `AT±mod>=AC[A|D]` for attacks.
 */

/**
 * D&D5e skill → backing ability (in Chinese ability names matching Dnd5eSheet
 * `attributes`). Covers the standard 18 skills + 6 saving throws.
 * If a skill is absent, a straight ability check uses that ability; anything
 * else falls back to ability mod 0.
 */
const SKILL_ABILITY: Readonly<Record<string, string>> = {
  // ── 力量 (Strength) ─────────────────────────────────────────────────────
  运动: "力量",
  力量豁免: "力量",
  /** Generic melee attack — uses Strength (caller may override by passing a
   *  more specific skill name, e.g. "潜行攻击" won't be in the table). */
  攻击: "力量",
  // ── 敏捷 (Dexterity) ────────────────────────────────────────────────────
  特技: "敏捷",
  潜行: "敏捷",
  手法: "敏捷",
  敏捷豁免: "敏捷",
  // ── 体质 (Constitution) ─────────────────────────────────────────────────
  体质豁免: "体质",
  // ── 智力 (Intelligence) ─────────────────────────────────────────────────
  奥秘: "智力",
  历史: "智力",
  调查: "智力",
  自然: "智力",
  宗教: "智力",
  智力豁免: "智力",
  // ── 感知 (Wisdom) ────────────────────────────────────────────────────────
  驯兽: "感知",
  洞悉: "感知",
  医疗: "感知",
  察觉: "感知",
  求生: "感知",
  感知豁免: "感知",
  // ── 魅力 (Charisma) ─────────────────────────────────────────────────────
  欺骗: "魅力",
  恐吓: "魅力",
  表演: "魅力",
  说服: "魅力",
  魅力豁免: "魅力",
};

/** The target when the DM gave none. */
const DEFAULT_TARGET = 10;

/**
 * The total D&D5e modifier from the sheet:
 *   ability_mod = floor((abilityScore − 10) / 2)
 *   proficiency_bonus = 2 + floor((level − 1) / 4)  (standard 5e progression)
 *   total_mod = ability_mod + (proficient ? proficiency_bonus : 0)
 * A legacy card's explicit per-skill `modifiers` entry wins.
 */
function modifierFor(skill: string, sheet: Dnd5eSheet): number {
  const legacy = sheet.modifiers?.[skill];
  if (legacy !== undefined) return legacy;
  // A straight ability check (力量/STR …, #81) uses that ability itself.
  const ability = findSkill(DND5E_SKILLS, skill);
  const abilityName =
    SKILL_ABILITY[skill] ?? (ability?.kind === "characteristic" ? ability.zh : undefined);
  const abilityScore = abilityName !== undefined ? (sheet.attributes?.[abilityName] ?? 10) : 10;
  const abilityMod = Math.floor((abilityScore - 10) / 2);

  const level = sheet.level ?? 1;
  const pb = 2 + Math.floor((level - 1) / 4);
  const proficient = sheet.proficiencies?.includes(skill) ?? false;

  return abilityMod + (proficient ? pb : 0);
}

/** The DC / AC the DM wrote (「dc15」「AC 15」「15」). */
function target(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return DEFAULT_TARGET;
  const m = raw.match(/\d+/);
  return m ? Number(m[0]) : undefined;
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

function compose(check: CheckSpec, sheet: Dnd5eSheet): { command: string } {
  const prefix = check.mode === "attack" ? "AT" : "AR";
  const suffix =
    check.modifier === "advantage" ? "A" : check.modifier === "disadvantage" ? "D" : "";
  const dc = target(check.difficulty) ?? DEFAULT_TARGET;
  return {
    command: `${prefix}${signed(modifierFor(check.skill, sheet))}>=${dc}${suffix}`,
  };
}

const TIER_LABEL: Readonly<Record<string, string>> = {
  crit: "大成功(暴击)",
  hit: "命中",
  miss: "未命中",
  critical: "大成功",
  success: "成功",
  fail: "失败",
  fumble: "大失败",
};

export const dnd5eChecks: CheckModule<Dnd5eSheet> = {
  skills: DND5E_SKILLS,
  modes: [
    { id: "check", label: "检定" },
    { id: "attack", label: "攻击" },
    { id: "save", label: "豁免" },
  ],
  difficulty: {
    describe: [
      "- d20 + 调整值，达到目标数算过。",
      "- `call_check` 的 difficulty 写目标数字：技能检定/豁免＝DC，攻击＝目标 AC。",
      '- 攻击必须把 mode 传 "attack"（走攻击结算），豁免可传 "save"；检定省略 mode 即可。',
    ].join("\n"),
    brief: "难度=DC，攻击写目标 AC 并带 mode",
    parse(raw): Difficulty | { refusal: string } {
      const n = target(raw);
      if (n === undefined)
        return {
          refusal: `D&D 的难度写目标数字：检定/豁免写 DC，攻击写目标 AC（如 15）；「${raw}」里没有数字。`,
        };
      return { value: String(n), label: `目标 ${n}` };
    },
  },
  modifiers: [
    { id: "advantage", label: "优势" },
    { id: "disadvantage", label: "劣势" },
  ],
  // #150 — a d20; advantage or disadvantage rolls two.
  dice: (modifier) => ({ dice: [{ sides: 20, count: modifier ? 2 : 1 }], add: 0 }),

  compose,

  interpret(results, check, sheet) {
    // D&D rolls once (no chains).
    const ev = results[0]!;
    const { command } = compose(check, sheet);
    const mod = modifierFor(check.skill, sheet);
    // Advantage keeps the higher d20, disadvantage the lower.
    const d20s = ev.detailedRands
      .filter((d) => d.kind === "normal" && d.sides === 20)
      .map((d) => d.value);
    const chosen =
      d20s.length === 0
        ? 0
        : check.modifier === "advantage"
          ? Math.max(...d20s)
          : check.modifier === "disadvantage"
            ? Math.min(...d20s)
            : d20s[0]!;
    const total = chosen + mod;
    const attack = check.mode === "attack";
    const tier = ev.critical
      ? attack
        ? "crit"
        : "critical"
      : ev.fumble
        ? "fumble"
        : ev.success
          ? attack
            ? "hit"
            : "success"
          : attack
            ? "miss"
            : "fail";
    const rolled = d20s.length > 1 ? `[${d20s.join(",")}]` : `${chosen}`;
    const detail = `${command} → ${rolled}${signed(mod)}=${total} → ${TIER_LABEL[tier]}（${check.skill}）`;
    return { total, success: ev.success, tier, detail };
  },
};
