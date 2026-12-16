import { describe, expect, test } from "vite-plus/test";
import { campaignId } from "../src/domain/ids.js";
import {
  discoverClue,
  EMPTY_LEDGER,
  gapView,
  npcCard,
  placeCard,
  scenarioBrief,
} from "../src/domain/scenario-ledger.js";
import { scenarioTools, SCENARIO_TOOLS } from "../src/adapters/agent-sdk/scenario-mcp.js";
import { MemoryCampaignScenarioStore } from "../src/adapters/store/file-scenario-store.js";
import { buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { createStartGameHandler } from "../src/runtime/commands/start-game-handler.js";
import { actorId } from "../src/domain/ids.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #94 — the DM runs the scenario: reads it through tools, records clues.

describe("what the DM reads", () => {
  test("the brief: public side, truth, hard facts, core conclusions, a node index — not the details", () => {
    const b = scenarioBrief(SCENARIO);
    expect(b).toContain("《雾港账本》");
    expect(b).toContain("港务局的会计失踪三天了。");
    expect(b).toContain("严禁对玩家泄露");
    expect(b).toContain("f2：教团在旧灯塔献祭");
    expect(b).toContain("r1：失踪者是走私船的会计");
    expect(b).not.toContain("r3"); // only core conclusions
    expect(b).toContain("沈管家(butler)");
    expect(b).toContain("【开场就能接触】码头(dock)、沈管家(butler)");
    expect(b).not.toContain("保住饭碗"); // an NPC's card is a tool call away
  });

  test("an NPC card: motive, secret, lies, reactions, what they carry", () => {
    const c = npcCard(SCENARIO, "butler", EMPTY_LEDGER)!;
    expect(c).toContain("秘密：收了教团的钱");
    // ADR-0018: he lies, so he is key — his cover story is his actor's line.
    expect(c).toContain("重要人物：由独立的 agent 扮演");
    expect(c).toContain("谎言：关于 f3——怕丢命（能拆穿：c7）");
    expect(c).not.toContain("我在码头干了二十年");
    const minor = {
      ...SCENARIO,
      npcs: SCENARIO.npcs.map((n) => (n.id === "butler" ? { ...n, tier: "minor" as const } : n)),
    };
    expect(npcCard(minor, "butler", EMPTY_LEDGER)).toContain(
      "谎言：关于 f3，对外说「我在码头干了二十年，教团的人我一个不认识，那天夜里我在家睡觉。」——怕丢命（能拆穿：c7）",
    );
    expect(c).toContain("反应：被问到账本 → 去灯塔报信");
    expect(c).toMatch(/- c2［social\/core］→ 结论 r1：管家说漏嘴提到账本（通向 账房\(office\)）/);
    expect(c).toContain("c7［social/bonus/需心理学］");
    expect(npcCard(SCENARIO, "nobody", EMPTY_LEDGER)).toBeUndefined();
  });

  test("a place card: description, horror, clues — found ones marked", () => {
    const c = placeCard(SCENARIO, "lighthouse", { discovered: ["c6"] })!;
    expect(c).toContain("恐怖时刻：灯塔里一排空着的铁笼");
    expect(c).toContain("c6（已发现）");
  });

  test("the gap view follows what was found", () => {
    expect(gapView(SCENARIO, EMPTY_LEDGER)).toContain("r1「失踪者是走私船的会计」：已发现 0/4");
    const g = gapView(SCENARIO, { discovered: ["c1", "c2"] });
    expect(g).toContain("已发现 2/4");
    expect(g).toContain("未发现 c3，在 账房(office)");
    expect(g).not.toContain("未发现 c1");
  });

  test("discovering a clue: progress and where it leads; twice is a no-op; unknown refused", () => {
    const d = discoverClue(SCENARIO, EMPTY_LEDGER, "c1");
    expect(d.ok && d.text).toBe(
      "已记下线索「c1」→ 结论 r1（已发现 1/4）。它把调查引向：账房(office)。",
    );
    const again = d.ok ? discoverClue(SCENARIO, d.ledger, "c1") : undefined;
    expect(again?.ok && again.ledger.discovered).toEqual(["c1"]);
    expect(discoverClue(SCENARIO, EMPTY_LEDGER, "zz")).toMatchObject({ ok: false });
  });
});

describe("the DM's scenario tools", () => {
  const camp = campaignId("c1");
  const call = (tools: ReturnType<typeof scenarioTools>, name: string, args: unknown = {}) =>
    tools.find((t) => t.name === name)!.handler(args as never, undefined);

  test("read fresh from the store; discover_clue persists to the ledger", async () => {
    const store = new MemoryCampaignScenarioStore();
    store.setScenario(camp, SCENARIO);
    const tools = scenarioTools(store, camp);
    const stage = {
      summon: () => ({ ok: true, text: "" }),
      dismiss: () => ({ ok: true, text: "" }),
      retire: () => {},
    };
    expect(scenarioTools(store, camp, stage).map((t) => `mcp__scenario__${t.name}`)).toEqual(
      SCENARIO_TOOLS,
    );
    expect(tools.map((t) => t.name)).not.toContain("summon_npc");
    expect(JSON.stringify(await call(tools, "npc_card", { id: "butler" }))).toContain("沈管家");
    expect(await call(tools, "place_card", { id: "nowhere" })).toMatchObject({ isError: true });
    await call(tools, "discover_clue", { id: "c3" });
    expect(store.ledger(camp)).toMatchObject({ discovered: ["c3"] });
    expect(JSON.stringify(await call(tools, "gap_view"))).toContain("已发现 1/4");
  });

  test("a campaign without a scenario says so", async () => {
    const tools = scenarioTools(new MemoryCampaignScenarioStore(), camp);
    expect(await call(tools, "gap_view")).toMatchObject({ isError: true });
  });
});

test("the DM prompt teaches the scenario tools — and no plot line — when there is one", () => {
  const withScenario = buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [], scenario: true });
  expect(withScenario).toContain("你主持的是一个局面，不是一条剧情线");
  expect(withScenario).toContain("npc_card");
  expect(withScenario).toContain("核心线索不拿骰子挡");
  expect(withScenario).not.toContain("advance_milestone");
  const legacy = buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [] });
  expect(legacy).toContain("advance_milestone");
  expect(legacy).not.toContain("npc_card");
});

test("the start gate waits for the scenario", async () => {
  const replies: string[] = [];
  const spawned: string[] = [];
  let note: string | undefined = "团本还在备";
  const start = createStartGameHandler({
    rosterStore: {
      get: () => [{ actorId: actorId("p"), kind: "human", approved: true }],
      set: () => {},
      markApproved: () => {},
    },
    resolveCampaign: () => campaignId("c1"),
    spawnAidm: (r) => void spawned.push(r),
    reply: async (t) => void replies.push(t),
    scenarioNotReady: () => note,
  });
  const ev = { name: "start-game", invokerId: "p", channelId: "c1/main", options: {} };
  await start(ev);
  expect(replies).toEqual(["团本还在备"]);
  expect(spawned).toEqual([]);
  note = undefined;
  await start(ev);
  expect(spawned).toEqual(["c1/main"]);
});
