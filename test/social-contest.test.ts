/**
 * #145 — a social contest against a character is rated by the evidence the
 * table has found, not the DM's feel: all of it → no roll; some → hard; none
 * but indirect support → extreme; none at all → one critical per relevant
 * clue, in a row. CoC rolls those chains; the check card says what it needs.
 */
import { describe, expect, test } from "vite-plus/test";
import {
  EMPTY_LEDGER,
  socialContest,
  type ContestQuery,
  type Ledger,
} from "../src/domain/scenario-ledger.js";
import type { Scenario } from "../src/domain/scenario.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { scenarioContest } from "../src/adapters/agent-sdk/scenario-mcp.js";
import { ExactSkillResolver } from "../src/adapters/skills/skill-resolvers.js";
import { MemoryCampaignScenarioStore } from "../src/adapters/store/memory.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { Referee } from "../src/engine/referee.js";
import { actorId, campaignId } from "../src/domain/ids.js";
import { SCENARIO } from "./fixtures/scenario.js";

const found = (...ids: string[]): Ledger => ({ ...EMPTY_LEDGER, discovered: ids });
const rule = (q: ContestQuery, ledger: Ledger = EMPTY_LEDGER, s: Scenario = SCENARIO) =>
  socialContest(s, ledger, q);

describe("what pressing a character takes, from the ledger", () => {
  // r2 (教团在旧灯塔献祭) has four core clues: c4, c5, c6, c8.
  const r2 = { npc: "priest", against: "r2" };

  test("all the relevant clues found → no roll: they give way as their card says", () => {
    const r = rule(r2, found("c4", "c5", "c6", "c8"));
    expect(r.kind).toBe("gives-in");
    expect(r.text).toContain("不用掷");
    // A lie: what exposes it (沈管家 / f3 ← c7).
    expect(rule({ npc: "butler", against: "f3" }, found("c7")).kind).toBe("gives-in");
  });

  test("some found → hard, and the DM is told which are still missing", () => {
    const r = rule(r2, found("c1", "c4"));
    expect(r).toMatchObject({ kind: "roll", need: { level: "hard" } });
    expect(r.text).toContain("拿到了 c4");
    expect(r.text).toContain("还差 c5、c6、c8");
  });

  test("none, but indirect support → extreme", () => {
    expect(rule({ ...r2, basis: true }, found("c1"))).toMatchObject({
      kind: "roll",
      need: { level: "extreme" },
    });
  });

  test("none and no basis → N criticals in a row, N = the relevant clue count", () => {
    // A core conclusion: its core clues (r2: four; c7 is bonus and doesn't count toward r3).
    expect(rule(r2, found("c1", "c2", "c3"))).toMatchObject({
      kind: "roll",
      need: { level: "criticals", count: 4 },
    });
    // A lie: its exposedBy (f3 ← c7: one).
    expect(rule({ npc: "butler", against: "f3" })).toMatchObject({
      need: { level: "criticals", count: 1 },
    });
    // A lie two clues expose: two.
    const two: Scenario = {
      ...SCENARIO,
      npcs: SCENARIO.npcs.map((n) =>
        n.id === "butler" ? { ...n, lies: [{ ...n.lies[0]!, exposedBy: ["c7", "c2"] }] } : n,
      ),
    };
    expect(rule({ npc: "butler", against: "f3" }, EMPTY_LEDGER, two)).toMatchObject({
      need: { level: "criticals", count: 2 },
    });
    expect(rule({ npc: "butler", against: "f3" }, found("c2"), two)).toMatchObject({
      need: { level: "hard" },
    });
  });

  test("what can't be counted is refused, with what can", () => {
    expect(rule({ npc: "nobody", against: "r2" }).kind).toBe("refused");
    const notALie = rule({ npc: "butler", against: "keys" });
    expect(notALie.kind).toBe("refused");
    expect(notALie.text).toContain("f3（他的谎言）");
    expect(notALie.text).toContain("自己定难度");
    // A bonus conclusion has no core clues to count.
    expect(rule({ npc: "butler", against: "r3" }).kind).toBe("refused");
    expect(rule(r2, { ...EMPTY_LEDGER, lost: ["priest"] }).text).toContain("已经死了");
  });
});

describe("call_check with a contest's target", () => {
  const p = actorId("investigator");
  const campaign = campaignId("c");
  const table = (ledger: Ledger, system: "coc7" | "dnd5e" = "coc7") => {
    const store = new MemoryCampaignScenarioStore();
    store.setScenario(campaign, SCENARIO);
    store.setLedger(campaign, ledger);
    const referee = new Referee({ aidmId: actorId("aidm"), substrate: new FakeSubstrate() });
    const tool = dmTools(
      referee,
      { system, resolver: new ExactSkillResolver() },
      undefined,
      scenarioContest(store, campaign),
    ).find((t) => t.name === "call_check")!;
    const call = async (args: object) => {
      const out = (await tool.handler(args as never, undefined as never)) as {
        isError?: boolean;
        content: { text: string }[];
      };
      return { error: out.isError === true, text: out.content[0]!.text };
    };
    return { referee, tool, call };
  };

  test("the engine's difficulty is registered, and the DM is told it and why", async () => {
    const { referee, call } = table(found("c1", "c2", "c3"));
    const out = await call({
      actor: p,
      skill: "恐吓",
      difficulty: "hard",
      npc: "priest",
      against: "r2",
    });
    expect(out.error).toBe(false);
    expect(referee.pendingCheckFor(p)).toMatchObject({ skill: "恐吓", difficulty: "critical:4" });
    expect(out.text).toContain("需要连续 4 次大成功");
    expect(out.text).toContain("一条都没拿到");
    expect(out.text).toContain("「hard」不算数");
  });

  test("with all the evidence: no roll, nothing registered", async () => {
    const { referee, call } = table(found("c7"));
    const out = await call({ actor: p, skill: "说服", npc: "butler", against: "f3" });
    expect(out.error).toBe(false);
    expect(out.text).toContain("不用掷");
    expect(referee.pendingCheckFor(p)).toBeUndefined();
  });

  test("a half-named target, or one that can't be counted, is an error to correct", async () => {
    const { referee, call } = table(EMPTY_LEDGER);
    expect((await call({ actor: p, skill: "说服", npc: "butler" })).error).toBe(true);
    expect((await call({ actor: p, skill: "说服", npc: "butler", against: "keys" })).error).toBe(
      true,
    );
    expect(referee.pendingCheckFor(p)).toBeUndefined();
  });

  test("a CoC DM is told how to name a contest", () => {
    expect(table(EMPTY_LEDGER).tool.description).toContain("against");
  });

  test("D&D doesn't rate contests by evidence (deferred): the target is ignored, said so", async () => {
    const { referee, tool, call } = table(EMPTY_LEDGER, "dnd5e");
    expect(tool.description).not.toContain("against");
    const out = await call({
      actor: p,
      skill: "说服",
      difficulty: "15",
      npc: "priest",
      against: "r2",
    });
    expect(out.error).toBe(false);
    expect(out.text).toContain("已忽略");
    expect(referee.pendingCheckFor(p)).toMatchObject({ difficulty: "15" });
  });
});
