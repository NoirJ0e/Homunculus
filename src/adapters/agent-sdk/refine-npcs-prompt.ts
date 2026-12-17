import type { RuleSystem } from "../../domain/campaign.js";
import { ruleSystem } from "../../rules/index.js";

/**
 * refine-npcs-prompt.ts — bring an older scenario's key characters up to the
 * actor's-card shape (#125): a short name, a persona (who they are, how they
 * talk), what they know in their own terms, and the world's consequences
 * marked for the game master only. Everything else about them stays word
 * for word. The words are the scenario's system's (#134).
 */
export function buildRefineNpcsPrompt(system: RuleSystem, keyIds: readonly string[]): string {
  const r = ruleSystem(system);
  return [
    `你是${r.label}（${r.shortLabel}）的 ${r.vocabulary.host}。这份团本里的重要人物要交给独立的 agent 照着人物卡来演，但他们的卡是给主持人写的，演员没法用。逐个整理这些人物：`,
    `要整理的人物：${keyIds.join("、")}`,
    "",
    "先 read_draft 读全本。然后对每个人物用 put_npcs 重写他（同 id 就是替换），只改这几处：",
    "- name：简短的中文显示名（如「诺特先生」「露丝」），去掉括号译名和头衔后缀。",
    "- persona：他是什么样的人、怎么说话——身份、年纪、脾气、口头禅、说话的腔调。从团本里能看出的就照着写，看不出的按他的身份和动机合理地补，别和团本矛盾。",
    "- inMind：他心里知道和以为的事，用他的视角写（「我只知道……」「我觉得……」）。只写他真的知道的；他不知道的真相别写进去。",
    "- reactsTo 里，凡是世界层面的后果（他会死、警方会来、别人会怎样）或者写给主持人的说明（原文建议……），加 dmOnly: true；他自己选择做的事不加。",
    "- 如果动机、秘密里写的是「若……则……」的分支（比如「若检定失败，他是个无良之人」），把每种可能拆成 variants（id、when、它不同的 motive/secret/persona/inMind；只有某一种才会撒的谎、才有的反应，也移进那一种的 lies/reactsTo），人物本身的这些字段只留两种都成立的部分。",
    "  分支里的字段直接写这一种人定下来之后的样子（「只想捞一笔」），不要再写「若……」「如果他是……」这种条件句；条件只写在 when 里。",
    "- 每个谎言补上 topic：这件事用他自己会用的几个字说（「1912 年那份卷宗」），不要整段引用线索原文。",
    "其他字段（资源、knows、谎言的其余部分、死后留下什么）和没有分支的动机、秘密一字不改，原样写回。",
    "全部人物整理完就停。全程只用工具推进，不需要输出别的文字。",
  ].join("\n");
}
