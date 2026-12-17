import { describe, expect, test } from "vite-plus/test";
import { RULE_SYSTEMS, ruleSystem, steeringFor } from "../src/rules/index.js";
import { prepBlocksStart } from "../src/runtime/prep-coordinator.js";
import { genesisTools } from "../src/adapters/agent-sdk/genesis-mcp.js";

// ADR-0019 #130 — what a system can do is the system's to say; prep, steering,
// the vault, seating and staged chargen all ask it.

const seed = { premise: "钢琴师失踪", tone: "上海克系", desiredClimax: "废船召唤" };

describe("capabilities", () => {
  test("CoC7 preps, keeps a vault, seats vault cards, builds in stages; D&D5e none yet", () => {
    expect(RULE_SYSTEMS.map((r) => [r.id, r.capabilities])).toEqual([
      ["coc7", { prep: true, vault: true, seat: true, stagedChargen: true }],
      ["dnd5e", { prep: false, vault: false, seat: false, stagedChargen: false }],
    ]);
  });
});

describe("how the DM steers", () => {
  test("a prepared scenario if there is one; otherwise the template spine — never neither", () => {
    expect(steeringFor("coc7", true)).toBe("scenario");
    // CoC whose prep failed with nothing to retry (or a campaign from before prep).
    expect(steeringFor("coc7", false)).toBe("spine");
    expect(steeringFor("dnd5e", false)).toBe("spine");
    // A system without prep never steers by a scenario.
    expect(steeringFor("dnd5e", true)).toBe("spine");
  });
});

describe("the start gate after prep", () => {
  test("waiting is said; a retryable failure says how out; nothing to retry opens on the spine", () => {
    expect(prepBlocksStart(undefined)).toBeUndefined();
    expect(prepBlocksStart({ state: "prepping", mode: "quick", since: "t" })).toContain("还在备");
    expect(prepBlocksStart({ state: "adapting", title: "x", from: "y", version: 1 })).toContain(
      "改编",
    );
    expect(
      prepBlocksStart({
        state: "failed",
        reason: "没通过校验",
        retry: { seed, mode: "quick" },
      }),
    ).toBe("团本没备成（没通过校验），暂不能开场。点「重新备团」再试一次。");
    expect(prepBlocksStart({ state: "failed", reason: "母本库里没有「x」。" })).toBeUndefined();
    expect(prepBlocksStart({ state: "ready", title: "x", from: "y", version: 1 })).toBeUndefined();
  });
});

describe("the concierge offers scenarios only where the system has them", () => {
  const created: unknown[] = [];
  const asked: string[] = [];
  const tools = genesisTools(
    { get: () => undefined, set: () => {}, list: () => [] } as never,
    (_id, _s, choice) => void created.push(choice),
    (system) => (asked.push(system), [{ id: "old", title: "旧本", premise: "会计失踪" }]),
  );
  const call = (name: string, args: unknown) =>
    tools.find((t) => t.name === name)!.handler(args as never, undefined as never);

  test("the library is listed for the asked system; D&D is told it has none", async () => {
    expect(JSON.stringify(await call("list_scenarios", { system: "coc7" }))).toContain("旧本");
    const dnd = JSON.stringify(await call("list_scenarios", { system: "dnd5e" }));
    expect(dnd).not.toContain("旧本");
    expect(dnd).toContain("不用团本");
    expect(asked).toEqual(["coc7", "dnd5e"]);
  });

  test("a D&D campaign can't be created on a 母本", async () => {
    const r = (await call("genesis_campaign", {
      ...seed,
      system: "dnd5e",
      minLevel: 1,
      maxLevel: 3,
      scenarioId: "old",
    })) as { isError?: boolean };
    expect(r.isError).toBe(true);
    expect(created).toEqual([]);
    expect(ruleSystem("dnd5e").capabilities.prep).toBe(false);
  });
});
