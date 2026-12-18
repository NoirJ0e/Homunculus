import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import { ruleSystem } from "../../src/rules/index.js";
import type { CharacterSheet } from "../../src/ports/card-store.js";
import type { RuleSystem } from "../../src/domain/campaign.js";
import type { SoulStore } from "../../src/ports/soul-store.js";
import type { CardWriter } from "../../src/ports/card-writer.js";
import type { RosterStore } from "../../src/ports/roster-store.js";
import type { RosterEntry } from "../../src/domain/card-lifecycle.js";
import type { CampaignLegality, CardVerifierLlm } from "../../src/runtime/card-verifier.js";
import type { AiReviser } from "../../src/runtime/ai-seat.js";
import type { Soul } from "../../src/domain/soul.js";
import type { CommandEvent } from "../../src/runtime/commands/command-router.js";
import {
  createAddAiSeatHandler,
  type AddAiSeatDeps,
} from "../../src/runtime/commands/add-ai-seat-handler.js";
import { MemoryCardVault } from "../../src/adapters/store/memory.js";
import type { PastCampaign } from "../../src/domain/recollection.js";

/**
 * #37 — the owner-facing `/add-ai-seat` handler (owner-scoped, gated by #31's
 * router). It runs the SAME create→verify→bind path as a human seat via
 * `addAiSeat`: genesis draft → SAME verifier → capped auto-revise → on pass bind
 * (+ append an APPROVED "ai" roster entry) and reply; on cap-exhaustion reply the
 * owner-fallback notice and DON'T add an approved seat. Headless: verifier LLM
 * stub, reviser stub, store fakes, reply recorder.
 */

const camp = campaignId("camp-1");

const event = (over: Partial<CommandEvent> = {}): CommandEvent => ({
  name: "add-ai-seat",
  invokerId: "owner-1",
  channelId: "chan-x",
  options: { archetype: "战士" },
  ...over,
});

interface Harness {
  handler: ReturnType<typeof createAddAiSeatHandler>;
  roster: RosterEntry[];
  binds: {
    souls: string[];
    sheets: CharacterSheet[];
    approved: string[];
    lastSoul?: Soul;
  };
  replies: string[];
}

function makeHarness(
  verdicts: Array<{ passed: boolean; feedback: string }>,
  extra: Partial<AddAiSeatDeps> = {},
  system: RuleSystem = "coc7",
): Harness {
  const roster: RosterEntry[] = [];
  const binds: Harness["binds"] = { souls: [], sheets: [], approved: [] };
  const replies: string[] = [];

  let i = 0;
  const llm: CardVerifierLlm = {
    adjudicate: async () =>
      verdicts[Math.min(i++, verdicts.length - 1)] ?? { passed: false, feedback: "n/a" },
  };
  const reviser: AiReviser = async (card, feedback) => ({
    soul: createSoul(card.soul.id, { name: card.soul.personaCore.name, temperament: feedback }),
    sheet: card.sheet,
  });

  const soulStore: SoulStore = {
    load: () => undefined,
    save: (s) => {
      binds.souls.push(s.id);
      binds.lastSoul = s;
    },
  };
  const cardWriter: CardWriter = {
    write: (_c, _a, sheet) => {
      binds.sheets.push(sheet);
    },
  };
  const rosterStore: RosterStore = {
    get: () => roster,
    set: (_c, r) => {
      roster.length = 0;
      roster.push(...r);
    },
    markApproved: (_c, a) => {
      binds.approved.push(a);
    },
  };

  const handler = createAddAiSeatHandler({
    resolveCampaign: () => camp,
    resolveActor: (event) => actorId(`npc-${event.options["name"] ?? "teammate"}`),
    legality: (): CampaignLegality => ({ bespokeRules: {}, exceptions: [] }),
    // The campaign's system: its sheet module picks the archetype and the sheet (#131).
    systemFor: () => system,
    verifierLlm: () => llm,
    reviser,
    soulStoreFor: () => soulStore,
    cardWriter,
    rosterStore,
    reply: async (t) => {
      replies.push(t);
    },
    maxRevisions: 1,
    ...extra,
  });

  return { handler, roster, binds, replies };
}

describe("add-ai-seat handler", () => {
  test("verifier passes → seat bound + an APPROVED ai roster entry appended + reply", async () => {
    const h = makeHarness([{ passed: true, feedback: "通过" }]);

    await h.handler(event());

    expect(h.binds.souls).toEqual(["npc-teammate"]);
    expect(h.binds.sheets).toHaveLength(1);
    expect(h.binds.approved).toEqual(["npc-teammate"]);
    // The roster now carries the bound AI seat: kind "ai", approved.
    expect(h.roster).toHaveLength(1);
    expect(h.roster[0]).toMatchObject({ actorId: "npc-teammate", kind: "ai", approved: true });
    expect(h.replies.join("\n")).toMatch(/绑定|过审|已加入/);
  });

  test("no archetype option → the system's default archetype (not a hardcoded 战士)", async () => {
    const h = makeHarness([{ passed: true, feedback: "通过" }]);

    // No archetype in options → the CoC system's default archetype (调查员).
    await h.handler(event({ options: {} }));

    expect(h.binds.lastSoul).toBeDefined();
    // The bound persona is the CoC investigator, NOT the D&D fighter preset.
    expect(h.binds.lastSoul?.personaCore.name).toBe("周慎");
    // …and the SHEET is that same archetype's (#47 wiring).
    expect(h.binds.sheets).toEqual([ruleSystem("coc7").sheet.defaultSheet()]);
  });

  test("explicit archetype option drives the sheet choice", async () => {
    const h = makeHarness([{ passed: true, feedback: "通过" }], {}, "dnd5e");

    await h.handler(event({ options: { archetype: "游侠" } }));

    expect(h.binds.sheets).toEqual([ruleSystem("dnd5e").sheet.presets["游侠"]]);
  });

  test("#131 a D&D table asking for 「医生」 doesn't get CoC's doctor", async () => {
    const h = makeHarness([{ passed: true, feedback: "通过" }], {}, "dnd5e");

    await h.handler(event({ options: { request: "我想要个医生" } }));

    expect(h.binds.sheets).toEqual([ruleSystem("dnd5e").sheet.defaultSheet()]);
    expect(h.binds.lastSoul?.personaCore.name).not.toBe("沈愈");
  });

  test("verifier rejects past the cap → NOT bound, no approved seat, owner-fallback reply", async () => {
    const h = makeHarness([{ passed: false, feedback: "题材不符" }]);

    await h.handler(event());

    expect(h.binds).toEqual({ souls: [], sheets: [], approved: [] });
    expect(h.roster).toHaveLength(0);
    expect(h.replies.join("\n")).toContain("题材不符");
  });
});

describe("/add-ai-seat — the owner's free-text wish (#83)", () => {
  test("the chargen gets the wish whole; the preset path uses a preset name inside it", async () => {
    const wishes: (string | undefined)[] = [];
    const h = makeHarness([{ passed: true, feedback: "通过" }], {
      chargen: async (_e, _actor, request) => (wishes.push(request), undefined),
    });
    await h.handler(event({ options: { request: "我想要个多金的私家侦探" } }));
    await h.handler(event({ options: { request: "随便来一个" } }));
    await h.handler(event({ options: { archetype: "记者" } })); // the older option name
    await h.handler(event({ options: {} }));
    expect(wishes).toEqual(["我想要个多金的私家侦探", "随便来一个", "记者", undefined]);
    const presets = ruleSystem("coc7").sheet.presets;
    expect(h.binds.sheets).toEqual([
      presets["私家侦探"],
      presets["调查员"], // 「随便来一个」 names no preset: the standard card
      presets["记者"],
      presets["调查员"],
    ]);
  });
});

describe("#48 several AI teammates from one command", () => {
  /** Each seat its own actor; the seat 「npc-2」 never passes review. */
  function batch(rejects: readonly string[] = []) {
    let n = 0;
    const asked: (string | undefined)[] = [];
    const souls = new Map<string, Soul>();
    const h = makeHarness([{ passed: true, feedback: "通过" }], {
      resolveActor: () => actorId(`npc-${++n}`),
      verifierLlm: () => ({
        adjudicate: async (card) =>
          rejects.includes(card.soul.id)
            ? { passed: false, feedback: `${card.soul.id} 的属性超标` }
            : { passed: true, feedback: "通过" },
      }),
      chargen: (_e, actor, request) => {
        asked.push(request);
        return Promise.resolve({
          soul: createSoul(actor, { name: `队友${actor.slice(-1)}`, temperament: "稳" }),
          sheet: ruleSystem("coc7").sheet.defaultSheet(),
        });
      },
      soulStoreFor: () => ({ load: (id) => souls.get(id), save: (s) => void souls.set(s.id, s) }),
    });
    return { ...h, asked };
  }

  test("count 3 with one seat failing review: 2 bound, 1 reported, the roster grows by 2", async () => {
    const h = batch(["npc-2"]);
    await h.handler(event({ options: { count: "3" } }));
    expect(h.roster.map((e) => e.actorId).sort()).toEqual(["npc-1", "npc-3"]);
    expect(h.roster.every((e) => e.kind === "ai" && e.approved)).toBe(true);
    const summary = h.replies.at(-1)!;
    expect(summary).toContain("已加入 2/3 个 AI 队友：");
    expect(summary).toContain("1 个没过审");
    expect(summary).toContain("npc-2 的属性超标");
  });

  test("with no wish, each seat leans toward a different occupation", async () => {
    const h = batch();
    await h.handler(event({ options: { count: "3" } }));
    const leans = h.asked.map((r) => /职业倾向：(\S+?)（/.exec(r ?? "")?.[1]);
    expect(new Set(leans).size).toBe(3);
    expect(leans.every((l) => l && l in ruleSystem("coc7").sheet.presets)).toBe(true);
  });

  test("a wish is kept for every seat; one naming an occupation isn't spread", async () => {
    const free = batch();
    await free.handler(event({ options: { count: "2", request: "两个嘴硬的老江湖" } }));
    expect(free.asked.every((r) => r?.startsWith("两个嘴硬的老江湖；职业倾向："))).toBe(true);
    const named = batch();
    await named.handler(event({ options: { count: "2", request: "医生" } }));
    expect(named.asked).toEqual(["医生", "医生"]);
  });

  test("count is clamped to 1..5; omitted means one, as before", async () => {
    const many = batch();
    await many.handler(event({ options: { count: "50" } }));
    expect(many.roster).toHaveLength(5);
    const one = batch();
    await one.handler(event({ options: {} }));
    expect(one.roster).toHaveLength(1);
    expect(one.replies.at(-1)).toMatch(/AI 队友「队友1」已过审并绑定/);
  });
});

describe("#159 AI teammates keep a card of their own (hidden from the vault)", () => {
  const NOW = new Date("2026-12-18T10:00:00.000Z");
  const PAST: PastCampaign = {
    campaign: "c0",
    title: "雾港账本",
    endedAt: "2026-12-10T00:00:00.000Z",
    entries: [{ kind: "memory", text: "赵铁替我挡过一刀。" }],
  };
  function withVault(verdicts = [{ passed: true, feedback: "通过" }]) {
    const vault = new MemoryCardVault();
    const seeded: [string, string, readonly PastCampaign[]][] = [];
    const h = makeHarness(verdicts, {
      aiCards: {
        vaultFor: () => vault,
        now: () => NOW,
        seedPast: (c, a, past) => void seeded.push([c, a, past]),
      },
    });
    return { ...h, vault, seeded };
  }

  test("a new AI teammate gets a hidden AI card in the adder's vault, under its seat id", async () => {
    const h = withVault();
    await h.handler(event());
    expect(h.vault.list()).toEqual([]);
    expect(h.vault.listAi()).toMatchObject([
      {
        id: "npc-teammate",
        kind: "ai",
        system: "coc7",
        origin: camp,
        createdAt: NOW.toISOString(),
      },
    ]);
  });

  test("a card that doesn't pass review leaves no AI card", async () => {
    const h = withVault([{ passed: false, feedback: "不行" }]);
    await h.handler(event());
    expect(h.vault.listAi()).toEqual([]);
  });

  test("an existing AI card is brought to the table: same id, reviewed again, its past seeded", async () => {
    const h = withVault();
    const zhou = createSoul(actorId("ai-zhou"), { name: "周慎", temperament: "谨慎" });
    h.vault.save({
      id: "ai-zhou",
      kind: "ai",
      system: "coc7",
      createdAt: "2026-12-01T00:00:00.000Z",
      soul: zhou,
      sheet: { system: "coc7", skills: { 医学: 70 } },
      past: [PAST],
    });

    await h.handler(event({ options: { card: "ai-zhou" } }));

    expect(h.binds.souls).toEqual(["ai-zhou"]);
    expect(h.binds.lastSoul?.personaCore.name).toBe("周慎");
    expect(h.binds.sheets[0]).toMatchObject({ skills: { 医学: 70 } });
    expect(h.roster).toMatchObject([{ actorId: "ai-zhou", kind: "ai", approved: true }]);
    expect(h.seeded).toEqual([[camp, "ai-zhou", [PAST]]]);
    expect(h.vault.listAi()).toHaveLength(1);
  });

  test("not theirs, already seated, dead, or another system's: refused", async () => {
    const h = withVault();
    const card = (id: string, over = {}) => ({
      id,
      kind: "ai" as const,
      system: "coc7" as const,
      createdAt: "2026-12-01T00:00:00.000Z",
      soul: createSoul(actorId(id), { name: id, temperament: "x" }),
      sheet: { system: "coc7" as const, skills: {} },
      ...over,
    });
    h.vault.save(card("ai-dead", { sealed: { campaign: "c0", at: "2026-12-02T00:00:00.000Z" } }));
    h.vault.save(card("ai-dnd", { system: "dnd5e", sheet: { system: "dnd5e" } }));
    h.vault.save(card("ai-here"));
    h.roster.push({ actorId: actorId("ai-here"), kind: "ai", approved: true });

    for (const id of ["nope", "ai-dead", "ai-dnd", "ai-here"])
      await h.handler(event({ options: { card: id } }));

    expect(h.binds.souls).toEqual([]);
    expect(h.replies).toHaveLength(4);
  });
});
