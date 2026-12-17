/**
 * sample-full-prep.ts — run the LIVE full-prep relay (#99) on a seed: each
 * stage's time and tool calls, the red team's report, and the result.
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/sample-full-prep.ts [premise tone climax out.json]
 */
import { writeFileSync } from "node:fs";
import { createFullPrep } from "../src/adapters/agent-sdk/full-prep-agent.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { scenarioTerms } from "../src/rules/index.js";
import { useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const seed = {
  system: "coc7" as const,
  premise: process.argv[2] || "1925 年上海法租界，一位白俄钢琴师在演出后失踪",
  tone: process.argv[3] || "1920 年代上海，克系悬疑",
  desiredClimax: process.argv[4] || "在苏州河上的废船里阻止一场召唤",
};
const t0 = Date.now();
let stageStart = t0;
let calls: string[] = [];
let current = "";
const flush = () => {
  if (!current) return;
  console.log(
    `【${current}】${((Date.now() - stageStart) / 1000).toFixed(0)}s：${calls.join(" → ")}`,
  );
};
const { scenario, report } = await createFullPrep({
  model: process.env.PREP_MODEL || "claude-opus-5-5",
  onStage: (stage) => {
    flush();
    current = stage.label;
    stageStart = Date.now();
    calls = [];
  },
  onMessage: (_stage, m) => {
    const msg = m as {
      type: string;
      message?: { content?: Array<{ type: string; name?: string; text?: string }> };
    };
    if (msg.type !== "assistant") return;
    for (const b of msg.message?.content ?? []) {
      if (b.type === "tool_use" && b.name) calls.push(b.name.replace("mcp__prep__", ""));
    }
  },
})(seed);
flush();
console.log(`\n总耗时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟`);
console.log(`\n===== 真相评审 =====\n${report.truthVerdict?.trim() ?? "（无）"}\n`);
console.log(`\n===== 红队 + 人物自演清单 =====\n${report.review?.trim() ?? "（无）"}\n`);
console.log(`\n===== 一致性校对（交主编前） =====\n${report.audit?.trim() ?? "（无）"}\n`);
console.log(
  `\n===== 各阶段 =====\n${report.stages.map((x) => `${x.label} ${x.seconds}s`).join("\n")}`,
);
console.log(`\n===== 意外 =====\n${report.notes.join("\n") || "（无）"}\n`);
if (!scenario) {
  console.log("❌ 没交稿");
  process.exit(1);
}
const out = process.argv[5] || "scenario-full-sample.json";
writeFileSync(out, JSON.stringify(scenario, null, 2));
console.log(
  `✅ 交稿：${scenario.title}，违规 ${checkScenario(scenario, scenarioTerms(scenario.system).sections).length} 处，已写入 ${out}`,
);
console.log(
  `结论 ${scenario.revelations.length}（核心 ${scenario.revelations.filter((r) => r.core).length}）· 线索 ${scenario.clues.length} · 人物 ${scenario.npcs.length} · 地点 ${scenario.locations.length} · 时钟 ${scenario.clocks.length} · 主动节点 ${scenario.proactive.length} · 结局 ${scenario.endings.length}`,
);
process.exit(0);
