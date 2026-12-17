/**
 * refine-npcs.ts — give an older scenario's key characters an actor's card
 * (#125): short name, persona, inMind, dmOnly world consequences. Prints each
 * key character's actor card before and after.
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/refine-npcs.ts in.json out.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { npcTier, type Scenario } from "../src/domain/scenario.js";
import { EMPTY_LEDGER, npcActorBrief } from "../src/domain/scenario-ledger.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { ScenarioPrep } from "../src/runtime/scenario-prep.js";
import { scenarioTerms } from "../src/rules/index.js";
import { createPrepMcpServer, prepTools } from "../src/adapters/agent-sdk/prep-mcp.js";
import { buildRefineNpcsPrompt } from "../src/adapters/agent-sdk/refine-npcs-prompt.js";
import { runOnce, useAgentModel } from "../src/adapters/agent-sdk/run-query.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");
const before = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Scenario;
const out = process.argv[3] || "refined.json";
const keys = before.npcs.filter((n) => npcTier(before, n) === "key").map((n) => n.id);

const prep = new ScenarioPrep(before.system, { from: before });
const tools = { only: ["npcs"] as const, check: false, finish: false };
const t0 = Date.now();
await runOnce({
  systemPrompt: buildRefineNpcsPrompt(before.system, keys),
  prompt: "开始整理。",
  maxTurns: 40,
  timeoutMs: 15 * 60_000,
  mcpServers: { prep: createPrepMcpServer(prep, () => {}, tools) },
  allowedTools: prepTools(prep, () => {}, tools).map((t) => `mcp__prep__${t.name}`),
  model: process.env.PREP_MODEL || "claude-opus-5-5",
});
const after = prep.scenario()!;
writeFileSync(out, JSON.stringify(after, null, 2));
console.log(
  `整理完（${((Date.now() - t0) / 60000).toFixed(1)} 分钟），违规 ${checkScenario(after, scenarioTerms(after.system).sections).length} 处，已写入 ${out}`,
);
for (const id of keys) {
  console.log(`\n===== ${id} 整理前 =====\n${npcActorBrief(before, id, EMPTY_LEDGER)}`);
  console.log(`\n===== ${id} 整理后 =====\n${npcActorBrief(after, id, EMPTY_LEDGER)}`);
}
process.exit(0);
