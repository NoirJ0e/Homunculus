import type { RuleSystem } from "./campaign.js";

/**
 * skills.ts — each rule system's STANDARD check vocabulary (#81).
 *
 * A check names one of these entries. `id` is the stable key (CoC: snake_case
 * English; D&D5e: the conventional 3-letter skill keys); `zh` is the canonical
 * Chinese name — what sheets are keyed by, what the engine records and players
 * see; `names` are other spellings a sheet or a GM may use for the same thing
 * (sheet variants, abbreviations), matched exactly — never a fuzzy synonym list:
 * meaning-level mapping ("目击" → 侦查) is the judge's job (SkillResolverPort).
 *
 * `base` (CoC7) is the rulebook base value used when a sheet does not list the
 * skill — an unlisted skill is a beginner's roll, never an automatic 0. Values
 * are written from the CoC 7e rulebook facts (not copied from any dataset).
 */
export type SkillKind = "skill" | "characteristic" | "sanity" | "luck";

export interface SkillEntry {
  readonly id: string;
  readonly zh: string;
  readonly en: string;
  readonly kind: SkillKind;
  /** Other exact spellings (sheet variants, abbreviations). */
  readonly names?: readonly string[];
  /** CoC7 base value: a number, or derived from the sheet's characteristics. */
  readonly base?: number | ((attributes: Readonly<Record<string, number>>) => number);
}

const skill = (
  id: string,
  zh: string,
  en: string,
  base: SkillEntry["base"],
  names?: readonly string[],
): SkillEntry => ({
  id,
  zh,
  en,
  kind: "skill",
  ...(base !== undefined && { base }),
  ...(names && { names }),
});

const characteristic = (
  id: string,
  zh: string,
  en: string,
  names?: readonly string[],
): SkillEntry => ({ id, zh, en, kind: "characteristic", ...(names && { names }) });

const COC7: readonly SkillEntry[] = [
  skill("accounting", "会计", "Accounting", 5),
  skill("anthropology", "人类学", "Anthropology", 1),
  skill("appraise", "估价", "Appraise", 5, ["鉴定"]),
  skill("archaeology", "考古学", "Archaeology", 1),
  skill("art_craft", "技艺", "Art/Craft", 5, ["艺术"]),
  skill("art_craft_photography", "摄影", "Art/Craft (Photography)", 5, ["技艺（摄影）"]),
  skill("charm", "魅惑", "Charm", 15),
  skill("climb", "攀爬", "Climb", 20),
  skill("credit_rating", "信用评级", "Credit Rating", 0, ["信用"]),
  skill("cthulhu_mythos", "克苏鲁神话", "Cthulhu Mythos", 0),
  skill("disguise", "乔装", "Disguise", 5),
  skill("dodge", "闪避", "Dodge", (a) => Math.floor((a["敏捷"] ?? 0) / 2)),
  skill("drive_auto", "汽车驾驶", "Drive Auto", 20, ["驾驶"]),
  skill("electrical_repair", "电气维修", "Electrical Repair", 10),
  skill("fast_talk", "话术", "Fast Talk", 5),
  skill("fighting_brawl", "斗殴", "Fighting (Brawl)", 25, ["格斗（斗殴）"]),
  skill("firearms_handgun", "射击（手枪）", "Firearms (Handgun)", 20, ["手枪"]),
  skill("firearms_rifle", "射击（步枪/霰弹枪）", "Firearms (Rifle/Shotgun)", 25, [
    "步枪",
    "霰弹枪",
  ]),
  skill("first_aid", "急救", "First Aid", 30),
  skill("history", "历史", "History", 5),
  skill("intimidate", "恐吓", "Intimidate", 15),
  skill("jump", "跳跃", "Jump", 20),
  skill("language_other", "外语", "Language (Other)", 1, ["其他语言"]),
  skill("language_own", "母语", "Language (Own)", (a) => a["教育"] ?? 0, ["语言（母语）"]),
  skill("law", "法律", "Law", 5),
  skill("library_use", "图书馆使用", "Library Use", 20, ["图书馆"]),
  skill("listen", "聆听", "Listen", 20),
  skill("locksmith", "锁匠", "Locksmith", 1),
  skill("mechanical_repair", "机械维修", "Mechanical Repair", 10),
  skill("medicine", "医学", "Medicine", 1),
  skill("natural_world", "博物学", "Natural World", 10),
  skill("navigate", "导航", "Navigate", 10),
  skill("occult", "神秘学", "Occult", 5),
  skill("operate_heavy_machinery", "操作重型机械", "Operate Heavy Machinery", 1),
  skill("persuade", "说服", "Persuade", 10),
  skill("pilot", "驾驶（飞行器/船）", "Pilot", 1),
  skill("psychoanalysis", "精神分析", "Psychoanalysis", 1),
  skill("psychology", "心理学", "Psychology", 10),
  skill("ride", "骑术", "Ride", 5),
  skill("science_astronomy", "天文学", "Science (Astronomy)", 1),
  skill("science_biology", "生物学", "Science (Biology)", 1),
  skill("science_chemistry", "化学", "Science (Chemistry)", 1),
  skill("science_cryptography", "密码学", "Science (Cryptography)", 1),
  skill("science_forensics", "法医学", "Science (Forensics)", 1),
  skill("science_geology", "地质学", "Science (Geology)", 1),
  skill("science_mathematics", "数学", "Science (Mathematics)", 1),
  skill("science_pharmacy", "药学", "Science (Pharmacy)", 1),
  skill("science_physics", "物理学", "Science (Physics)", 1),
  skill("sleight_of_hand", "妙手", "Sleight of Hand", 10),
  skill("spot_hidden", "侦查", "Spot Hidden", 25, ["侦察"]),
  skill("stealth", "潜行", "Stealth", 20),
  skill("survival", "生存", "Survival", 10),
  skill("swim", "游泳", "Swim", 20),
  skill("throw", "投掷", "Throw", 20),
  skill("track", "追踪", "Track", 10, ["跟踪"]),
  characteristic("str", "力量", "STR", ["strength"]),
  characteristic("con", "体质", "CON", ["constitution"]),
  characteristic("siz", "体型", "SIZ", ["size"]),
  characteristic("dex", "敏捷", "DEX", ["dexterity"]),
  characteristic("app", "外貌", "APP", ["appearance"]),
  // The Idea roll is an INT roll, the Know roll an EDU roll.
  characteristic("int", "智力", "INT", ["intelligence", "灵感", "idea"]),
  characteristic("pow", "意志", "POW", ["power"]),
  characteristic("edu", "教育", "EDU", ["education", "知识", "know"]),
  { id: "san", zh: "理智", en: "Sanity", kind: "sanity", names: ["san"] },
  { id: "luck", zh: "幸运", en: "Luck", kind: "luck" },
];

const DND5E: readonly SkillEntry[] = [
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

export const SKILLS: Readonly<Record<RuleSystem, readonly SkillEntry[]>> = {
  coc7: COC7,
  dnd5e: DND5E,
};

/** Comparison form: NFKC (full-width → ASCII), case-folded, spaces dropped, and
 *  a trailing 检定/判定/check/roll (or leading roll) removed. */
export function normalizeSkillText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^roll/, "")
    .replace(/(检定|判定|check|roll)$/, "");
}

function namesOf(entry: SkillEntry): string[] {
  return [entry.id, entry.zh, entry.en, ...(entry.names ?? [])];
}

/** The entry this text names exactly (id / zh / en / a listed spelling). */
export function findSkill(system: RuleSystem, text: string): SkillEntry | undefined {
  const want = normalizeSkillText(text);
  if (want === "") return undefined;
  return SKILLS[system].find((e) => namesOf(e).some((n) => normalizeSkillText(n) === want));
}

/** The value a sheet record holds under any of the entry's spellings (a sheet
 *  may say 图书馆 for 图书馆使用, or STR for 力量). */
export function recordValue(
  entry: SkillEntry,
  record: Readonly<Record<string, number>> | undefined,
): number | undefined {
  if (record === undefined) return undefined;
  const wanted = new Set(namesOf(entry).map(normalizeSkillText));
  for (const [k, v] of Object.entries(record)) if (wanted.has(normalizeSkillText(k))) return v;
  return undefined;
}

/** A short list of the system's standard names, for the DM's tool description
 *  and for a rejected call. */
export function standardNames(system: RuleSystem): string {
  return SKILLS[system].map((e) => e.zh).join("、");
}
