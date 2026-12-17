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
import { scenarioTerms } from "../src/rules/index.js";
import {
  createPrepMcpServer,
  prepTools,
  type PrepToolOptions,
} from "../src/adapters/agent-sdk/prep-mcp.js";
import {
  buildFaithfulImportPrompt,
  buildImportFixPrompt,
  buildImportPrompt,
} from "../src/adapters/agent-sdk/import-prompt.js";
import {
  auditFound,
  buildConsistencyAuditPrompt,
} from "../src/adapters/agent-sdk/consistency-audit.js";
import { ISOLATED, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");
const source = readFileSync(process.argv[2]!, "utf8");
const out = process.argv[3] || "imported.json";

const prep = new ScenarioPrep("coc7");
let done: Scenario | undefined;
const t0 = Date.now();
const minutes = () => ((Date.now() - t0) / 60000).toFixed(1);

async function pass(
  systemPrompt: string,
  toolOpts: PrepToolOptions | "none",
  maxTurns = 120,
): Promise<{ calls: number; said: string }> {
  let calls = 0;
  let said = "";
  const tools = toolOpts === "none" ? undefined : toolOpts;
  for await (const m of query({
    prompt: "开始。",
    options: {
      ...ISOLATED,
      systemPrompt,
      ...(tools && { mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s), tools) } }),
      allowedTools: tools
        ? prepTools(prep, () => {}, tools).map((t) => `mcp__prep__${t.name}`)
        : [],
      permissionMode: "bypassPermissions",
      maxTurns,
      model: process.env.PREP_MODEL || "claude-opus-5-5",
    },
  }) as AsyncIterable<{
    type: string;
    message?: { content?: Array<{ type: string; text?: string }> };
  }>) {
    if (m.type === "assistant")
      for (const b of m.message?.content ?? []) {
        if (b.type === "tool_use") calls += 1;
        if (b.type === "text") said += b.text ?? "";
      }
    // Only a pass that can finish stops on a finished scenario (the audit
    // runs after one, and would stop at its first message).
    if (tools && done) break;
  }
  return { calls, said };
}

// Pass 1 — faithful: no check, no finish, no patching.
const { calls: c1 } = await pass(buildFaithfulImportPrompt(prep.system, source), {
  check: false,
  finish: false,
});
// A list the module never had (no clocks, say) stays unwritten: that is empty.
for (const s of LIST_SECTIONS) if (prep.missing().includes(s) && s !== "hooks") prep.write(s, []);
const missing = prep.missing().filter((s) => s !== "hooks");
const faithful = prep.scenario();
const baseline = faithful ? checkScenario(faithful, scenarioTerms(prep.system).sections) : [];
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
const { calls: c2 } = await pass(buildImportPrompt(prep.system, source, baselineText), {});
console.log(`\n第二遍（补丁，累计 ${minutes()} 分钟）：工具调用 ${c2} 次`);
if (!done) {
  console.log("❌ 没交稿");
  process.exit(1);
}

// Pass 3 — the checker reads structure, not prose: audit the text against the
// hard facts, and fix what it finds.
const audit = (
  await pass(buildConsistencyAuditPrompt(prep.system, prep.render()), "none", 1)
).said.trim();
console.log(`\n===== 一致性校对（累计 ${minutes()} 分钟）=====\n${audit || "（无输出）"}`);
if (auditFound(audit)) {
  const patchedDone = done;
  done = undefined;
  const { calls: c3 } = await pass(buildImportFixPrompt(prep.system, source, audit), {});
  console.log(`\n第三遍（修矛盾，累计 ${minutes()} 分钟）：工具调用 ${c3} 次`);
  done ??= patchedDone;
}
writeFileSync(out, JSON.stringify(done, null, 2));
const patched = JSON.stringify(done).split("【补】").length - 1;
console.log(
  `\n✅ 交稿：${done.title}，违规 ${checkScenario(done, scenarioTerms(done.system).sections).length} 处，【补】${patched} 处，已写入 ${out}`,
);
console.log(
  `结论 ${done.revelations.length}（核心 ${done.revelations.filter((r) => r.core).length}）· 线索 ${done.clues.length} · 人物 ${done.npcs.length} · 地点 ${done.locations.length} · 时钟 ${done.clocks.length} · 主动节点 ${done.proactive.length} · 结局 ${done.endings.length}`,
);
process.exit(0);
