import { beforeEach, describe, expect, test } from "vite-plus/test";
import { MemoryHouseRuleStore, MemoryScenarioLibrary } from "../src/adapters/store/memory.js";
import { openDb, type Db } from "../src/adapters/store/sqlite/db.js";
import type { CampaignHouseRule } from "../src/domain/campaign.js";
import { actorId, campaignId, sceneId, type CampaignId } from "../src/domain/ids.js";
import { createSoul } from "../src/domain/soul.js";
import type { HouseRule } from "../src/ports/house-rule-store.js";
import { createHouseRules } from "../src/runtime/house-rules.js";
import { createCampaignInstances } from "../src/composition/campaign-instance.js";
import { assembleTable } from "../src/composition/table-assembly.js";
import { createOpenCampaignHandler } from "../src/runtime/commands/open-campaign-handler.js";
import {
  createSetHouseRulesHandler,
  RULES_LOCKED,
} from "../src/runtime/commands/set-house-rules-handler.js";
import { buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { buildNpcSystemPrompt } from "../src/adapters/agent-sdk/npc-prompt.js";
import { withHouseRules } from "../src/adapters/agent-sdk/house-rule-prompt.js";
import type { NpcRequest } from "../src/adapters/agent-sdk/npc-prompt.js";
import { ruleSystem } from "../src/rules/index.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0022 #147 — 村规 enabled per campaign: ticked at 开团, changeable until
// 开场, copied at the version enabled, and in the prompts.

const ruleOf = (id: string, over: Partial<HouseRule> = {}): HouseRule => ({
  id,
  label: `村规-${id}`,
  systems: ["coc7"],
  ownerId: "player",
  visibility: "private",
  createdAt: "2026-12-15T00:00:00.000Z",
  ...over,
});

/** Mine (CoC), someone else's public (CoC), someone else's private, a D&D one. */
function rulesSetup() {
  const store = new MemoryHouseRuleStore();
  store.add(ruleOf("mine", { label: "暂存的大成功" }), {
    text: { dm: "死胡同上的大成功先存起来。", npc: "队友也能攒。", chargen: "开卡时说明一句。" },
  });
  store.add(ruleOf("pub", { label: "理智失败描述幻觉", ownerId: "p2", visibility: "public" }), {
    text: { dm: "理智检定失败时描述幻觉。" },
  });
  store.add(ruleOf("hidden", { ownerId: "p2" }), { text: { dm: "别人的私人村规。" } });
  store.add(ruleOf("dnd", { label: "暴击最大化", systems: ["dnd5e"] }), {
    text: { dm: "暴击伤害骰取最大值。" },
  });
  let n = 0;
  const rules = createHouseRules({ store, newId: () => `hr${++n}`, now: () => new Date() });
  return { store, rules };
}

describe("enabling 村规", () => {
  test("copies each rule's current version: id, version, name and texts", () => {
    const { rules } = rulesSetup();
    expect(rules.enable("player", "coc7", ["mine", "pub"])).toEqual({
      ok: true,
      rules: [
        {
          id: "mine",
          version: 1,
          label: "暂存的大成功",
          text: {
            dm: "死胡同上的大成功先存起来。",
            npc: "队友也能攒。",
            chargen: "开卡时说明一句。",
          },
        },
        {
          id: "pub",
          version: 1,
          label: "理智失败描述幻觉",
          text: { dm: "理智检定失败时描述幻觉。" },
        },
      ],
    });
    expect(rules.enable("player", "coc7", [])).toEqual({ ok: true, rules: [] });
  });

  test("only rules the player can see and that apply to the system; the rest are refused, not dropped", () => {
    const { rules } = rulesSetup();
    expect(rules.enable("player", "coc7", ["mine", "hidden"])).toEqual({
      ok: false,
      reason: "没有这条村规：hidden。",
    });
    expect(rules.enable("player", "coc7", ["nope"])).toEqual({
      ok: false,
      reason: "没有这条村规：nope。",
    });
    expect(rules.enable("player", "coc7", ["dnd"])).toEqual({
      ok: false,
      reason: "「暴击最大化」不适用于CoC7的团。",
    });
    expect(rules.enable("player", "dnd5e", ["dnd"])).toMatchObject({ ok: true });
    // Someone else's private rule is its owner's to enable.
    expect(rules.enable("p2", "coc7", ["hidden"])).toMatchObject({ ok: true });
    expect(rules.enable("player", "coc7", Array(11).fill("mine"))).toEqual({
      ok: false,
      reason: "一团最多启用 10 条村规。",
    });
  });
});

let db: Db;
beforeEach(() => void (db = openDb(":memory:")));

function campaignSetup() {
  const library = new MemoryScenarioLibrary();
  library.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
  library.add(bookOf("d1", "龙穴", { system: "dnd5e" }), { scenario: SCENARIO });
  const started = new Set<string>();
  let n = 0;
  const campaigns = createCampaignInstances({
    db,
    library,
    copyBook: () => {},
    isStarted: (room) => started.has(room),
    isPaused: () => false,
    rooms: () => [],
    playerName: (p) => p,
    newId: () => `c${++n}`,
  });
  const { store, rules } = rulesSetup();
  const opened: CampaignId[] = [];
  const replies: string[] = [];
  const reply = async (t: string) => void replies.push(t);
  const open = createOpenCampaignHandler({
    library,
    open: (owner, book, houseRules) => campaigns.open(owner, book, houseRules).id,
    enableHouseRules: (p, s, ids) => rules.enable(p, s, ids),
    goto: (c) => void opened.push(c),
    reply,
  });
  const setRules = createSetHouseRulesHandler({
    resolveCampaign: (e) => campaignId(e.channelId.split("/")[0]!),
    systemOf: (c) => campaigns.get(c)?.setup()?.system,
    isLocked: (c) => campaigns.get(c)?.rulesLocked() ?? true,
    enableHouseRules: (p, s, ids) => rules.enable(p, s, ids),
    save: (c, r) => campaigns.get(c)?.setHouseRules(r),
    reply,
  });
  const runOpen = (options: Record<string, string>) =>
    open({ name: "open-campaign", options, invokerId: "player", channelId: "lobby/player" });
  const runSet = (c: CampaignId, houseRules: string) =>
    setRules({
      name: "set-house-rules",
      options: { houseRules },
      invokerId: "player",
      channelId: `${c}/main`,
    });
  return { campaigns, store, opened, replies, started, runOpen, runSet };
}

describe("a campaign's 村规", () => {
  test("ticked at 开团: the campaign keeps the version it enabled, whatever the rule becomes", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1", houseRules: "mine,pub" });
    const c = h.campaigns.get(h.opened[0]!)!;
    expect(c.setup()?.houseRules?.map((r) => [r.id, r.version])).toEqual([
      ["mine", 1],
      ["pub", 1],
    ]);
    h.store.revise("mine", { label: "暂存大成功", systems: ["coc7"], text: { dm: "改过了。" } });
    expect(c.setup()?.houseRules?.[0]).toMatchObject({
      version: 1,
      label: "暂存的大成功",
      text: { dm: "死胡同上的大成功先存起来。" },
    });
    // Everyone at the table sees them on the panel, by name and version.
    expect(c.state("player")?.houseRules).toEqual([
      { id: "mine", label: "暂存的大成功", version: 1 },
      { id: "pub", label: "理智失败描述幻觉", version: 1 },
    ]);
    expect(c.state("player")?.rulesLocked).toBe(false);
  });

  test("none ticked: an old-style setup (no key), and the panel lists none", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1" });
    const c = h.campaigns.get(h.opened[0]!)!;
    expect(c.setup()).not.toHaveProperty("houseRules");
    expect(c.state("player")?.houseRules).toEqual([]);
  });

  test("a rule that isn't the opener's to enable, or not for the book's system, opens nothing", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1", houseRules: "mine,hidden" });
    await h.runOpen({ book: "s1", houseRules: "dnd" });
    await h.runOpen({ book: "d1", houseRules: "mine" });
    expect(h.opened).toEqual([]);
    expect(h.replies).toEqual([
      "没开团：没有这条村规：hidden。",
      "没开团：「暴击最大化」不适用于CoC7的团。",
      "没开团：「暂存的大成功」不适用于D&D5e的团。",
    ]);
  });

  test("before 开场 the owner replaces them — fresh copies of the current versions", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1", houseRules: "mine" });
    const id = h.opened[0]!;
    h.store.revise("mine", { label: "暂存大成功", systems: ["coc7"], text: { dm: "第二版。" } });
    await h.runSet(id, "mine,pub");
    const c = h.campaigns.get(id)!;
    expect(c.setup()?.houseRules).toEqual([
      { id: "mine", version: 2, label: "暂存大成功", text: { dm: "第二版。" } },
      {
        id: "pub",
        version: 1,
        label: "理智失败描述幻觉",
        text: { dm: "理智检定失败时描述幻觉。" },
      },
    ]);
    expect(h.replies.at(-1)).toBe("本团村规：「暂存大成功」v2、「理智失败描述幻觉」v1。");
    // Refused ids change nothing.
    await h.runSet(id, "dnd");
    expect(h.replies.at(-1)).toBe("村规没改：「暴击最大化」不适用于CoC7的团。");
    expect(c.setup()?.houseRules).toHaveLength(2);
    // None: back to no key at all.
    await h.runSet(id, "");
    expect(c.setup()).not.toHaveProperty("houseRules");
    expect(h.replies.at(-1)).toBe("本团不启用村规。");
  });

  test("once the table has opened they are locked — while it runs and after a restart", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1", houseRules: "mine" });
    const id = h.opened[0]!;
    const c = h.campaigns.get(id)!;
    h.started.add(`${id}/main`);
    expect(c.rulesLocked()).toBe(true);
    await h.runSet(id, "pub");
    expect(h.replies.at(-1)).toBe(RULES_LOCKED);
    expect(c.setup()?.houseRules?.map((r) => r.id)).toEqual(["mine"]);
    // The first 开场 is kept: a restarted server (no live table) still locks.
    c.markStarted();
    h.started.clear();
    expect(c.rulesLocked()).toBe(true);
    expect(c.state("player")?.rulesLocked).toBe(true);
    await h.runSet(id, "");
    expect(h.replies.at(-1)).toBe(RULES_LOCKED);
    expect(c.setup()?.houseRules).toHaveLength(1);
  });

  test("#140 — a 机制村规 is ticked the same way; the panel shows what each seat holds; locked alike", async () => {
    const h = campaignSetup();
    await h.runOpen({ book: "s1", houseRules: "pub,stashed-critical" });
    const id = h.opened[0]!;
    const c = h.campaigns.get(id)!;
    expect(c.setup()?.houseRules?.map((r) => [r.id, r.version, r.mechanical])).toEqual([
      ["pub", 1, undefined],
      ["stashed-critical", 1, true],
    ]);
    expect(c.state("player")?.resources).toEqual([
      { actorId: "player", name: "player", items: [{ label: "暂存的大成功", count: 0, max: 1 }] },
    ]);
    h.campaigns.stores.resources.set(id, { player: { "stashed-critical": 1 } });
    expect(c.state("player")?.resources?.[0]?.items[0]?.count).toBe(1);
    c.markStarted();
    await h.runSet(id, "pub");
    expect(h.replies.at(-1)).toBe(RULES_LOCKED);
    // A table with only 文字村规 has nothing to hold: no resources on its panel.
    await h.runOpen({ book: "s1", houseRules: "pub" });
    expect(h.campaigns.get(h.opened[1]!)!.state("player")).not.toHaveProperty("resources");
  });
});

// ── the prompts ────────────────────────────────────────────────────────────

const RULES: readonly CampaignHouseRule[] = [
  {
    id: "mine",
    version: 1,
    label: "暂存的大成功",
    text: { dm: "死胡同上的大成功先存起来。", npc: "队友也能攒。", chargen: "开卡时说明一句。" },
  },
  { id: "pub", version: 2, label: "理智失败描述幻觉", text: { dm: "理智检定失败时描述幻觉。" } },
];

describe("enabled 村规 in the prompts", () => {
  test("the DM's: every rule's DM text, under one heading, last", () => {
    const base = { brief: "x", sceneId: "s", cast: [], system: "coc7" } as const;
    const plain = buildDmSystemPrompt(base);
    const ruled = buildDmSystemPrompt({ ...base, houseRules: RULES });
    expect(ruled.startsWith(plain)).toBe(true);
    const section = ruled.slice(plain.length);
    expect(section).toContain("## 本团村规");
    expect(section).toContain("以村规为准");
    expect(section).toContain("### 暂存的大成功\n死胡同上的大成功先存起来。");
    expect(section).toContain("### 理智失败描述幻觉\n理智检定失败时描述幻觉。");
    // None: byte for byte what it was.
    expect(buildDmSystemPrompt({ ...base, houseRules: [] })).toBe(plain);
    expect(plain).not.toContain("本团村规");
  });

  test("an agent-played character's: only rules with NPC text, before who they are", () => {
    const plain = buildNpcSystemPrompt("coc7", "character", "你是「沈管家」。");
    const ruled = buildNpcSystemPrompt("coc7", "character", "你是「沈管家」。", RULES);
    expect(ruled).toContain("## 本团村规");
    expect(ruled).toContain("### 暂存的大成功\n队友也能攒。");
    expect(ruled).not.toContain("理智失败描述幻觉");
    expect(ruled).not.toContain("死胡同上的大成功");
    expect(ruled.endsWith("## 这是你的角色身份\n你是「沈管家」。")).toBe(true);
    expect(buildNpcSystemPrompt("coc7", "character", "你是「沈管家」。", [])).toBe(plain);
    // No rule has NPC text: no section at all.
    expect(buildNpcSystemPrompt("coc7", "character", "你是「沈管家」。", RULES.slice(1))).toBe(
      plain,
    );
  });

  test("the card assistant's and the AI teammate's chargen: only rules with chargen text", () => {
    const coc7 = ruleSystem("coc7").chargen!;
    for (const mode of ["player", "agent"] as const) {
      const plain = coc7.prompt({ mode, vault: false, tone: "克系" });
      const ruled = withHouseRules(plain, RULES, "chargen");
      expect(ruled.startsWith(plain)).toBe(true);
      expect(ruled).toContain("## 本团村规");
      expect(ruled).toContain("### 暂存的大成功\n开卡时说明一句。");
      expect(ruled).not.toContain("理智失败描述幻觉");
      expect(withHouseRules(plain, undefined, "chargen")).toBe(plain);
      expect(withHouseRules(plain, RULES.slice(1), "chargen")).toBe(plain);
    }
  });

  test("an assembled table: the DM's prompt and each teammate's carry them", async () => {
    const zhou = actorId("npc-zhou");
    const seen: NpcRequest[] = [];
    const table = (houseRules?: readonly CampaignHouseRule[]) =>
      assembleTable({
        scene: sceneId("main"),
        campaign: campaignId("c1"),
        rosterStore: {
          get: () => [{ actorId: zhou, kind: "ai", approved: true }],
          set() {},
          markApproved() {},
        },
        soulStore: {
          load: (id) =>
            id === zhou ? createSoul(zhou, { name: "周慎", temperament: "谨慎" }) : undefined,
          save() {},
        },
        humanSeat: "none",
        makeSubstrate: () => ({ emit: async () => {} }),
        generate: async (req) => (seen.push(req), "嗯。"),
        system: "coc7",
        ...(houseRules && { houseRules }),
      });
    const ruled = table(RULES);
    expect(ruled.systemPrompt).toContain("### 理智失败描述幻觉\n理智检定失败时描述幻觉。");
    await ruled.npcFor(zhou)!.takeTurn({ sceneId: sceneId("main"), actorId: zhou, transcript: [] });
    expect(seen[0]!.system).toContain("### 暂存的大成功\n队友也能攒。");

    const plain = table();
    expect(plain.systemPrompt).not.toContain("本团村规");
    await plain.npcFor(zhou)!.takeTurn({ sceneId: sceneId("main"), actorId: zhou, transcript: [] });
    expect(seen[1]!.system).not.toContain("本团村规");
  });
});
