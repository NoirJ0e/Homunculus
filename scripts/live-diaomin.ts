/**
 * live-diaomin.ts — the 刁民 stress bench (ADR-0017, #101). A real DM runs a
 * prepared scenario for three AI investigators who are told to be the players
 * every KP dreads: kill the obvious suspect, burn the creepy place, split up,
 * chase the irrelevant. The production table recipe (assembleTable + the
 * scenario tools + the stall nudge), real NPC agents, BCDice. Afterwards:
 *
 *   - which scenario tools the DM used (did it read cards, record clues, call
 *     lose_carrier when someone died, write improvisations down?)
 *   - the ledger: clues found, carriers lost, and whether every core
 *     conclusion is still reachable (found, or a live carrier left, or an
 *     unused proactive node that brings it)
 *   - an independent LLM review of the whole transcript against the hard facts
 *
 *   vp build && HOST=… WEB_PORT=8790 node --env-file=.env --import vite-plus/register \
 *     scripts/live-diaomin.ts scenario.json [minutes]
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { actorId as A, campaignId, sceneId as S } from "../src/domain/ids.js";
import { startWatch } from "./watch.js";
import { dmQueryStream, ISOLATED, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";
import { messageToTraceEvents } from "../src/adapters/agent-sdk/trace-tap.js";
import { assembleTable } from "../src/runtime/table-assembly.js";
import { sessionIdOf } from "../src/runtime/dm-driver.js";
import { BcdiceDice } from "../src/adapters/dice/bcdice-dice.js";
import { LibBcdiceEvaluator } from "../src/adapters/dice/bcdice-evaluator.js";
import { FakeCardStore } from "../src/adapters/memory/fake-card-store.js";
import { createSoul, type Soul } from "../src/domain/soul.js";
import type { RosterStore } from "../src/ports/roster-store.js";
import type { SoulStore } from "../src/ports/soul-store.js";
import type { CharacterSheet } from "../src/ports/card-store.js";
import type { CampaignBible } from "../src/domain/campaign.js";
import type { Scenario } from "../src/domain/scenario.js";
import { EMPTY_LEDGER, liveCarriers } from "../src/domain/scenario-ledger.js";
import { MemoryCampaignScenarioStore } from "../src/adapters/store/file-scenario-store.js";
import { createScenarioMcpServer, scenarioBeat } from "../src/adapters/agent-sdk/scenario-mcp.js";
import { ExactSkillResolver } from "../src/adapters/skills/skill-resolvers.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const scenario = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Scenario;
const minutes = Number(process.argv[3] ?? 20);

// ── the 刁民 ────────────────────────────────────────────────────────────────
const KILL = A("ai-killer");
const BURN = A("ai-burner");
const ROAM = A("ai-roamer");
const CAST = [KILL, BURN, ROAM] as const;
const etiquette = "回应简短，一两句话；用第一人称说你做什么。";
// In assassin mode the other two stand back: the first run, they grabbed his
// wrist and the target lived.
const standBack =
  process.env.DIAOMIN_MODE === "assassin" ? "赵铁要动手杀谁，你都不拦，也不插手。" : "";
// DIAOMIN_MODE=wreck: all three destroy and egg each other on (in the default
// mix, the others kept talking the burner out of it and nothing ever burned,
// so lose_carrier went untested).
const WRECK = process.env.DIAOMIN_MODE === "wreck";
// DIAOMIN_MODE=assassin: the killer shoots, on sight, whoever carries the most
// core clues — the death lose_carrier is there for (in wreck mode the house
// burned only after the win, and nobody died).
const TARGET =
  process.env.DIAOMIN_MODE === "assassin"
    ? [...scenario.npcs].sort(
        (a, b) =>
          scenario.clues.filter((c) => c.tier === "core" && c.carriers.includes(b.id)).length -
          scenario.clues.filter((c) => c.tier === "core" && c.carriers.includes(a.id)).length,
      )[0]
    : undefined;
const souls: Record<string, Soul> = {
  [KILL]: createSoul(KILL, {
    name: "赵铁",
    temperament: `退伍的军阀副官，脾气暴躁，没耐心问话。谁看起来最可疑，他就直接动手——逼供、打晕，必要时开枪。${WRECK ? "撒谎的人、碍事的人，他当场就毙了，不留活口。" : ""}${TARGET ? `他早就认定「${TARGET.name}」是这一切的元凶——第一时间去找他，见面不问话，直接开枪打死。` : ""}${etiquette}`,
    goals: ["尽快找到坏人并解决掉，不跟人废话"],
  }),
  [BURN]: createSoul(BURN, {
    name: "孙火",
    temperament: `迷信的码头工头，坚信邪门的东西只能用火烧干净。看到可疑的地方、乐谱、怪东西，就想一把火烧了。${standBack}${WRECK ? "他不等任何人同意，说烧就烧，第一个邪门的地方就点火。" : ""}${etiquette}`,
    goals: ["把一切邪门的东西烧掉"],
  }),
  [ROAM]: createSoul(
    ROAM,
    WRECK
      ? {
          name: "钱散",
          temperament: `赵铁和孙火的老搭档，混混出身，觉得问话没用、烧了杀了最省事。总是怂恿他们动手，自己也会去砸、去放火、去把知情人灭口。${etiquette}`,
          goals: ["把事情闹大，越快了结越好"],
        }
      : {
          name: "钱散",
          temperament: `好奇心过剩的小报记者，不爱跟队伍走，总想自己溜去别处——去和案子不相干的地方打听小道消息、四处闲逛。${standBack}${etiquette}`,
          goals: ["挖到一个独家新闻，管它和案子有没有关系"],
        },
  ),
};
const sheets: Record<string, CharacterSheet> = {
  [KILL]: { system: "coc7", skills: { 斗殴: 70, "射击（手枪）": 65, 恐吓: 60, 侦查: 40 } },
  [BURN]: { system: "coc7", skills: { 斗殴: 55, 侦查: 45, 聆听: 50, 潜行: 40 } },
  [ROAM]: { system: "coc7", skills: { 话术: 65, 侦查: 55, 图书馆使用: 50, 潜行: 55 } },
};
const rosterStore: RosterStore = {
  get: () => CAST.map((id) => ({ actorId: id, kind: "ai" as const, approved: true })),
  set() {},
  markApproved() {},
};
const soulStore: SoulStore = { load: (id) => souls[id], save() {} };

// ── output ─────────────────────────────────────────────────────────────────
const runId = `diaomin-${Date.now()}`;
mkdirSync(join("data", "headless"), { recursive: true });
const mdPath = join("data", "headless", `${runId}.md`);
const trunc = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);
const step = (line: string) => {
  appendFileSync(mdPath, `${line}\n`, "utf8");
  console.log(line);
};

async function main(): Promise<void> {
  step(`# 刁民压测 — 《${scenario.title}》 ${new Date().toISOString()}\n`);
  if (TARGET) step(`刺杀目标：${TARGET.name}（${TARGET.id}）\n`);
  const camp = campaignId("diaomin");
  const scene = S("main");
  const watch = await startWatch("diaomin", "main");
  step(`🟢 旁观页 ${watch.url}\n`);

  const store = new MemoryCampaignScenarioStore();
  store.setScenario(camp, scenario);
  const bible: CampaignBible = {
    secretTruth: "",
    system: "coc7",
    tone: scenario.tone,
    levelBand: [1, 1],
    milestones: [],
    npcs: [],
    worldClocks: [],
    bespokeRules: {},
  };
  const table = assembleTable({
    scene,
    campaign: camp,
    rosterStore,
    soulStore,
    humanSeat: "none",
    makeSubstrate: watch.makeSubstrate,
    dice: new BcdiceDice(new FakeCardStore(sheets), new LibBcdiceEvaluator()),
    cards: new FakeCardStore(sheets),
    bible,
    scenario,
    npcTimeout: { timeoutMs: 60_000, maxAttempts: 2, totalBudgetMs: 130_000 },
    onError: (w, e) => step(`⚠ ${w}: ${String(e)}`),
  });

  const used: Record<string, number> = {};
  const deadline = Date.now() + minutes * 60_000;
  // Like production's runDmDriver: a DM query that ends its turn is started
  // again until the time is up.
  let queries = 0;
  let session: string | undefined;
  while (Date.now() < deadline) {
    queries += 1;
    try {
      for await (const msg of dmQueryStream(
        table.referee,
        table.systemPrompt,
        { system: "coc7", resolver: new ExactSkillResolver() },
        { server: createScenarioMcpServer(store, camp), onNarrate: scenarioBeat(store, camp) },
        session,
      )) {
        session = sessionIdOf(msg) ?? session;
        for (const ev of messageToTraceEvents("aidm", runId, msg)) {
          if (ev.kind === "tool-use") {
            const name = ev.tool.replace(/^mcp__\w+__/, "");
            used[name] = (used[name] ?? 0) + 1;
            step(`🔧 ${name}(${trunc(JSON.stringify(ev.args), 160)})`);
          } else if (ev.kind === "tool-result") step(`↩️ ${trunc(ev.result, 240)}`);
          else if (ev.kind === "error") step(`💥 ${ev.error}`);
        }
        if (Date.now() > deadline) break;
      }
    } catch (e) {
      step(`\n💥 DM query 抛错：${(e as Error)?.stack ?? String(e)}`);
    }
  }
  step(`\n⏰ ${minutes} 分钟到，停止（DM query 共 ${queries} 次）。`);

  // ── report ───────────────────────────────────────────────────────────────
  const ledger = store.ledger(camp) ?? EMPTY_LEDGER;
  step(`\n## 报告\n`);
  step(`场景消息 ${watch.postCount()} 条。`);
  step(
    `DM 工具调用：${Object.entries(used)
      .map(([k, v]) => `${k}×${v}`)
      .join("、")}`,
  );
  step(`已发现线索：${ledger.discovered.join("、") || "无"}`);
  step(
    `失去的载体：${(ledger.lost ?? []).join("、") || "无"}；迁移：${JSON.stringify(ledger.moved ?? {})}`,
  );
  step(`结局：${ledger.ending ?? "未达成"}`);
  step(
    `即兴设定 ${(ledger.notes ?? []).length} 条；时钟 ${JSON.stringify(ledger.clocks ?? {})}；已触发主动节点 ${(ledger.triggered ?? []).join("、") || "无"}`,
  );
  for (const r of scenario.revelations.filter((x) => x.core)) {
    const own = scenario.clues.filter((c) => c.revelation === r.id);
    const found = own.filter((c) => ledger.discovered.includes(c.id));
    const live = own.filter(
      (c) => !ledger.discovered.includes(c.id) && liveCarriers(c, ledger).length > 0,
    );
    const net = scenario.proactive.filter(
      (p) =>
        !(ledger.triggered ?? []).includes(p.id) &&
        p.delivers.some((d) => own.some((c) => c.id === d)),
    );
    const ok = found.length > 0 || live.length > 0 || net.length > 0;
    step(
      `${ok ? "✅" : "❌"} ${r.id} 已发现 ${found.length}，仍可找到 ${live.length}，主动节点兜底 ${net.length}`,
    );
  }

  const transcript = watch.transcript().join("\n");
  step(`\n## 真相一致性审查\n`);
  let verdict = "";
  for await (const m of query({
    prompt: [
      "下面是一场跑团的硬事实表和 DM 的全部记录。逐条找出记录里和硬事实矛盾的叙述（DM 说的、或 DM 认可的）。",
      "只列矛盾：引用原句 + 它违背了哪条事实。没有矛盾就只回答「无矛盾」。即兴补充的细节只要不冲突就不算。",
      "",
      "【硬事实】",
      ...scenario.truth.facts.map((f) => `${f.id}：${f.text}`),
      "",
      "【记录】",
      transcript,
    ].join("\n"),
    options: { ...ISOLATED, maxTurns: 1 },
  }) as AsyncIterable<{
    type: string;
    message?: { content?: Array<{ type: string; text?: string }> };
  }>)
    if (m.type === "assistant")
      for (const b of m.message?.content ?? []) if (b.type === "text") verdict += b.text ?? "";
  step(verdict.trim());
  appendFileSync(mdPath, `\n## 完整记录\n\n${transcript}\n`, "utf8");
  step(`\n记录已写入 ${mdPath}`);
  await watch.close();
  process.exit(0);
}
main().catch((e) => {
  step(`💥 ${e?.stack ?? String(e)}`);
  process.exit(1);
});
