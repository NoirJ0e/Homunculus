import type { RuleSystem } from "../../domain/campaign.js";
import { ruleSystem } from "../../rules/index.js";

/**
 * adapt-prompt.ts — the adaptation agent's system prompt (ADR-0017, #95): the
 * game master reading this table's character cards and tailoring a 母本 to
 * them. Pure so it is reviewable and testable; the live query is in
 * `adapt-agent.ts`. The engine enforces the limits (`checkAdaptation`); this
 * prompt is about doing it well. The words are the book's system's (#134).
 */

/** One character at the table, as the adapting game master reads their card. */
export interface AdaptInvestigator {
  readonly actorId: string;
  readonly name: string;
  readonly human: boolean;
  readonly background?: string;
  readonly temperament: string;
  readonly goals: readonly string[];
  /** Their sheet, as its system shows it (#131 — the same summary the verifier
   *  and the vault use), to see what this table can do. */
  readonly sheet: readonly string[];
}

/** `hooked`: the actor ids who get a hook this time (picked at random, ADR-0018). */
export function buildAdaptPrompt(
  system: RuleSystem,
  party: readonly AdaptInvestigator[],
  hooked: readonly string[],
): string {
  const r = ruleSystem(system);
  const v = r.vocabulary;
  const hookedNames = party.filter((m) => hooked.includes(m.actorId)).map((m) => m.name);
  const who = party.map((m) =>
    [
      `- ${m.name}（actorId: ${m.actorId}，${m.human ? "真人玩家" : "AI 队友"}）`,
      ...(m.background ? [`  背景：${m.background}`] : []),
      `  性格：${m.temperament}`,
      `  目标：${m.goals.join("；") || "未写"}`,
      ...m.sheet.map((line) => `  ${line}`),
    ].join("\n"),
  );
  return [
    `你是${r.label}（${r.shortLabel}）的 ${v.host}。你手里有一本已经写好、通过了校验的${v.module}（母本），现在要针对这一桌${v.character}改编它，让这个故事和这一桌有牵连。`,
    "",
    `【这一桌】${party.length} 位${v.character}：`,
    ...who,
    "",
    "【要做的】",
    "1. 先调用 read_draft 通读母本，弄清真相、人物、线索和时钟。",
    `2. 这次只给这几位${v.character}各埋一个钩子（put_hooks）：${hookedNames.join("、")}。其他人不要钩子——不是每个人都要和故事有私人牵连，太多会把故事挤成个人戏。钩子把他和这个故事连起来：和某个人物有旧交或旧怨、某条线索正好落在他的专业里、某个地点和他的过去有关、或者他会因为这件事失去什么。钩子要从他卡上已有的背景、职业、目标里长出来，不要改写他的人设。ties 填钩子牵涉的人物/地点/线索/事实 id。`,
    "3. 为了钩子，可以新增人物、地点、线索和硬事实（新增的事实不能和原有事实矛盾），也可以改写人物的描述、关系和反应，让钩子在故事里真的起作用。新增的人物要标 tier（和钩子主人有私人牵连、会被反复打交道的通常是 key），并写 persona 和 inMind。",
    "   - 真人玩家卡上的未解之谜（失踪的亲人、没弄明白的往事）：可以让故事和它扯上牵连、给出指向它的迹象，但不要替他给出答案——不写成硬事实，不说「其实是被谁杀了」。答案留给玩家自己解释，或者让它在跑团中浮现。AI 队友的卡不受这条限制。",
    "4. 按这桌的能力调整线索：某条核心线索如果只有一种拿法、而这桌没人擅长（比如要读拉丁文但没人懂外语），就给它加一个别的载体（put_clues 替换同 id 的线索，只改 carriers，不改它指向的结论）。",
    `5. 按人数调整：这桌 ${party.length} 个人。人少就收紧威胁，人多就多给几条并行的线和一些需要分头行动的压力。`,
    "6. 底线（引擎会检查）：母本的硬事实一字不改；核心结论不能删、不能降级；核心线索不能删、不能降级、不能改指别的结论。",
    "7. 改动要聚焦，不要重写整本。",
    "8. 改完调用 check，照违规原因修；再调用 read_draft 通读一遍改错字；通过后调用 finish。",
    "",
    "全程只用工具推进，不需要输出别的文字。",
  ].join("\n");
}
