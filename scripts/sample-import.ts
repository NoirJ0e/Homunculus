/**
 * sample-import.ts — import a published scenario's text into a 母本 (#91,
 * validation of ADR-0017's import target), in two passes: a faithful copy
 * (gaps left empty) that the checker measures — what the published module
 * lacks by our standard — then a patch pass that fills the gaps, marked 【补】.
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/sample-import.ts source.txt out.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../src/domain/scenario.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { LIST_SECTIONS, ScenarioPrep } from "../src/runtime/scenario-prep.js";
import {
  createPrepMcpServer,
  prepTools,
  type PrepToolOptions,
} from "../src/adapters/agent-sdk/prep-mcp.js";
import {
  buildFaithfulImportPrompt,
  buildImportPrompt,
} from "../src/adapters/agent-sdk/import-prompt.js";
import { ISOLATED, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");
const source = readFileSync(process.argv[2]!, "utf8");
const out = process.argv[3] || "imported.json";

const prep = new ScenarioPrep();
let done: Scenario | undefined;
const t0 = Date.now();
const minutes = () => ((Date.now() - t0) / 60000).toFixed(1);

async function pass(systemPrompt: string, toolOpts: PrepToolOptions): Promise<number> {
  let calls = 0;
  for await (const m of query({
    prompt: "开始。",
    options: {
      ...ISOLATED,
      systemPrompt,
      mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s), toolOpts) },
      allowedTools: prepTools(prep, () => {}, toolOpts).map((t) => `mcp__prep__${t.name}`),
      permissionMode: "bypassPermissions",
      maxTurns: 120,
      model: process.env.PREP_MODEL || "claude-opus-5-5",
    },
  }) as AsyncIterable<{ type: string; message?: { content?: Array<{ type: string }> } }>) {
    if (m.type === "assistant")
      calls += (m.message?.content ?? []).filter((b) => b.type === "tool_use").length;
    if (done) break;
  }
  return calls;
}

// Pass 1 — faithful: no check, no finish, no patching.
const c1 = await pass(buildFaithfulImportPrompt(source), { check: false, finish: false });
// A list the module never had (no clocks, say) stays unwritten: that is empty.
for (const s of LIST_SECTIONS) if (prep.missing().includes(s) && s !== "hooks") prep.write(s, []);
const missing = prep.missing().filter((s) => s !== "hooks");
const faithful = prep.scenario();
const baseline = faithful ? checkScenario(faithful) : [];
const baselineText = faithful
  ? baseline.map((v, i) => `${i + 1}. [${v.rule}] ${v.message}`).join("\n") || "（无）"
  : `还没写：${missing.join("、")}`;
writeFileSync(
  out.replace(/\.json$/, "") + ".faithful.json",
  JSON.stringify(faithful ?? {}, null, 2),
);
const byRule = new Map<string, number>();
for (const v of baseline) byRule.set(v.rule, (byRule.get(v.rule) ?? 0) + 1);
console.log(`第一遍（忠实抄录，${minutes()} 分钟）：工具调用 ${c1} 次`);
console.log(
  `\n===== 原模组按我们的标准缺什么：${baseline.length} 处（${[...byRule].map(([r, n]) => `${r}×${n}`).join("、")}）=====\n${baselineText}`,
);

// Pass 2 — patch.
const c2 = await pass(buildImportPrompt(source, baselineText), {});
console.log(`\n第二遍（补丁，累计 ${minutes()} 分钟）：工具调用 ${c2} 次`);
if (!done) {
  console.log("❌ 没交稿");
  process.exit(1);
}
writeFileSync(out, JSON.stringify(done, null, 2));
const patched = JSON.stringify(done).split("【补】").length - 1;
console.log(
  `\n✅ 交稿：${done.title}，违规 ${checkScenario(done).length} 处，【补】${patched} 处，已写入 ${out}`,
);
console.log(
  `结论 ${done.revelations.length}（核心 ${done.revelations.filter((r) => r.core).length}）· 线索 ${done.clues.length} · 人物 ${done.npcs.length} · 地点 ${done.locations.length} · 时钟 ${done.clocks.length} · 主动节点 ${done.proactive.length} · 结局 ${done.endings.length}`,
);
process.exit(0);
