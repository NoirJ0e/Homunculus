import type { Coc7Sheet } from "../../domain/sheet.js";
import type { PersonaSeed } from "../../domain/soul.js";
import { asObject, num, numbers, pairs, str } from "../sheet-fields.js";
import type { SheetModule } from "../types.js";

/**
 * sheet.ts — the CoC7 investigator's card (ADR-0019 卡面, #131): the standard
 * build, the occupation presets (#47), how a card reads, and what the verifier
 * is told a CoC7 card may carry.
 */

/**
 * Structured CoC7 baseline — a 1920s mortal investigator: occupation + the eight
 * characteristics + occupation-flavoured skill percentages + sanity. NO race/
 * class/level (those are D&D constructs the verifier rejects under coc7). This is
 * the generic 调查员 — the system default AND the `调查员` preset.
 */
const STANDARD: Coc7Sheet = {
  system: "coc7",
  occupation: "调查员",
  attributes: { 力量: 50, 体质: 55, 体型: 60, 敏捷: 65, 外貌: 55, 智力: 70, 意志: 60, 教育: 75 },
  skills: {
    侦查: 60,
    聆听: 55,
    图书馆使用: 60,
    话术: 50,
    心理学: 50,
    闪避: 35,
    斗殴: 25,
    母语: 75,
  },
  sanity: 60,
};

/**
 * Occupation → structured sheet (#47). CoC7 checks read `skills` (see
 * bcdice-dice rollCoc7), so each occupation carries its own check-driving
 * skill spread + attribute emphasis — a 医生 rolls 医学, a 私家侦探 rolls 侦查.
 * `调查员` IS {@link STANDARD} (the system default, same reference).
 */
const PRESETS: Readonly<Record<string, Coc7Sheet>> = {
  调查员: STANDARD,
  记者: {
    system: "coc7",
    occupation: "记者",
    attributes: { 力量: 45, 体质: 50, 体型: 55, 敏捷: 60, 外貌: 65, 智力: 70, 意志: 55, 教育: 70 },
    skills: {
      话术: 65,
      图书馆使用: 60,
      侦查: 55,
      聆听: 50,
      摄影: 45,
      心理学: 45,
      闪避: 30,
      母语: 75,
    },
    sanity: 55,
  },
  私家侦探: {
    system: "coc7",
    occupation: "私家侦探",
    attributes: { 力量: 60, 体质: 60, 体型: 60, 敏捷: 65, 外貌: 50, 智力: 65, 意志: 60, 教育: 55 },
    skills: { 侦查: 70, 聆听: 60, 跟踪: 55, 斗殴: 50, 手枪: 50, 话术: 45, 心理学: 50, 母语: 60 },
    sanity: 60,
  },
  医生: {
    system: "coc7",
    occupation: "医生",
    attributes: { 力量: 45, 体质: 55, 体型: 55, 敏捷: 55, 外貌: 55, 智力: 75, 意志: 60, 教育: 80 },
    skills: {
      医学: 70,
      急救: 60,
      生物学: 55,
      心理学: 50,
      图书馆使用: 55,
      母语: 75,
      闪避: 30,
      侦查: 40,
    },
    sanity: 60,
  },
  教授: {
    system: "coc7",
    occupation: "教授",
    attributes: { 力量: 40, 体质: 50, 体型: 55, 敏捷: 50, 外貌: 50, 智力: 80, 意志: 65, 教育: 85 },
    skills: {
      图书馆使用: 75,
      母语: 80,
      历史: 65,
      神秘学: 50,
      心理学: 50,
      侦查: 45,
      闪避: 25,
      外语: 50,
    },
    sanity: 65,
  },
  古董商: {
    system: "coc7",
    occupation: "古董商",
    attributes: { 力量: 50, 体质: 55, 体型: 55, 敏捷: 55, 外貌: 60, 智力: 70, 意志: 55, 教育: 70 },
    skills: {
      鉴定: 70,
      历史: 60,
      话术: 55,
      估价: 55,
      图书馆使用: 50,
      母语: 70,
      侦查: 45,
      闪避: 30,
    },
    sanity: 60,
  },
};

/**
 * Occupation → one-click persona (ADR-0006, #47). A 1920s 克苏鲁 团需要的是调查员
 * 而非奇幻职业：these fill a coc7 empty seat with a fitting persona.
 */
const PERSONAS: Readonly<Record<string, PersonaSeed>> = {
  调查员: {
    name: "周慎",
    temperament: "审慎多疑，凭细节与直觉拼出真相，越是反常越冷静",
    goals: ["查清这桩反常事件背后的真相", "在保住理智的前提下活着回来"],
  },
  记者: {
    name: "林晚",
    temperament: "嗅觉敏锐，为一篇报道敢闯禁地，话术是她的开锁器",
    goals: ["挖出被掩盖的独家内幕", "让真相见报，哪怕代价高昂"],
  },
  私家侦探: {
    name: "老赵",
    temperament: "见惯人性阴暗，沉默务实，先观察再开口",
    goals: ["接下的案子一定查到底", "在灰色地带守住自己的底线"],
  },
  医生: {
    name: "沈愈",
    temperament: "冷静理性，见过太多死亡，对异常的生理痕迹格外敏感",
    goals: ["弄清这些不合常理的伤亡成因", "尽力救下还能救的人"],
  },
  教授: {
    name: "顾砚",
    temperament: "博学固执，痴迷古籍与禁忌知识，理智与好奇时常拉扯",
    goals: ["破译那卷不该存在的文献", "在求知与疯狂之间守住边界"],
  },
  古董商: {
    name: "唐砚秋",
    temperament: "精于鉴别真伪，对古物的来历有第六感，利益与好奇并存",
    goals: ["追查那件来历不明的古物", "在危险的交易中全身而退"],
  },
};

/** A skill this high is a strength worth tailoring the story to (#95). */
const STRONG = 50;

export const coc7Sheet: SheetModule<Coc7Sheet> = {
  defaultSheet: () => STANDARD,
  presets: PRESETS,
  defaultArchetype: "调查员",
  personaPresets: PERSONAS,
  headline: (s) => s.occupation,
  strengths: (s) => {
    const strong = Object.entries(s.skills).filter(([, v]) => v >= STRONG);
    return [
      ...(s.occupation ? [`职业：${s.occupation}`] : []),
      `擅长：${strong.map(([k, v]) => `${k} ${v}`).join("、") || "无"}`,
    ];
  },
  summary: (s) => [
    `职业：${s.occupation ?? "未写"}`,
    `属性：${pairs(s.attributes) || "未写"}`,
    ...(s.sanity !== undefined || s.luck !== undefined
      ? [
          [
            ...(s.sanity !== undefined ? [`理智 ${s.sanity}`] : []),
            ...(s.luck !== undefined ? [`幸运 ${s.luck}`] : []),
          ].join("、"),
        ]
      : []),
    `技能：${pairs(s.skills) || "无"}`,
  ],
  legalityRules: {
    options:
      "- `coc7`（克苏鲁的呼唤 7 版）：角色是【凡人调查员】——只有职业(occupation) + 属性 + 技能，【没有种族、没有职业职业(class)、没有等级、没有奇幻种族/魔法专精】。出现「半精灵」「游侠/法师等职业」「兽人」「等级」「法术位」这类 D&D 构造 → 一律 FAIL，反馈让玩家改成符合 CoC7 的 1920s 凡人调查员。",
    structure:
      "- `coc7` 的卡应有 职业(occupation) + 属性 + 技能(技能%)；缺这些结构、或带了 种族/职业(class)/等级 这类 D&D 字段 → FAIL。",
  },
  normalize: (raw) => {
    const r = asObject(raw);
    if (r === undefined || (r["system"] !== undefined && r["system"] !== "coc7")) return undefined;
    const occupation = str(r["occupation"]);
    const attributes = numbers(r["attributes"]);
    const sanity = num(r["sanity"]);
    const luck = num(r["luck"]);
    return {
      system: "coc7",
      ...(occupation !== undefined && { occupation }),
      ...(attributes !== undefined && { attributes }),
      skills: numbers(r["skills"]) ?? {},
      ...(sanity !== undefined && { sanity }),
      ...(luck !== undefined && { luck }),
    };
  },
};
