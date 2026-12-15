/**
 * sample-rehearsal.ts — run the NPC rehearsal (#105) on every character of a
 * scenario JSON, in parallel, and print each dialogue and verdict.
 *
 *   node --env-file=.env --import vite-plus/register scripts/sample-rehearsal.ts scenario.json
 */
import { readFileSync } from "node:fs";
import type { Scenario } from "../src/domain/scenario.js";
import { createRehearsal } from "../src/adapters/agent-sdk/full-prep-agent.js";
import { useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

const agentModel = process.env.AGENT_MODEL || "claude-sonnet-5-5";
useAgentModel(agentModel);
const s = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Scenario;
const { rehearse } = createRehearsal({
  model: agentModel,
  judgeModel: process.env.PREP_MODEL || "claude-opus-5-5",
});
const t0 = Date.now();
const results = await Promise.all(
  s.npcs.map(async (n) => {
    const lines: string[] = [];
    const verdict = await rehearse(s, n.id, lines).catch(
      (e) => `（出错：${String(e).slice(0, 300)}）`,
    );
    return { n, lines, verdict };
  }),
);
for (const { n, lines, verdict } of results) {
  console.log(`\n================ ${n.name}（${n.id}） ================`);
  console.log(lines.join("\n"));
  console.log(`\n—— 评审 ——\n${verdict || "无问题"}`);
}
console.log(`\n用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(0);
