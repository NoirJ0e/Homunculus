import { describe, expect, test } from "vite-plus/test";
import { mustBeKey, npcTier, type Scenario } from "../src/domain/scenario.js";
import { checkScenario } from "../src/domain/scenario-check.js";
import { EMPTY_LEDGER, npcActorBrief } from "../src/domain/scenario-ledger.js";
import { buildNpcActorPrompt } from "../src/adapters/agent-sdk/full-prep-plan.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0018 — key characters are played by their own agent; minor ones the DM voices.

const withTier = (s: Scenario, id: string, tier: "key" | "minor"): Scenario => ({
  ...s,
  npcs: s.npcs.map((n) => (n.id === id ? { ...n, tier } : n)),
});
const npc = (s: Scenario, id: string) => s.npcs.find((n) => n.id === id)!;

describe("tier", () => {
  test("as written, or inferred: core clues or lies make a character key", () => {
    expect(mustBeKey(SCENARIO, npc(SCENARIO, "butler"))).toBe(true); // lies, carries c2
    expect(npcTier(SCENARIO, npc(SCENARIO, "butler"))).toBe("key");
    const bare = {
      ...SCENARIO,
      npcs: [
        ...SCENARIO.npcs,
        { ...npc(SCENARIO, "butler"), id: "vendor", name: "卖馄饨的", lies: [] },
      ],
    };
    expect(npcTier(bare, npc(bare, "vendor"))).toBe("minor");
    const keyed = withTier(bare, "vendor", "key");
    expect(npcTier(keyed, npc(keyed, "vendor"))).toBe("key");
  });

  test("the checker won't let a load-bearing character be minor", () => {
    const s = withTier(SCENARIO, "butler", "minor");
    expect(
      checkScenario(s)
        .map((v) => v.message)
        .join(),
    ).toContain("人物「butler」承载核心线索或在撒谎，却标成次要人物");
    expect(checkScenario(withTier(SCENARIO, "butler", "key"))).toEqual([]);
  });
});

describe("the actor's card", () => {
  test("who they are, what they know as text, how they lie, what the DM improvised", () => {
    const b = npcActorBrief(SCENARIO, "butler", {
      ...EMPTY_LEDGER,
      notes: [{ on: "butler", text: "左手少了一根小指" }],
    })!;
    expect(b).toContain("你是「沈管家」");
    expect(b).toContain("你的说法是：我在码头干了二十年");
    expect(b).toContain("之前已经定下的：左手少了一根小指");
    expect(b).not.toContain("f3"); // ids resolved to text
  });

  test("nobody plays the dead", () => {
    expect(
      npcActorBrief(SCENARIO, "butler", { ...EMPTY_LEDGER, lost: ["butler"] }),
    ).toBeUndefined();
    expect(npcActorBrief(SCENARIO, "nobody", EMPTY_LEDGER)).toBeUndefined();
  });

  test("the rehearsal plays the same card the table will", () => {
    expect(buildNpcActorPrompt(SCENARIO, "butler")).toContain(
      npcActorBrief(SCENARIO, "butler", EMPTY_LEDGER)!,
    );
  });
});
