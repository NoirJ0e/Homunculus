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

describe("#125 the actor plays a person, not the KP's notes", () => {
  const butler = SCENARIO.npcs.find((n) => n.id === "butler")!;
  const s: Scenario = {
    ...SCENARIO,
    npcs: SCENARIO.npcs.map((n) =>
      n.id === "butler"
        ? {
            ...n,
            persona: "【补】五十来岁，说话慢，爱用「这个嘛」打头。",
            inMind: "我只知道那晚码头有灯，别的不清楚。",
            reactsTo: [
              ...butler.reactsTo,
              { trigger: "教团得知他泄密", action: "他被沉进黄浦江", dmOnly: true as const },
            ],
          }
        : n,
    ),
  };

  test("voice and his own view; never his fate, never the 【补】 marks", () => {
    const b = npcActorBrief(s, "butler", EMPTY_LEDGER)!;
    expect(b).toContain("你是这样的人：五十来岁，说话慢");
    expect(b).toContain("你知道、你以为的：我只知道那晚码头有灯");
    expect(b).not.toContain("沉进黄浦江");
    expect(b).not.toContain("【补】");
    expect(b).toContain("遇到「被问到账本」时，你会：去灯塔报信");
  });

  test("the DM sees it all, the world's consequences marked", async () => {
    const { npcCard } = await import("../src/domain/scenario-ledger.js");
    const c = npcCard(s, "butler", EMPTY_LEDGER)!;
    expect(c).toContain("为人：【补】五十来岁");
    expect(c).toContain("世界后果（演员不知道）：教团得知他泄密 → 他被沉进黄浦江");
  });

  test("without inMind, the actor falls back to the facts he knows, as text", () => {
    expect(npcActorBrief(SCENARIO, "butler", EMPTY_LEDGER)).toContain("你知道的事：");
  });
});

describe("#126 a character settled in play", () => {
  const s: Scenario = {
    ...SCENARIO,
    npcs: SCENARIO.npcs.map((n) =>
      n.id === "butler"
        ? {
            ...n,
            motive: "保住饭碗",
            variants: [
              { id: "loyal", when: "调查员的说服检定成功", motive: "护着老东家，也想帮调查员" },
              { id: "bought", when: "说服检定失败", secret: "又收了一笔封口费，打算反咬一口" },
            ],
          }
        : n,
    ),
  };

  test("unsettled: nobody plays them, and summoning says what to settle", async () => {
    const { unsummonable } = await import("../src/domain/scenario-ledger.js");
    expect(npcActorBrief(s, "butler", EMPTY_LEDGER)).toBeUndefined();
    const why = unsummonable(s, EMPTY_LEDGER, "butler")!;
    expect(why).toContain("loyal：调查员的说服检定成功");
    expect(why).toContain("settle_npc");
  });

  test("settled once: the actor gets that one way only", async () => {
    const { settleNpc, unsummonable } = await import("../src/domain/scenario-ledger.js");
    const r = settleNpc(s, EMPTY_LEDGER, "butler", "bought");
    if (!r.ok) throw new Error(r.text);
    const b = npcActorBrief(s, "butler", r.ledger)!;
    expect(b).toContain("又收了一笔封口费");
    expect(b).not.toContain("护着老东家");
    expect(b).toContain("你想要的：保住饭碗"); // the base, where the variant says nothing
    expect(unsummonable(s, r.ledger, "butler")).toBeUndefined();
    expect(settleNpc(s, r.ledger, "butler", "loyal")).toMatchObject({ ok: false });
    expect(settleNpc(s, EMPTY_LEDGER, "butler", "nope").text).toContain("可选：loyal");
    expect(settleNpc(s, EMPTY_LEDGER, "priest", "x").text).toContain("没有要定的分支");
  });

  test("the DM card lists the ways, then which one it was", async () => {
    const { npcCard, settleNpc } = await import("../src/domain/scenario-ledger.js");
    expect(npcCard(s, "butler", EMPTY_LEDGER)).toContain(
      "- bought：说服检定失败；秘密：又收了一笔封口费",
    );
    const r = settleNpc(s, EMPTY_LEDGER, "butler", "loyal");
    expect(r.ok && npcCard(s, "butler", r.ledger)).toContain("已定下：loyal");
  });

  test("a lie only one way of them tells goes with that way", async () => {
    const { settleNpc } = await import("../src/domain/scenario-ledger.js");
    const lying: Scenario = {
      ...s,
      npcs: s.npcs.map((n) =>
        n.id === "butler"
          ? {
              ...n,
              lies: [],
              variants: [
                { id: "loyal", when: "成功" },
                {
                  id: "bought",
                  when: "失败",
                  lies: [
                    { about: "f3", cover: "我不认识你们。", why: "收了钱", exposedBy: ["c7"] },
                  ],
                },
              ],
            }
          : n,
      ),
    };
    const as = (v: string) => {
      const r = settleNpc(lying, EMPTY_LEDGER, "butler", v);
      if (!r.ok) throw new Error(r.text);
      return npcActorBrief(lying, "butler", r.ledger)!;
    };
    expect(as("bought")).toContain("你的说法是：我不认识你们。");
    expect(as("loyal")).not.toContain("我不认识你们");
  });

  test("the rehearsal plays each way", () => {
    expect(buildNpcActorPrompt(s, "butler", "bought")).toContain("又收了一笔封口费");
    expect(buildNpcActorPrompt(s, "butler", "loyal")).toContain("护着老东家");
  });
});
