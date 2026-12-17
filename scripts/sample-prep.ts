/**
 * sample-prep.ts — run the LIVE quick-prep agent on a seed and print the
 * scenario, the tool calls it took and how many checks it needed (#93).
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/sample-prep.ts [premise tone climax out.json]
 */
import { writeFileSync } from "node:fs";
import { createQuickPrep } from "../src/adapters/agent-sdk/prep-agent.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { scenarioTerms } from "../src/rules/index.js";

const seed = {
  system: "coc7" as const,
  premise: process.argv[2] || "1925 年上海法租界，一位白俄钢琴师在演出后失踪",
  tone: process.argv[3] || "1920 年代上海，克系悬疑",
  desiredClimax: process.argv[4] || "在苏州河上的废船里阻止一场召唤",
};
const calls: string[] = [];
let checks = 0;
const t0 = Date.now();
const model = process.env.PREP_MODEL || "claude-opus-5-5";
const scenario = await createQuickPrep({
  ...(model && { model }),
  onMessage: (m) => {
    const msg = m as {
      type: string;
      message?: { content?: Array<{ type: string; name?: string }> };
    };
    if (msg.type !== "assistant") return;
    for (const b of msg.message?.content ?? [])
      if (b.type === "tool_use" && b.name) {
        const n = b.name.replace("mcp__prep__", "");
        calls.push(n);
        if (n === "check") checks++;
      }
  },
})(seed);
const secs = ((Date.now() - t0) / 1000).toFixed(0);
console.log(`工具调用（${secs}s，check ${checks} 次）：${calls.join(" → ")}`);
if (!scenario) {
  console.log("❌ 没交稿");
  process.exit(1);
}
const out = process.argv[5] || "scenario-sample.json";
writeFileSync(out, JSON.stringify(scenario, null, 2));
console.log(
  `✅ 交稿：${scenario.title}，违规 ${checkScenario(scenario, scenarioTerms(scenario.system).sections).length} 处，已写入 ${out}`,
);
console.log(
  `结论 ${scenario.revelations.length}（核心 ${scenario.revelations.filter((r) => r.core).length}）· 线索 ${scenario.clues.length} · 人物 ${scenario.npcs.length} · 地点 ${scenario.locations.length} · 时钟 ${scenario.clocks.length} · 主动节点 ${scenario.proactive.length} · 结局 ${scenario.endings.length}`,
);
process.exit(0);
