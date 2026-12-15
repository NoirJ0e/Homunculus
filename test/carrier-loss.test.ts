import { describe, expect, test } from "vite-plus/test";
import type { Scenario } from "../src/domain/scenario.js";
import {
  EMPTY_LEDGER,
  gapView,
  liveCarriers,
  loseCarrier,
  npcCard,
  placeCard,
  type Ledger,
} from "../src/domain/scenario-ledger.js";
import { buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { SCENARIO_TOOLS } from "../src/adapters/agent-sdk/scenario-mcp.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #97 — 刁民耐受: kill the NPC, burn the place, the clues move on.

const lose = (l: Ledger, id: string, s: Scenario = SCENARIO) => {
  const r = loseCarrier(s, l, id);
  if (!r.ok) throw new Error(r.text);
  return r;
};

describe("losing a carrier", () => {
  test("killing the butler: what he leaves, where his clue goes, his card says so", () => {
    const r = lose(EMPTY_LEDGER, "butler");
    expect(r.text).toContain("已记下：沈管家死了。留下的：口袋里的便条");
    expect(r.text).toContain("- c2 转到 账房(office)");
    const c2 = SCENARIO.clues.find((c) => c.id === "c2")!;
    expect(liveCarriers(c2, r.ledger)).toEqual(["office"]);
    expect(npcCard(SCENARIO, "butler", r.ledger)).toContain("——已死亡。留下：口袋里的便条");
    expect(placeCard(SCENARIO, "office", r.ledger)).toContain("c2［social/core］");
  });

  test("burning a place after: a clue that would move to the dead has nowhere to go", () => {
    const first = lose(EMPTY_LEDGER, "butler");
    // The office's c3 was written to move to the butler — dead now.
    const second = lose(first.ledger, "office");
    expect(second.text).toContain("被毁了。留下的：烧剩的残页");
    expect(second.text).toContain("- c4 转到 林神父(priest)");
    expect(second.text).toMatch(/已经没有地方能找到了：.*c3/);
    expect(gapView(SCENARIO, second.ledger)).toContain("未发现 c3，已经没有活着的载体了");
    // c2 had moved into the office; the office is gone too.
    expect(gapView(SCENARIO, second.ledger)).toContain("未发现 c2，已经没有活着的载体了");
  });

  test("a found clue lost with its carrier is not reported as stranded", () => {
    const r = lose({ ...EMPTY_LEDGER, discovered: ["c3"] }, "office");
    expect(r.text).not.toContain("c3、");
    expect(r.text).not.toMatch(/没有地方能找到了：c3/);
  });

  test("the world answers a killing", () => {
    const s: Scenario = {
      ...SCENARIO,
      proactive: [
        ...SCENARIO.proactive,
        { id: "p3", trigger: "killed", when: "管家被杀", who: "陈警探带人上门", delivers: ["c9"] },
      ],
    };
    expect(lose(EMPTY_LEDGER, "butler", s).text).toContain(
      "世界会对此做出反应，可以触发：p3（管家被杀 → 陈警探带人上门）",
    );
  });

  test("unknown or already-lost ids are refused", () => {
    expect(loseCarrier(SCENARIO, EMPTY_LEDGER, "ghost")).toMatchObject({ ok: false });
    const once = lose(EMPTY_LEDGER, "dock");
    expect(loseCarrier(SCENARIO, once.ledger, "dock")).toMatchObject({ ok: false });
  });
});

test("the DM calls lose_carrier when someone dies or something burns", () => {
  expect(SCENARIO_TOOLS).toContain("mcp__scenario__lose_carrier");
  expect(buildDmSystemPrompt({ brief: "b", sceneId: "s", cast: [], scenario: true })).toContain(
    "lose_carrier(id)",
  );
});
