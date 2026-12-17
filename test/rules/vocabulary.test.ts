import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildAdaptPrompt } from "../../src/adapters/agent-sdk/adapt-prompt.js";
import {
  buildConsistencyAuditPrompt,
  consistencyFixBrief,
} from "../../src/adapters/agent-sdk/consistency-audit.js";
import { buildDmSystemPrompt } from "../../src/adapters/agent-sdk/dm-prompt.js";
import {
  buildInterrogatorPrompt,
  buildNpcActorPrompt,
  buildRedTeamPrompt,
  buildRehearsalJudgePrompt,
  buildStagePrompt,
  buildTruthJudgePrompt,
  fullPrepStages,
  RED_TEAM_ROLES,
} from "../../src/adapters/agent-sdk/full-prep-plan.js";
import {
  buildFaithfulImportPrompt,
  buildImportFixPrompt,
  buildImportPrompt,
} from "../../src/adapters/agent-sdk/import-prompt.js";
import { buildNpcSystemPrompt } from "../../src/adapters/agent-sdk/npc-prompt.js";
import { prepTools } from "../../src/adapters/agent-sdk/prep-mcp.js";
import { buildPrepPrompt } from "../../src/adapters/agent-sdk/prep-prompt.js";
import { buildRefineNpcsPrompt } from "../../src/adapters/agent-sdk/refine-npcs-prompt.js";
import { scenarioTools } from "../../src/adapters/agent-sdk/scenario-mcp.js";
import { MemoryCampaignScenarioStore } from "../../src/adapters/store/file-scenario-store.js";
import { assembleTable } from "../../src/composition/table-assembly.js";
import type { RuleSystem } from "../../src/domain/campaign.js";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import type { Scenario } from "../../src/domain/scenario.js";
import { checkAdaptation, checkScenario } from "../../src/domain/scenario-check.js";
import { scenarioBrief } from "../../src/domain/scenario-ledger.js";
import { createSoul } from "../../src/domain/soul.js";
import { ruleSystem, scenarioTerms } from "../../src/rules/index.js";
import { ScenarioPrep } from "../../src/runtime/scenario-prep.js";
import { SCENARIO } from "../fixtures/scenario.js";

// ADR-0019 词汇与写本 (#134) — the prompts take their words and the book's own
// sections from the system: a D&D table hears no 调查员 / KP / 克苏鲁, and a
// CoC table hears what it always did.

const ADAPT_PARTY = [
  {
    actorId: "p",
    name: "林默",
    human: true,
    temperament: "沉默",
    goals: [],
    sheet: ["职业：记者"],
  },
];

/** Every prompt (and every prep tool's description) for a book / table of `system`. */
function everyPrompt(system: RuleSystem): Record<string, string> {
  const s: Scenario = { ...SCENARIO, system, hooks: [] };
  const seed = { system, premise: "P", tone: "T", desiredClimax: "C" };
  const stages = fullPrepStages(system);
  const tools = prepTools(new ScenarioPrep(system), () => {}, { hooks: true }).map(
    (t) =>
      `${t.name}：${t.description}\n${JSON.stringify(z.toJSONSchema(z.object(t.inputSchema as z.ZodRawShape)))}`,
  );
  const store = new MemoryCampaignScenarioStore();
  store.setScenario(campaignId("c"), s);
  const dmTools = scenarioTools(store, campaignId("c")).map((t) => t.description);
  const adapt = checkAdaptation(
    s,
    { ...s, hooks: [] },
    [{ actorId: "p", name: "林默" }],
    scenarioTerms(system),
  );
  return {
    dm: buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [], system }),
    npcTeammate: buildNpcSystemPrompt(system, "investigator", "I"),
    npcCharacter: buildNpcSystemPrompt(system, "character", "I"),
    prep: buildPrepPrompt(seed),
    ...Object.fromEntries(stages.map((st) => [`stage:${st.id}`, buildStagePrompt(seed, st)])),
    stageLabels: stages.map((st) => st.label).join(),
    redTeam: buildRedTeamPrompt(seed, RED_TEAM_ROLES[0]!),
    truthJudge: buildTruthJudgePrompt(seed, ["a"]),
    interrogator: buildInterrogatorPrompt(s, "butler"),
    rehearsalJudge: buildRehearsalJudgePrompt(s, "butler", "t"),
    actor: buildNpcActorPrompt(s, "butler"),
    importFaithful: buildFaithfulImportPrompt(system, "SRC"),
    importPatch: buildImportPrompt(system, "SRC", "BASE"),
    importSingle: buildImportPrompt(system, "SRC"),
    importFix: buildImportFixPrompt(system, "SRC", "AUD"),
    adapt: buildAdaptPrompt(system, ADAPT_PARTY, ["p"]),
    refine: buildRefineNpcsPrompt(system, ["butler"]),
    audit: buildConsistencyAuditPrompt(system, "D"),
    fixBrief: consistencyFixBrief(system, "A").join("\n"),
    prepTools: tools.join("\n"),
    dmTools: dmTools.join("\n"),
    brief: scenarioBrief(
      { ...s, hooks: [{ id: "h", investigator: "p", name: "林默", text: "t", ties: [] }] },
      ruleSystem(system).vocabulary,
    ),
    adaptCheck: adapt.map((v) => v.message).join("\n"),
  };
}

/** A table of AI characters only, and what its DM and its teammate are told. */
async function tablePrompts(system: RuleSystem) {
  const ZHOU = actorId("npc-zhou");
  const seen: string[] = [];
  const t = assembleTable({
    scene: sceneId("main"),
    campaign: campaignId("c"),
    system,
    humanSeat: "none",
    rosterStore: {
      get: () => [{ actorId: ZHOU, kind: "ai", approved: true }],
      set() {},
      markApproved() {},
    },
    soulStore: { load: () => createSoul(ZHOU, { name: "周慎", temperament: "谨慎" }), save() {} },
    makeSubstrate: () => ({ emit: async () => {} }),
    generate: async (req) => (seen.push(req.system), "……"),
  });
  await t.npcFor(ZHOU)!.takeTurn({ actorId: ZHOU, sceneId: sceneId("main"), transcript: [] });
  return { dm: t.systemPrompt, teammate: seen.join("\n") };
}

describe("a D&D table hears D&D words", () => {
  test("no prompt says 调查员 / KP / 克苏鲁, nor CoC's horror beats", async () => {
    const all = { ...everyPrompt("dnd5e"), ...(await tablePrompts("dnd5e")) };
    for (const [name, text] of Object.entries(all))
      for (const word of ["调查员", "KP", "克苏鲁", "恐怖时刻", "理智"])
        expect(text.includes(word), `${name} says ${word}`).toBe(false);
  });

  test("it says 冒险者 and DM instead, and a D&D book has no horror section", async () => {
    const p = everyPrompt("dnd5e");
    expect(p.npcTeammate).toContain("你是冒险者，和队友一起冒险。");
    expect(p.adapt).toContain("你是龙与地下城第 5 版（D&D5e）的 DM。");
    expect(p.prep).toContain("要写一本冒险模组的「母本」");
    expect(p.stageLabels).toContain("地点,线索设计");
    expect(p.prepTools).not.toContain("put_horror");
    expect((await tablePrompts("dnd5e")).dm).toContain("这桌全员为 AI 冒险者");
  });
});

describe("a CoC table hears what it always did", () => {
  test("the words come from CoC's vocabulary", async () => {
    const p = everyPrompt("coc7");
    expect(p.npcTeammate).toContain("你是调查员，和队友一起查案。");
    expect(p.npcCharacter).toContain("不是调查员的帮手");
    expect(p.dm).toContain("有没有预埋的恐怖时刻");
    expect(p.dm).toContain("和调查员自己的去向");
    expect(p.adapt).toContain(
      "你是克苏鲁的呼唤第 7 版（CoC7）的 KP。你手里有一本已经写好、通过了校验的调查模组（母本），现在要针对这一桌调查员改编它",
    );
    expect(p.prep).toContain(
      "你是克苏鲁的呼唤第 7 版（CoC7）的模组作者，要写一本调查模组的「母本」。",
    );
    expect(p.prep).toContain("不要写具体的调查员");
    expect(p.refine).toContain("你是克苏鲁的呼唤第 7 版（CoC7）的 KP。");
    expect(p.importFaithful).toContain("原文里的预设调查员不要写进母本");
    expect(p.audit).toContain("【KP注】");
    expect(p.fixBrief).toContain("在文字末尾加【KP注】");
    expect(p.interrogator).toContain("你是调查员，要从「沈管家」嘴里撬出东西");
    expect(p["stage:redteam"]).toContain("挑刺的老 KP");
    expect(p.prepTools).toContain("调查员的 actorId");
    expect(p.brief).toContain("【这桌调查员和故事的牵连");
    expect(p.adaptCheck).toContain("还没有任何调查员有钩子");
    expect((await tablePrompts("coc7")).dm).toContain("这桌全员为 AI 调查员（周慎）");
  });

  test("its books carry the horror section, everywhere a writer is told about sections", () => {
    const p = everyPrompt("coc7");
    expect(p.prep).toContain(
      "- 埋 3–4 个难忘的恐怖时刻，挂在具体的节点上。恐惧来自「明知危险也得去」，不靠突然惊吓。",
    );
    expect(p.prep).toContain(
      "结论、人物、地点、线索、时钟、主动节点、恐怖时刻、结局用 put_* 一次写 1–5 条",
    );
    expect(p["stage:places"]).toContain("你是专家组里的「地点与恐怖时刻」作者。");
    expect(p["stage:places"]).toContain("写清理智损失（如 0/1D3）");
    expect(p["stage:redteam"]).toContain("前后矛盾、恐怖时刻不吓人、人物没有让人记得住的地方");
    expect(p.importFaithful).toContain("原文没有的时钟、主动节点、恐怖时刻、结局就不写");
    expect(p.importPatch).toContain("时钟每格的后果、恐怖时刻的理智损失）");
    expect(p.audit).toContain("主动节点、恐怖时刻、结局、公开部分的文字");
    expect(p.prepTools).toContain("put_horror：加入或替换（同 id 则替换）1–5 条。恐怖时刻：");
    expect(p.dmTools).toContain("查一个地点：描述、恐怖时刻、这里能找到哪些线索。");
  });
});

describe("the checker asks the book's system (#134)", () => {
  const { horror: _h, ...noHorror } = SCENARIO;

  test("a CoC book must have its horror section; a D&D book needs none", () => {
    expect(checkScenario(SCENARIO, scenarioTerms("coc7").sections)).toEqual([]);
    expect(checkScenario(noHorror, scenarioTerms("coc7").sections)).toEqual([
      { rule: "system", message: "没有写「恐怖时刻」：这个规则系统的团本必须有。" },
    ]);
    expect(
      checkScenario({ ...noHorror, system: "dnd5e" }, scenarioTerms("dnd5e").sections),
    ).toEqual([]);
  });

  test("a draft is finished only with its system's sections", () => {
    const coc = new ScenarioPrep("coc7");
    const dnd = new ScenarioPrep("dnd5e");
    expect(coc.sections).toContain("horror");
    expect(dnd.sections).not.toContain("horror");
    for (const p of [coc, dnd])
      for (const k of p.sections) if (k !== "horror") p.write(k, SCENARIO[k] as never);
    expect(coc.missing()).toEqual(["horror"]);
    expect(coc.check().text).toBe("还没写：恐怖时刻。");
    const done = dnd.finish();
    expect(done.ok && done.scenario.system).toBe("dnd5e");
    expect(done.ok && "horror" in done.scenario).toBe(false);
  });
});
