/**
 * consistency-audit.ts — reading the text against the hard facts (ADR-0017).
 *
 * The checker sees structure, not prose: an imported clue said the Macarios
 * "全家同时病倒，很快又离开" while a hard fact had them live there a year — the
 * module's own handout disagrees with its body, and the translation made it
 * worse. A live DM read the clue out, twice. So: an auditor with no tools
 * lists what contradicts the facts, and a fixer works through the list. An
 * in-world document may be wrong — a newspaper can misreport — but then the
 * DM must be told, or it reads the error out as truth. The words and the
 * sections are the book's system's (#134).
 */
import type { RuleSystem } from "../../domain/campaign.js";
import { ruleSystem } from "../../rules/index.js";

/** The auditor: reads the whole draft, lists contradictions, changes nothing. */
export function buildConsistencyAuditPrompt(system: RuleSystem, draft: string): string {
  const r = ruleSystem(system);
  const parts = [
    "线索",
    "人物（动机、秘密、知道什么、反应）",
    "地点",
    "时钟",
    "主动节点",
    ...(r.books?.sections ?? []).map((s) => s.label),
    "结局",
    "公开部分",
  ];
  return [
    `你是团本校对。下面是一份${r.label}团本的全文（JSON，带 id）。「真相」里的硬事实是唯一标准。`,
    "",
    `逐条读${parts.join("、")}的文字，找出和硬事实矛盾、或彼此矛盾的地方：年份、先后、人数、谁做了什么、住了多久、因为什么。`,
    "- 谎言的「对外说法」（cover）本来就是假话，不算矛盾。",
    `- 游戏内的文档、报道、传闻可以是错的，但文字里必须注明它错在哪（${note(system)}），否则主持人会把它当真念出来——没注明的算矛盾。`,
    "- 只挑事实上的矛盾，不挑文笔、不提建议。",
    "",
    "每条一行：`- [所在 id] 写的是「……」；但 [事实 id] 说「……」`。一条都没有，就只写「无矛盾」。",
    "",
    draft,
  ].join("\n");
}

/** Whether the auditor found anything: a line in the asked-for shape (a live
 *  auditor once led its「无矛盾」with a stray English aside). */
export function auditFound(audit: string): boolean {
  return /^\s*-\s*\[/m.test(audit);
}

/** The note that tells the game master a line in the book isn't true (【KP注】). */
const note = (system: RuleSystem) => `【${ruleSystem(system).vocabulary.host}注】`;

/** What the fixer is told (with the prep tools on the same draft). */
export function consistencyFixBrief(system: RuleSystem, audit: string): readonly string[] {
  return [
    "【校对发现的矛盾】",
    audit,
    "",
    "逐条处理（read_draft 先看原文）：",
    "- 写错了的（翻译走样、笔误、自相矛盾），改成和硬事实一致。",
    `- 游戏内文档本身就该是错的（报道失实、传闻夸大），保留它的说法，在文字末尾加${note(system)}写明实情，让主持人知道哪句不能当真。`,
    "- 硬事实本身不改。",
  ];
}
