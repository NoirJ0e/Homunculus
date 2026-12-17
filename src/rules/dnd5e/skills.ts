import { characteristic, skill, type SkillEntry } from "../../domain/skills.js";

/**
 * skills.ts — D&D5e's standard check vocabulary (#81; ADR-0019 检定, #133): the
 * conventional 3-letter skill keys, the six abilities, the six saves. Which
 * ability backs each skill is the check module's table (checks.ts).
 */
export const DND5E_SKILLS: readonly SkillEntry[] = [
  skill("acr", "特技", "Acrobatics", undefined),
  skill("ani", "驯兽", "Animal Handling", undefined),
  skill("arc", "奥秘", "Arcana", undefined),
  skill("ath", "运动", "Athletics", undefined),
  skill("dec", "欺骗", "Deception", undefined),
  skill("his", "历史", "History", undefined),
  skill("ins", "洞悉", "Insight", undefined),
  skill("itm", "恐吓", "Intimidation", undefined),
  skill("inv", "调查", "Investigation", undefined),
  skill("med", "医疗", "Medicine", undefined),
  skill("nat", "自然", "Nature", undefined),
  skill("prc", "察觉", "Perception", undefined),
  skill("prf", "表演", "Performance", undefined),
  skill("per", "说服", "Persuasion", undefined),
  skill("rel", "宗教", "Religion", undefined),
  skill("slt", "手法", "Sleight of Hand", undefined),
  skill("ste", "潜行", "Stealth", undefined),
  skill("sur", "求生", "Survival", undefined),
  skill("attack", "攻击", "Attack", undefined),
  characteristic("str", "力量", "STR", ["strength"]),
  characteristic("dex", "敏捷", "DEX", ["dexterity"]),
  characteristic("con", "体质", "CON", ["constitution"]),
  characteristic("int", "智力", "INT", ["intelligence"]),
  characteristic("wis", "感知", "WIS", ["wisdom"]),
  characteristic("cha", "魅力", "CHA", ["charisma"]),
  ...(
    [
      ["str", "力量", "Strength"],
      ["dex", "敏捷", "Dexterity"],
      ["con", "体质", "Constitution"],
      ["int", "智力", "Intelligence"],
      ["wis", "感知", "Wisdom"],
      ["cha", "魅力", "Charisma"],
    ] as const
  ).map(([id, zh, en]) =>
    skill(`${id}_save`, `${zh}豁免`, `${en} Save`, undefined, [`${id} save`]),
  ),
];
