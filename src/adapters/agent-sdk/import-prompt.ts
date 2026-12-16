/**
 * import-prompt.ts — turning a published scenario into a 母本 (ADR-0017's
 * "import" path, first cut for validation). The same structure, tools and
 * checker as prep; the source text is the truth.
 *
 * Two passes. The faithful pass writes only what the module says and leaves
 * the rest empty, so the checker run on it measures the module itself (a
 * single-pass importer patched before its first check, and the check showed
 * only its own leftovers). The patch pass then fills what the structure asks
 * for and the module never wrote (a death's clue moves, a cover story, a
 * proactive node) in the module's spirit — marked 【补】 so a reader can tell
 * the module from the patch.
 */
import { consistencyFixBrief } from "./consistency-audit.js";

const ROLE =
  "你是克苏鲁的呼唤第 7 版（CoC7）的 KP。下面是一本已出版模组的原文（英文）。把它拆成我们的「局面图」结构，写成中文的母本。";

const FAITHFUL_RULES = [
  "- 忠实原文：真相、人物、地点、线索、事件、结局都从原文来，人名地名保留原文并给出中文译名。不要另起故事。",
  "- 原文里的预设调查员不要写进母本（母本与任何一桌无关）。",
  "- 每个人物标明 tier：承载核心线索、撒谎、能推动局面的是 key（由独立 agent 扮演），路人龙套是 minor（由 DM 代言）。",
  "- name 写简短的中文显示名（如「诺特先生」）；原文名、身份写进 persona（他是什么样的人、怎么说话）。inMind 写他心里知道和以为的事，用他的视角。反应里的世界后果和原文给主持人的建议标 dmOnly。原文「若……则……」决定这个人是哪种人的（如检定成败），写成 variants，人物本身只留两种都成立的部分。",
  "- 原文的线索如果要靠技能检定才拿到：它是推进必需的就算核心线索、不设检定（检定只决定代价和附加信息）；不是必需的算附加线索，可以保留检定。",
];

/** Pass 1: only what the module wrote; gaps stay empty for the checker to see. */
export function buildFaithfulImportPrompt(source: string): string {
  return [
    ROLE,
    "",
    "【规矩】",
    ...FAITHFUL_RULES,
    "- **这一遍只抄原文，一个字都不补**。结构要求但原文没写的东西就留空：人物死后/地点被毁后的残留写空字符串、线索去向写空对象；谎言的对外说法原文没写就写空字符串；原文没有的时钟、主动节点、恐怖时刻、结局就不写（列表留空）；时钟某一格原文没写后果就写空字符串。",
    "- 线索的承载者、指向、结论都按原文实际写的来：原文里只有一处能拿到，就只写一个承载者。不要为了好看多挂。",
    "- 不要标【补】，也不要调用校验——这一遍之后会有人拿校验器量原模组本身缺什么。",
    "",
    "【流程】",
    "1. 通读原文，想清楚真相、反派要什么、没人管会怎样（原文写了的话）。",
    "2. 用 write_* 写标题、基调、真相、公开部分（开场引子）、开场节点；用 put_* 一次写 1–5 条结论、人物、地点、线索、时钟、主动节点、恐怖时刻、结局。原文没有的那一类就不写。",
    "3. 原文里有的都写进去了就停。",
    "所有 id 用简短的英文小写。全程只用工具推进，不需要输出别的文字。",
    "",
    "【原文】",
    source,
  ].join("\n");
}

/** Pass 2 (or a single pass when `baseline` is absent): fill the gaps, marked 【补】. */
export function buildImportPrompt(source: string, baseline?: string): string {
  return [
    ROLE,
    ...(baseline !== undefined
      ? [
          "",
          "草稿里已经忠实抄好了原文。校验器量出原模组按我们的标准缺这些：",
          baseline,
          "现在照着补。read_draft 先看草稿；原文抄的部分不要改写，只补缺的。",
        ]
      : []),
    "",
    "【规矩】",
    ...FAITHFUL_RULES,
    "- 结构要求但原文没写的东西（人物死后线索去哪、地点被毁后残留什么、谎言的对外说法、主动节点、时钟每格的后果、恐怖时刻的理智损失），按原文的精神补上，并在那段文字开头标【补】。",
    "",
    "【流程】",
    ...(baseline !== undefined
      ? [
          "1. read_draft 通读草稿，对照上面的缺口。",
          "2. 用 put_* / write_* 补（标【补】），再 check，直到全部通过。",
        ]
      : [
          "1. 通读原文，想清楚真相、反派要什么、没人管会怎样。",
          "2. 用 write_* 写标题、基调、真相、公开部分（开场引子）、开场节点；用 put_* 一次写 1–5 条结论、人物、地点、线索、时钟、主动节点、恐怖时刻、结局。",
          "3. 写齐后调用 check。第一次 check 的违规就是这本模组按我们的标准缺的东西——照着补（标【补】），再 check，直到全部通过。",
        ]),
    `${baseline !== undefined ? 3 : 4}. read_draft 通读改错字，check，finish。`,
    "所有 id 用简短的英文小写。全程只用工具推进，不需要输出别的文字。",
    "",
    "【原文】",
    source,
  ].join("\n");
}

/** Pass 3: the consistency audit's list, fixed against the source. */
export function buildImportFixPrompt(source: string, audit: string): string {
  return [
    ROLE,
    "草稿已经写完并通过了结构校验。现在只处理校对发现的文字矛盾；对照下面的原文判断是翻译走样，还是原文自己就前后不一致。",
    "",
    ...consistencyFixBrief(audit),
    "",
    "改完 check，通过后 finish。全程只用工具推进，不需要输出别的文字。",
    "",
    "【原文】",
    source,
  ].join("\n");
}
