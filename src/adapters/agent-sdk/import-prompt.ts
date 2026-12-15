/**
 * import-prompt.ts — turning a published scenario into a 母本 (ADR-0017's
 * "import" path, first cut for validation). The same structure, tools and
 * checker as prep; the source text is the truth. Where the structure asks for
 * something the module never wrote (a death's clue moves, a cover story, a
 * proactive node), the importer may add it in the module's spirit — marked
 * 【补】 so a reader can tell the module from the patch.
 */
export function buildImportPrompt(source: string): string {
  return [
    "你是克苏鲁的呼唤第 7 版（CoC7）的 KP。下面是一本已出版模组的原文（英文）。把它拆成我们的「局面图」结构，写成中文的母本。",
    "",
    "【规矩】",
    "- 忠实原文：真相、人物、地点、线索、事件、结局都从原文来，人名地名保留原文并给出中文译名。不要另起故事。",
    "- 结构要求但原文没写的东西（人物死后线索去哪、地点被毁后残留什么、谎言的对外说法、主动节点、时钟每格的后果、恐怖时刻的理智损失），按原文的精神补上，并在那段文字开头标【补】。",
    "- 原文里的预设调查员不要写进母本（母本与任何一桌无关）。",
    "- 原文的线索如果要靠技能检定才拿到：它是推进必需的就算核心线索、不设检定（检定只决定代价和附加信息）；不是必需的算附加线索，可以保留检定。",
    "",
    "【流程】",
    "1. 通读原文，想清楚真相、反派要什么、没人管会怎样。",
    "2. 用 write_* 写标题、基调、真相、公开部分（开场引子）、开场节点；用 put_* 一次写 1–5 条结论、人物、地点、线索、时钟、主动节点、恐怖时刻、结局。",
    "3. 写齐后调用 check。第一次 check 的违规就是这本模组按我们的标准缺的东西——照着补（标【补】），再 check，直到全部通过。",
    "4. read_draft 通读改错字，check，finish。",
    "所有 id 用简短的英文小写。全程只用工具推进，不需要输出别的文字。",
    "",
    "【原文】",
    source,
  ].join("\n");
}
