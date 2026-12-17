/**
 * sample-adapt.ts — run the LIVE adaptation agent (#95) on a 母本 JSON (e.g.
 * one written by scripts/sample-prep.ts) for a fixed sample table of three,
 * and print the hooks, what changed and the check result.
 *
 *   [PREP_MODEL=…] node --env-file=.env --import vite-plus/register scripts/sample-adapt.ts master.json [out.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Scenario } from "../src/domain/scenario.js";
import { checkAdaptation } from "../src/domain/scenario-check.js";
import { useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";
import { createAdapt } from "../src/adapters/agent-sdk/adapt-agent.js";
import type { AdaptInvestigator } from "../src/adapters/agent-sdk/adapt-prompt.js";
import { ruleSystem, scenarioTerms } from "../src/rules/index.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

/** A CoC7 card, as the adaptation reads it (its sheet summary, #131). */
const coc7 = (occupation: string, skills: Record<string, number>) =>
  ruleSystem("coc7").sheet.summary({ system: "coc7", occupation, skills });

const master = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Scenario;
const party: AdaptInvestigator[] = [
  {
    actorId: "player",
    name: "林默",
    human: true,
    background:
      "《申报》社会版记者，跑了十年码头和巡捕房。弟弟林朔三年前在苏州河边失踪，至今下落不明。",
    temperament: "沉默寡言，对权势冷嘲热讽；一旦咬住就不松口。",
    goals: ["查清弟弟失踪的真相", "写一篇让巡捕房难堪的报道"],
    sheet: coc7("记者", { 侦查: 60, 话术: 65, 图书馆使用: 60, 心理学: 50 }),
  },
  {
    actorId: "ai-zhou",
    name: "周慎",
    human: false,
    background:
      "前海军军医，甲午后在旅顺见过太多溺死的人，如今在法租界开私人诊所，常替白俄难民看病不收钱。",
    temperament: "冷静克制，但对见死不救的人毫不留情。",
    goals: ["弄明白那些溺死者为什么都面带笑容", "攒钱送女儿去法国念书"],
    sheet: coc7("医生", { 医学: 70, 急救: 65, 心理学: 55 }),
  },
  {
    actorId: "ai-su",
    name: "苏婉",
    human: false,
    background:
      "家传古玩行的独女，母亲是哈尔滨来的俄国人，自小会说俄语，常替白俄贵族估价典当的家传旧物。",
    temperament: "精明圆滑，嘴上不饶人，心软。",
    goals: ["把母亲留下的那本俄文日记读懂", "保住家里快撑不下去的铺子"],
    sheet: coc7("古董商", { 估价: 65, "外语（俄语）": 60, 历史: 55, 话术: 50 }),
  },
];

const calls: string[] = [];
const t0 = Date.now();
const adapted = await createAdapt({
  model: process.env.PREP_MODEL || "claude-opus-5-5",
  onMessage: (m) => {
    const msg = m as {
      type: string;
      message?: { content?: Array<{ type: string; name?: string }> };
    };
    if (msg.type === "assistant")
      for (const b of msg.message?.content ?? [])
        if (b.type === "tool_use" && b.name) calls.push(b.name.replace("mcp__prep__", ""));
  },
})(master, party);
console.log(`工具调用（${((Date.now() - t0) / 1000).toFixed(0)}s）：${calls.join(" → ")}`);
if (!adapted) {
  console.log("❌ 没完成改编");
  process.exit(1);
}
const v = checkAdaptation(master, adapted, party, scenarioTerms(master.system));
console.log(`✅ 改编完成，违规 ${v.length} 处`);
for (const h of adapted.hooks ?? [])
  console.log(`钩子 ${h.name}：${h.text}（${h.ties.join("、")}）`);
const added = (k: "npcs" | "locations" | "clues") =>
  adapted[k].filter((x) => !master[k].some((y) => y.id === x.id)).map((x) => x.id);
const changed = (k: "npcs" | "locations" | "clues") =>
  adapted[k]
    .filter((x) => {
      const y = master[k].find((z) => z.id === x.id);
      return y && JSON.stringify(y) !== JSON.stringify(x);
    })
    .map((x) => x.id);
for (const k of ["npcs", "locations", "clues"] as const)
  console.log(`${k}：新增 ${added(k).join("、") || "无"}；改动 ${changed(k).join("、") || "无"}`);
console.log(
  `新增事实：${
    adapted.truth.facts
      .filter((f) => !master.truth.facts.some((g) => g.id === f.id))
      .map((f) => f.text)
      .join("；") || "无"
  }`,
);
writeFileSync(process.argv[3] || "adapted-sample.json", JSON.stringify(adapted, null, 2));
process.exit(0);
