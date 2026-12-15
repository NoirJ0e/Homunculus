import { describe, expect, test } from "vite-plus/test";
import { campaignId } from "../src/domain/ids.js";
import {
  EMPTY_LEDGER,
  noteFact,
  npcCard,
  placeCard,
  worldNotes,
} from "../src/domain/scenario-ledger.js";
import { scenarioTools, SCENARIO_TOOLS } from "../src/adapters/agent-sdk/scenario-mcp.js";
import { MemoryCampaignScenarioStore } from "../src/adapters/store/file-scenario-store.js";
import { buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #98 — what the DM makes up is written down and comes back.

describe("noteFact", () => {
  test("pinned to a person, a place or the world; comes back with that card", () => {
    const a = noteFact(
      SCENARIO,
      EMPTY_LEDGER,
      "butler",
      "左手少了一根小指，说是早年在码头被缆绳绞的。",
    );
    const b = a.ok
      ? noteFact(SCENARIO, a.ledger, "dock", "栈桥第三根桩子上刻着一个歪歪扭扭的「冤」字。")
      : a;
    const c = b.ok
      ? noteFact(SCENARIO, b.ledger, "world", "卖馄饨的老王，夜里总在码头口支摊。")
      : b;
    if (!c.ok) throw new Error(c.text);
    expect(npcCard(SCENARIO, "butler", c.ledger)).toContain("即兴设定：左手少了一根小指");
    expect(placeCard(SCENARIO, "dock", c.ledger)).toContain("即兴设定：栈桥第三根桩子上刻着");
    expect(npcCard(SCENARIO, "priest", c.ledger)).not.toContain("即兴设定");
    expect(worldNotes(c.ledger)).toContain("卖馄饨的老王");
    expect(worldNotes(EMPTY_LEDGER)).toBe("（还没有）");
  });

  test("hard facts and clues are the scenario's: can't be improvised over", () => {
    expect(noteFact(SCENARIO, EMPTY_LEDGER, "f2", "其实教团在码头献祭")).toMatchObject({
      ok: false,
    });
    expect(noteFact(SCENARIO, EMPTY_LEDGER, "c1", "工牌其实是假的")).toMatchObject({ ok: false });
    expect(noteFact(SCENARIO, EMPTY_LEDGER, "nobody", "x")).toMatchObject({ ok: false });
    expect(noteFact(SCENARIO, EMPTY_LEDGER, "dock", "  ")).toMatchObject({ ok: false });
  });

  test("after the ending, nothing new: the epilogue can't grow a new truth", () => {
    const ended = { ...EMPTY_LEDGER, ending: SCENARIO.endings[0]!.id };
    const r = noteFact(SCENARIO, ended, "world", "【后日谈真相】其实还有一个幕后黑手。");
    expect(r).toMatchObject({ ok: false });
    expect(r.text).toContain("已经达成");
  });
});

test("note_fact persists through the store and shows in the situation view", async () => {
  const camp = campaignId("c1");
  const store = new MemoryCampaignScenarioStore();
  store.setScenario(camp, SCENARIO);
  const tools = scenarioTools(store, camp);
  const call = (name: string, args: unknown = {}) =>
    tools.find((t) => t.name === name)!.handler(args as never, undefined);
  expect(SCENARIO_TOOLS).toContain("mcp__scenario__note_fact");
  await call("note_fact", { on: "world", text: "巡捕房新来的安南巡捕叫阿陆。" });
  expect(store.ledger(camp)?.notes).toEqual([
    { on: "world", text: "巡捕房新来的安南巡捕叫阿陆。" },
  ]);
  expect(JSON.stringify(await call("gap_view"))).toContain("阿陆");
});

test("the DM is told to write its improvisations down", () => {
  expect(buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [], scenario: true })).toContain(
    "note_fact(on, text)",
  );
});
