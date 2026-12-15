/**
 * sample-import.ts — import a published scenario's text into a 母本 (#91,
 * validation of ADR-0017's import target) and print the FIRST check's
 * violations: what the published module lacks by our standard.
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/sample-import.ts source.txt out.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../src/domain/scenario.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { ScenarioPrep } from "../src/runtime/scenario-prep.js";
import { createPrepMcpServer, PREP_TOOLS } from "../src/adapters/agent-sdk/prep-mcp.js";
import { buildImportPrompt } from "../src/adapters/agent-sdk/import-prompt.js";
import { ISOLATED, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");
const source = readFileSync(process.argv[2]!, "utf8");
const out = process.argv[3] || "imported.json";

const prep = new ScenarioPrep();
let done: Scenario | undefined;
const checks: string[] = [];
const calls: string[] = [];
const pending = new Map<string, string>();
const t0 = Date.now();
for await (const m of query({
  prompt: "开始导入。",
  options: {
    ...ISOLATED,
    systemPrompt: buildImportPrompt(source),
    mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s)) },
    allowedTools: PREP_TOOLS,
    permissionMode: "bypassPermissions",
    maxTurns: 120,
    model: process.env.PREP_MODEL || "claude-opus-5-5",
  },
}) as AsyncIterable<{
  type: string;
  message?: {
    content?: Array<{
      type: string;
      name?: string;
      id?: string;
      tool_use_id?: string;
      content?: unknown;
    }>;
  };
}>) {
  for (const b of m.message?.content ?? []) {
    if (m.type === "assistant" && b.type === "tool_use" && b.name) {
      const n = b.name.replace("mcp__prep__", "");
      calls.push(n);
      if (n === "check") pending.set(b.id!, n);
    }
    if (m.type === "user" && b.type === "tool_result" && pending.has(b.tool_use_id!))
      checks.push(JSON.stringify(b.content));
  }
  if (done) break;
}
console.log(
  `工具调用（${((Date.now() - t0) / 60000).toFixed(1)} 分钟）：${calls.length} 次，check ${checks.length} 次`,
);
console.log(
  `\n===== 第一次 check：原模组按我们的标准缺什么 =====\n${(checks[0] ?? "（没有 check）").replace(/\\n/g, "\n")}`,
);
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
