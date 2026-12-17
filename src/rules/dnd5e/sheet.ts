import type { Dnd5eSheet } from "../../domain/sheet.js";
import type { PersonaSeed } from "../../domain/soul.js";
import { asObject, num, numbers, pairs, str, strings } from "../sheet-fields.js";
import type { SheetModule } from "../types.js";

/**
 * sheet.ts — the D&D5e adventurer's card (ADR-0019 卡面, #131): the standard
 * level-1 build, the class presets (#47), how a card reads, and what the
 * verifier is told a D&D5e card carries.
 */

/**
 * Structured D&D5e baseline — a level-1 build: race + class + the standard array
 * across the six abilities + proficient saves/skills. The check module (#42,
 * checks.ts) folds ability modifier + proficiency bonus into the `±mod` it sends BCDice.
 */
const STANDARD: Dnd5eSheet = {
  system: "dnd5e",
  race: "人类",
  characterClass: "战士",
  level: 1,
  attributes: { 力量: 15, 敏捷: 14, 体质: 13, 智力: 12, 感知: 10, 魅力: 8 },
  proficiencies: ["力量豁免", "体质豁免", "运动", "察觉"],
};

/**
 * Class → structured sheet (#47). D&D5e checks fold `attributes` (ability mod)
 * + `proficiencies` (proficiency bonus) into the d20 (see checks.ts
 * modifierFor), so each class gets the standard array placed on its
 * priority abilities + class-appropriate proficient saves/skills (skill names
 * match the checks.ts skill → ability table). `战士` IS {@link STANDARD}.
 */
const PRESETS: Readonly<Record<string, Dnd5eSheet>> = {
  战士: STANDARD,
  法师: {
    system: "dnd5e",
    race: "人类",
    characterClass: "法师",
    level: 1,
    attributes: { 力量: 8, 敏捷: 14, 体质: 13, 智力: 15, 感知: 12, 魅力: 10 },
    proficiencies: ["智力豁免", "感知豁免", "奥秘", "历史"],
  },
  游侠: {
    system: "dnd5e",
    race: "人类",
    characterClass: "游侠",
    level: 1,
    attributes: { 力量: 12, 敏捷: 15, 体质: 14, 智力: 8, 感知: 13, 魅力: 10 },
    proficiencies: ["力量豁免", "敏捷豁免", "求生", "察觉"],
  },
  盗贼: {
    system: "dnd5e",
    race: "人类",
    characterClass: "盗贼",
    level: 1,
    attributes: { 力量: 8, 敏捷: 15, 体质: 13, 智力: 14, 感知: 12, 魅力: 10 },
    proficiencies: ["敏捷豁免", "智力豁免", "手法", "潜行"],
  },
  牧师: {
    system: "dnd5e",
    race: "人类",
    characterClass: "牧师",
    level: 1,
    attributes: { 力量: 13, 敏捷: 10, 体质: 14, 智力: 8, 感知: 15, 魅力: 12 },
    proficiencies: ["感知豁免", "魅力豁免", "医疗", "宗教"],
  },
  骑士: {
    system: "dnd5e",
    race: "人类",
    characterClass: "圣武士",
    level: 1,
    attributes: { 力量: 15, 敏捷: 10, 体质: 13, 智力: 8, 感知: 12, 魅力: 14 },
    proficiencies: ["感知豁免", "魅力豁免", "运动", "恐吓"],
  },
  德鲁伊: {
    system: "dnd5e",
    race: "人类",
    characterClass: "德鲁伊",
    level: 1,
    attributes: { 力量: 10, 敏捷: 13, 体质: 14, 智力: 12, 感知: 15, 魅力: 8 },
    proficiencies: ["智力豁免", "感知豁免", "自然", "驯兽"],
  },
  骗术师: {
    system: "dnd5e",
    race: "人类",
    characterClass: "吟游诗人",
    level: 1,
    attributes: { 力量: 8, 敏捷: 14, 体质: 13, 智力: 10, 感知: 12, 魅力: 15 },
    proficiencies: ["敏捷豁免", "魅力豁免", "欺骗", "表演"],
  },
};

/** Class → one-click persona (ADR-0006: 一键全自动，空座填补). */
const PERSONAS: Readonly<Record<string, PersonaSeed>> = {
  战士: {
    name: "铁拳·冈",
    temperament: "勇猛直接，以身体力行证明一切，对弱者有天然的庇护本能",
    goals: ["在战场上为队友挡下每一刀", "找到值得效忠的旗帜"],
  },
  法师: {
    name: "澄·玄月",
    temperament: "博学沉思，以知识为武器，对未解之谜有近乎偏执的好奇心",
    goals: ["破解这个世界最深的奥秘", "证明智慧能解决蛮力解决不了的问题"],
  },
  游侠: {
    name: "风影·苔",
    temperament: "独来独往，对荒野的感情深于人群，沉默是他/她最常用的语言",
    goals: ["追踪并猎杀一个古老的威胁", "找到真正值得守护的那片土地"],
  },
  盗贼: {
    name: "碎影",
    temperament: "机智圆滑，在规则的夹缝中求存，用幽默掩盖内心的警觉",
    goals: ["完成那个一直未完成的大局", "偿还一笔说不清楚的旧债"],
  },
  牧师: {
    name: "柔光·徵",
    temperament: "虔诚坚定，信仰是铠甲也是枷锁，对苦难有近乎超自然的承受力",
    goals: ["治愈无法被治愈的人", "弄清楚神明是否真的在看"],
  },
  骑士: {
    name: "铸誓·白锋",
    temperament: "忠诚守护，荣誉重于生命，对承诺的重量极为敏感",
    goals: ["守护所有承诺过的人", "在荣誉与情感的撕裂中找到答案"],
  },
  德鲁伊: {
    name: "根脉·雨苔",
    temperament: "与自然共鸣，变化是唯一的永恒，对城市文明保持着温和的疏离",
    goals: ["阻止对原始之地的破坏", "找到自然与文明可以共存的那个支点"],
  },
  骗术师: {
    name: "面具·昙",
    temperament: "擅长欺骗与伪装，内心深处渴望真实的连接，谎言是保护也是囚笼",
    goals: ["在危险的谎言网络中全身而退", "找到一个不需要伪装的地方"],
  },
};

export const dnd5eSheet: SheetModule<Dnd5eSheet> = {
  defaultSheet: () => STANDARD,
  presets: PRESETS,
  defaultArchetype: "战士",
  personaPresets: PERSONAS,
  headline: (s) =>
    [s.race, s.characterClass, s.level !== undefined ? `${s.level} 级` : undefined]
      .filter((x) => x !== undefined)
      .join(" ") || undefined,
  strengths: (s) => [
    ...(dnd5eSheet.headline(s) ? [`是：${dnd5eSheet.headline(s)}`] : []),
    `熟练：${s.proficiencies?.join("、") || "无"}`,
  ],
  summary: (s) => [
    `种族：${s.race ?? "未写"}`,
    `职业：${s.characterClass ?? "未写"}`,
    `等级：${s.level ?? "未写"}`,
    `属性：${pairs(s.attributes) || "未写"}`,
    `熟练项：${s.proficiencies?.join("、") || "无"}`,
    ...(s.modifiers !== undefined && Object.keys(s.modifiers).length > 0
      ? [`调整值：${pairs(s.modifiers)}`]
      : []),
  ],
  legalityRules: {
    options: "- `dnd5e`（龙与地下城 5 版）：才有种族 + 职业 + 等级；按 levelBand 控制强度。",
    structure:
      "- `dnd5e` 的卡应有 种族 + 职业(class) + 等级 + 属性(六维) + 熟练项；等级须落在 levelBand 内；缺关键结构 → FAIL。",
  },
  normalize: (raw) => {
    const r = asObject(raw);
    if (r?.["system"] !== "dnd5e") return undefined;
    const race = str(r["race"]);
    const characterClass = str(r["characterClass"]);
    const level = num(r["level"]);
    const attributes = numbers(r["attributes"]);
    const proficiencies = strings(r["proficiencies"]);
    const modifiers = numbers(r["modifiers"]);
    return {
      system: "dnd5e",
      ...(race !== undefined && { race }),
      ...(characterClass !== undefined && { characterClass }),
      ...(level !== undefined && { level }),
      ...(attributes !== undefined && { attributes }),
      ...(proficiencies !== undefined && { proficiencies }),
      ...(modifiers !== undefined && { modifiers }),
    };
  },
};
