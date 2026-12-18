import { describe, expect, test } from "vite-plus/test";
import { campaignId } from "../src/domain/ids.js";
import {
  advanceClock,
  clockView,
  discoverClue,
  EMPTY_LEDGER,
  noteBeat,
  proactiveView,
  STALL_BEATS,
  triggerProactive,
  type Ledger,
} from "../src/domain/scenario-ledger.js";
import {
  scenarioBeat,
  scenarioTools,
  SCENARIO_TOOLS,
} from "../src/adapters/agent-sdk/scenario-mcp.js";
import { MemoryCampaignScenarioStore } from "../src/adapters/store/memory.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #96 — the world moves: written clock consequences, proactive
// nodes, and the engine noticing a stuck table.

describe("clocks", () => {
  test("each step brings its written consequence and clues; the last brings the doom", () => {
    expect(clockView(SCENARIO, EMPTY_LEDGER)).toContain(
      "满月献祭(ritual)：已走 0/2 格；下一格「教团备齐祭品」→ 又一个渔夫失踪",
    );
    const one = advanceClock(SCENARIO, EMPTY_LEDGER, "ritual");
    expect(one.ok && one.text).toContain("后果（在叙事里让玩家感受到，不报刻度）：又一个渔夫失踪");
    expect(one.ok && one.text).toContain("放进了世界");
    expect(one.ok && one.text).toContain("c8");
    const two = one.ok ? advanceClock(SCENARIO, one.ledger, "ritual") : undefined;
    expect(two?.ok && two.text).toContain("时钟走满——坏结局：满月夜，雾港被大雾吞没");
    const three = two?.ok ? advanceClock(SCENARIO, two.ledger, "ritual") : undefined;
    expect(three).toMatchObject({ ok: false });
    expect(two?.ok && clockView(SCENARIO, two.ledger)).toContain("已走满");
    expect(advanceClock(SCENARIO, EMPTY_LEDGER, "nope")).toMatchObject({ ok: false });
  });
});

describe("proactive nodes", () => {
  test("each fires once, bringing its clues; the view shows what's left", () => {
    expect(proactiveView(SCENARIO, EMPTY_LEDGER)).toContain(
      "p1［stall］停滞 3 拍 → 老渔夫，带来 c8",
    );
    const t = triggerProactive(SCENARIO, EMPTY_LEDGER, "p2");
    expect(t.ok && t.text).toContain("- c9：警探带来会计的身份");
    expect(t.ok && proactiveView(SCENARIO, t.ledger)).not.toContain("p2");
    expect(t.ok && triggerProactive(SCENARIO, t.ledger, "p2")).toMatchObject({ ok: false });
  });
});

describe("the engine notices a stuck table", () => {
  test(`${STALL_BEATS} narrations without a clue → a nudge naming a proactive node and a clock`, () => {
    let l: Ledger = EMPTY_LEDGER;
    const hints: (string | undefined)[] = [];
    for (let i = 0; i < STALL_BEATS; i++) {
      const b = noteBeat(SCENARIO, l);
      l = b.ledger;
      hints.push(b.hint);
    }
    expect(hints.slice(0, -1)).toEqual([undefined, undefined]);
    expect(hints.at(-1)).toMatch(
      /已经 3 拍没有新线索了。可以触发主动节点 p1（停滞 3 拍 → 老渔夫）.*advance_clock/,
    );
  });

  test("a found clue resets the count", () => {
    const quiet: Ledger = { ...EMPTY_LEDGER, quietBeats: 5 };
    const found = discoverClue(SCENARIO, quiet, "c1");
    expect(found.ok && found.ledger.quietBeats).toBe(0);
    expect(found.ok && noteBeat(SCENARIO, found.ledger).hint).toBeUndefined();
  });
});

describe("wired into the DM's tools", () => {
  const camp = campaignId("c1");
  test("scenario tools record clocks and proactive nodes; narrate carries the nudge", async () => {
    const store = new MemoryCampaignScenarioStore();
    store.setScenario(camp, SCENARIO);
    const tools = scenarioTools(store, camp);
    expect(SCENARIO_TOOLS).toContain("mcp__scenario__advance_clock");
    const call = (name: string, args: unknown = {}) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined);
    await call("advance_clock", { id: "ritual" });
    await call("trigger_proactive", { id: "p1" });
    expect(store.ledger(camp)).toMatchObject({ clocks: { ritual: 1 }, triggered: ["p1"] });
    const view = JSON.stringify(await call("gap_view"));
    expect(view).toContain("【时钟】");
    expect(view).toContain("已走 1/2 格");

    const narrated: string[] = [];
    const narrate = dmTools(
      { narrate: async () => void narrated.push("x") } as never,
      undefined,
      scenarioBeat(store, camp),
    ).find((t) => t.name === "narrate")!;
    let last = "";
    for (let i = 0; i < STALL_BEATS; i++)
      last = JSON.stringify(
        await narrate.handler({ sceneId: "main", prose: "雾" } as never, undefined),
      );
    expect(last).toContain("【引擎提示】已经 3 拍没有新线索了");
  });

  test("the DM is told how the world moves", () => {
    const p = buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [] });
    expect(p).toContain("trigger_proactive");
    expect(p).toContain("不报刻度");
    expect(p).toContain("【引擎提示】");
  });
});

describe("endings — a win is a win (#101 bench finding)", () => {
  test("the view shows which endings are in reach; reaching one is recorded once", async () => {
    const { endingView, reachEnding } = await import("../src/domain/scenario-ledger.js");
    expect(endingView(SCENARIO, EMPTY_LEDGER)).toContain(
      "e1：救下会计，灯塔崩塌 ——还差结论 r1、r2",
    );
    const some: Ledger = { ...EMPTY_LEDGER, discovered: ["c1", "c5"] };
    expect(endingView(SCENARIO, some)).toContain("e1：救下会计，灯塔崩塌 ——条件已具备");
    expect(endingView(SCENARIO, some)).toContain("e2（坏结局，时钟 ritual 走满）");
    const done = reachEnding(SCENARIO, some, "e1");
    expect(done.ok && done.text).toContain("结局已定的事不再翻案");
    expect(done.ok && endingView(SCENARIO, done.ledger)).toBe("已达成结局 e1：救下会计，灯塔崩塌");
    expect(done.ok && reachEnding(SCENARIO, done.ledger, "e2")).toMatchObject({ ok: false });
  });

  test("the DM is told not to invent a rescue when the players win", () => {
    const p = buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [] });
    expect(p).toContain("玩家赢了就是赢了");
    expect(p).toContain("绝不为了让剧情继续而临时发明补救");
    expect(p).toContain("reach_ending(id)");
    expect(p).not.toContain("**不要主动收场**");
  });
});

test("the engine server has no bare spine tools to call by mistake (#101, ADR-0020)", () => {
  const names = dmTools({} as never).map((t) => t.name);
  expect(names).not.toContain("advance_clock");
  expect(names).not.toContain("discover_lead");
  expect(names).not.toContain("advance_milestone");
  expect(names).toContain("narrate");
});

describe("#122 an ending is checked, but a win off the written road still counts", () => {
  test("a good ending needs its conclusions — unless the DM says how the players got there", async () => {
    const { reachEnding } = await import("../src/domain/scenario-ledger.js");
    const early = reachEnding(SCENARIO, EMPTY_LEDGER, "e1");
    expect(early).toMatchObject({ ok: false });
    expect(early.text).toContain("结论 r1 还没有任何线索");
    const offroad = reachEnding(SCENARIO, EMPTY_LEDGER, "e1", "他们直接炸了灯塔");
    expect(offroad.ok && offroad.ledger).toMatchObject({
      ending: "e1",
      endingHow: "他们直接炸了灯塔",
    });
    const written = reachEnding(SCENARIO, { ...EMPTY_LEDGER, discovered: ["c1", "c5"] }, "e1");
    expect(written.ok && written.ledger.endingHow).toBeUndefined();
  });

  test("a doom needs its clock run out", async () => {
    const { reachEnding } = await import("../src/domain/scenario-ledger.js");
    expect(reachEnding(SCENARIO, EMPTY_LEDGER, "e2").text).toContain("时钟 ritual 还没走满");
    const full = SCENARIO.clocks.find((c) => c.id === "ritual")!.segments.length;
    expect(
      reachEnding(SCENARIO, { ...EMPTY_LEDGER, clocks: { ritual: full } }, "e2"),
    ).toMatchObject({ ok: true });
  });
});

describe("#154 结团 — reaching an ending tells the table", () => {
  test("reach_ending calls onEnding once the ending is on record; a refused one doesn't", async () => {
    const camp = campaignId("c-end");
    const store = new MemoryCampaignScenarioStore();
    store.setScenario(camp, SCENARIO);
    let ended = 0;
    const tools = scenarioTools(store, camp, undefined, { onEnding: () => void ended++ });
    const call = (name: string, args: unknown = {}) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined);

    await call("reach_ending", { id: "nope" });
    expect(ended).toBe(0);
    await call("reach_ending", { id: "e2" }); // clock not full: refused
    expect(ended).toBe(0);
    await call("reach_ending", { id: "e2", how: "他们自己烧了灯塔" });
    expect(ended).toBe(1);
  });
});
