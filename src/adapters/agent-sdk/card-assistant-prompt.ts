import type { CampaignBible } from "../../domain/campaign.js";

/**
 * card-assistant-prompt.ts — pure assembly of the 开卡向导 system prompt
 * (ADR-0012 Phase 5; #46 live-only fix).
 *
 * The assistant used to run on a generic one-liner with ZERO campaign context —
 * a dungeon-crawl D&D table got offered a modern-day office worker. It now
 * receives the campaign's NON-SECRET framing (system / tone / level band) so
 * the persona it shapes actually fits the table. `secretTruth` is the AIDM's
 * hole card (ADR-0007 blindbox) and must NEVER enter this prompt — hiding = not
 * sending.
 */

const SYSTEM_LABEL: Readonly<Record<string, string>> = {
  coc7: "CoC7（克苏鲁的呼唤 7 版：聊职业与背景，没有种族/职业等级）",
  dnd5e: "D&D5e（龙与地下城 5 版：聊种族、职业，等级按本团等级带）",
};

export function buildCardAssistantPrompt(bible?: CampaignBible): string {
  const base =
    "你是开卡向导：用轻松对话帮玩家把一个角色概念落成一张卡——名字、性格、目标、背景。" +
    "不要主持游戏、不要叙事。聊清楚后复述确认；玩家认可这一版人设时，调用 `hold_card` 工具" +
    "把它落成草稿（名字/性格/目标 + 职业 archetype，D&D5e 还有种族 race），然后提示他点「提交审卡」。" +
    "机械卡要按规则填完整：D&D5e 按职业 1 级可选技能数、加上种族额外给的技能，把选定的技能熟练用 `proficiencies` 传进去；CoC7 按职业技能点用 `skills` 传技能值。" +
    "玩家改主意就继续聊，聊定再调一次 `hold_card` 覆盖旧草稿。" +
    "「【审卡官反馈】」开头的消息是审卡结论：没通过就照着违规项和玩家确认怎么改，再调一次 `hold_card`，然后提示他重新提交审卡。";
  if (!bible) return base;

  const [lo, hi] = bible.levelBand;
  return [
    base,
    "",
    "## 本团语境（人设必须贴合，别捏出不属于这张桌子的角色）",
    `- 规则系统：${SYSTEM_LABEL[bible.system] ?? bible.system}`,
    `- 基调：${bible.tone}`,
    `- 力量层级：${lo} 到 ${hi} 级之间的新人冒险者量级，别聊成传奇大能。`,
    "玩家说「随便」时，就按上面的语境随手捏一个贴题的，不要自创无关背景。",
  ].join("\n");
}
