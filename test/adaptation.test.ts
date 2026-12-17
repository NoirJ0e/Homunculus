import { describe, expect, test } from "vite-plus/test";
import type { Scenario } from "../src/domain/scenario.js";
import { checkAdaptation, hookBounds, pickHooked } from "../src/domain/scenario-check.js";
import { scenarioBrief } from "../src/domain/scenario-ledger.js";
import { ScenarioPrep } from "../src/runtime/scenario-prep.js";
import { prepTools, prepToolNames } from "../src/adapters/agent-sdk/prep-mcp.js";
import { ruleSystem, scenarioTerms } from "../src/rules/index.js";
import { buildAdaptPrompt } from "../src/adapters/agent-sdk/adapt-prompt.js";
import { createPrepCoordinator, partyKey } from "../src/runtime/prep-coordinator.js";
import {
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
} from "../src/adapters/store/file-scenario-store.js";
import { campaignId } from "../src/domain/ids.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0017 / #95 — a 母本 tailored to this table's cards.

const COC = scenarioTerms("coc7");

const PARTY = [
  { actorId: "player", name: "林默" },
  { actorId: "ai-1", name: "周慎" },
];
const HOOKS = [
  {
    id: "k1",
    investigator: "player",
    name: "林默",
    text: "失踪的会计是林默的大学同窗。",
    ties: ["f1", "butler"],
  },
  {
    id: "k2",
    investigator: "ai-1",
    name: "周慎",
    text: "周慎的父亲死在旧灯塔。",
    ties: ["lighthouse"],
  },
];
const adapted: Scenario = { ...SCENARIO, hooks: HOOKS };

describe("checkAdaptation — what the table may and may not change", () => {
  test("hooks for everyone, nothing of the 母本's truth touched: passes", () => {
    expect(checkAdaptation(SCENARIO, adapted, PARTY, COC)).toEqual([]);
  });

  test("new facts, people and carriers are fine", () => {
    const more: Scenario = {
      ...adapted,
      truth: {
        ...adapted.truth,
        facts: [...adapted.truth.facts, { id: "f9", text: "会计和林默同窗四年" }],
      },
      clues: adapted.clues.map((c) =>
        c.id === "c3" ? { ...c, carriers: ["office", "priest"] } : c,
      ),
    };
    expect(checkAdaptation(SCENARIO, more, PARTY, COC)).toEqual([]);
  });

  test("a hook on a stranger; not everyone needs one", () => {
    const v = checkAdaptation(
      SCENARIO,
      { ...SCENARIO, hooks: [HOOKS[0]!, { ...HOOKS[1]!, investigator: "ghost" }] },
      PARTY,
      COC,
    );
    expect(v.map((x) => x.message).join()).toContain("挂在了不在这桌的「ghost」身上");
    expect(checkAdaptation(SCENARIO, { ...SCENARIO, hooks: [HOOKS[0]!] }, PARTY, COC)).toEqual([]);
  });

  test("#122 the 母本's conclusions, core clues, summary, endings and clocks stand", () => {
    const rewritten: Scenario = {
      ...adapted,
      truth: { ...adapted.truth, summary: "另一个真相" },
      revelations: adapted.revelations.map((r) => (r.core ? { ...r, text: "别的结论" } : r)),
      clues: adapted.clues.map((c) => (c.id === "c1" ? { ...c, text: "改过的线索" } : c)),
      endings: adapted.endings.filter((e) => e.id !== "e2"),
    };
    const v = checkAdaptation(SCENARIO, rewritten, PARTY, COC)
      .map((x) => x.message)
      .join();
    expect(v).toContain("真相摘要被改写了");
    expect(v).toContain("核心结论「r1」的内容被改写了");
    expect(v).toContain("核心线索「c1」的内容被改写了");
    expect(v).toContain("结局「e2」被删掉了");
    const noClock = { ...adapted, clocks: [] };
    expect(
      checkAdaptation(SCENARIO, noClock, PARTY, COC)
        .map((x) => x.message)
        .join(),
    ).toContain("时钟「ritual」被删掉了");
  });

  test("ADR-0018: at least one hooked investigator, at most ⌊n/2⌋+1", () => {
    const none = checkAdaptation(SCENARIO, { ...SCENARIO, hooks: [] }, PARTY, COC);
    expect(none.map((x) => x.message).join()).toContain("还没有任何调查员有钩子");
    const four = ["a", "b", "c", "d"].map((id) => ({ actorId: id, name: id }));
    const all = four.map((m, i) => ({ ...HOOKS[0]!, id: `k${i}`, investigator: m.actorId }));
    const v = checkAdaptation(SCENARIO, { ...SCENARIO, hooks: all }, four, COC);
    expect(v.map((x) => x.message).join()).toContain("最多 3 人有钩子");
    expect(checkAdaptation(SCENARIO, { ...SCENARIO, hooks: all.slice(0, 3) }, four, COC)).toEqual(
      [],
    );
  });

  test("who gets hooks is picked at random within the bounds", () => {
    expect(hookBounds(1)).toEqual({ min: 1, max: 1 });
    expect(hookBounds(4)).toEqual({ min: 1, max: 3 });
    expect(hookBounds(5)).toEqual({ min: 1, max: 3 });
    const party = ["a", "b", "c", "d", "e"];
    expect(pickHooked(party, () => 0)).toHaveLength(1);
    expect(pickHooked(party, () => 0.999)).toHaveLength(3);
    for (let i = 0; i < 50; i++) {
      const picked = pickHooked(party);
      expect(picked.length).toBeGreaterThanOrEqual(1);
      expect(picked.length).toBeLessThanOrEqual(3);
      expect(new Set(picked).size).toBe(picked.length);
    }
  });

  test("the truth stands; core conclusions and core clues stay", () => {
    const broken: Scenario = {
      ...adapted,
      truth: {
        ...adapted.truth,
        facts: adapted.truth.facts.map((f) =>
          f.id === "f2" ? { ...f, text: "教团在码头献祭" } : f,
        ),
      },
      revelations: adapted.revelations.map((r) => (r.id === "r2" ? { ...r, core: false } : r)),
      clues: adapted.clues.map((c) => (c.id === "c1" ? { ...c, revelation: "r3" } : c)),
    };
    const m = checkAdaptation(SCENARIO, broken, PARTY, COC)
      .map((x) => x.message)
      .join();
    expect(m).toContain("硬事实「f2」被删改");
    expect(m).toContain("核心结论「r2」被删掉或降成了非核心");
    expect(m).toContain("核心线索「c1」被删掉、降级或改指了别的结论");
  });

  test("the adapted copy must still pass the scenario checks — hook ties resolve", () => {
    const v = checkAdaptation(
      SCENARIO,
      { ...adapted, hooks: [{ ...HOOKS[0]!, ties: ["nowhere"] }, HOOKS[1]!] },
      PARTY,
      COC,
    );
    expect(v.some((x) => x.rule === "ref" && x.message.includes("钩子「k1」"))).toBe(true);
  });
});

describe("adapting through the prep tools", () => {
  test("starts from the 母本, hooks are writable only in an adaptation", async () => {
    let done: Scenario | undefined;
    const prep = new ScenarioPrep("coc7", {
      from: SCENARIO,
      check: (s) => checkAdaptation(SCENARIO, s, PARTY, COC),
    });
    expect(prep.missing()).toEqual([]);
    expect(prep.check().ok).toBe(false); // no hooks yet
    const tools = prepTools(prep, (s) => (done = s), { hooks: true });
    expect(prepToolNames("coc7", true)).toContain("mcp__prep__put_hooks");
    expect(prepToolNames("coc7")).not.toContain("mcp__prep__put_hooks");
    const call = (name: string, args: unknown) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined);
    await call("put_hooks", { items: HOOKS });
    await call("finish", {});
    expect(done?.hooks).toEqual(HOOKS);
    expect(done?.npcs).toEqual(SCENARIO.npcs);
  });
});

test("the DM's brief carries the table's ties", () => {
  const b = scenarioBrief(adapted, ruleSystem("coc7").vocabulary);
  expect(b).toContain("这桌调查员和故事的牵连");
  expect(b).toContain("- 林默：失踪的会计是林默的大学同窗。");
  expect(scenarioBrief(SCENARIO, ruleSystem("coc7").vocabulary)).not.toContain("牵连");
});

test("the adaptation prompt reads every card and states the limits", () => {
  const p = buildAdaptPrompt(
    "coc7",
    [
      {
        actorId: "player",
        name: "林默",
        human: true,
        background: "跑社会版",
        temperament: "沉默",
        goals: ["找到弟弟"],
        sheet: ["职业：记者", "技能：侦查 60"],
      },
      { actorId: "ai-1", name: "周慎", human: false, temperament: "多疑", goals: [], sheet: [] },
    ],
    ["player"],
  );
  expect(p).toContain("林默（actorId: player，真人玩家）");
  expect(p).toContain("周慎（actorId: ai-1，AI 队友）");
  // The card's sheet, as its system shows it (#131).
  expect(p).toContain("  职业：记者\n  技能：侦查 60");
  expect(p).toContain("这次只给这几位调查员各埋一个钩子（put_hooks）：林默。其他人不要钩子");
  expect(p).toContain("母本的硬事实一字不改");
  expect(p).toContain("这桌 2 个人");
  // A human player's open mysteries are tied in, never answered for them.
  expect(p).toContain("不要替他给出答案");
});

describe("coordinator — adapt the campaign's copy", () => {
  const camp = campaignId("c1");
  const members = PARTY.map((p) => ({
    ...p,
    human: p.actorId === "player",
    temperament: "x",
    goals: [],
    sheet: [],
  }));
  function setup(result: Scenario | undefined) {
    const library = new MemoryScenarioLibrary();
    const store = new MemoryCampaignScenarioStore();
    const told: string[] = [];
    library.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
    store.setScenario(camp, SCENARIO);
    store.setStatus(camp, { state: "ready", title: "雾港账本", from: "s1", version: 1 });
    const seen: unknown[] = [];
    const prep = createPrepCoordinator({
      library,
      store,
      adapt: async (master, party) => (seen.push([master.title, party.length]), result),
      announce: (_c, t) => void told.push(t),
    });
    return { store, told, prep, seen };
  }

  test("adapts from the library 母本 and records the table it was for", async () => {
    const h = setup(adapted);
    const run = h.prep.adapt(camp, members);
    expect(h.store.status(camp)).toMatchObject({ state: "adapting" });
    await run;
    expect(h.seen).toEqual([["雾港账本", 2]]);
    expect(h.store.scenario(camp)?.hooks).toEqual(HOOKS);
    expect(h.store.status(camp)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
      adaptedFor: partyKey(members),
    });
    expect(h.told.at(-1)).toBe("🪡 改编完成：林默、周慎 都和这个故事有了牵连。可以开场了。");
  });

  test("a failed adaptation keeps the 母本 and lets the table play", async () => {
    const h = setup(undefined);
    await h.prep.adapt(camp, members);
    expect(h.store.scenario(camp)).toEqual(SCENARIO);
    expect(h.store.status(camp)).toMatchObject({
      state: "ready",
      unadapted: true,
      adaptedFor: ["ai-1", "player"],
    });
    expect(h.told.at(-1)).toContain("改编没成");
  });
});
