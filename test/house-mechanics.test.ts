import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryHouseRuleStore, MemoryResourceStore } from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteResourceStore } from "../src/adapters/store/sqlite/campaign-stores.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeDice } from "../src/adapters/memory/fake-dice.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { withHouseRules } from "../src/adapters/agent-sdk/house-rule-prompt.js";
import type { CampaignHouseRule } from "../src/domain/campaign.js";
import { actorId, campaignId, sceneId } from "../src/domain/ids.js";
import type { Coc7Sheet } from "../src/domain/sheet.js";
import { Referee } from "../src/engine/referee.js";
import { mapRoster } from "../src/engine/roster.js";
import type { RollResult } from "../src/ports/dice.js";
import type { NpcPort } from "../src/ports/npc.js";
import type { ResourceStore } from "../src/ports/resource-store.js";
import { MECHANICAL_HOUSE_RULES, mechanicalRulesOf } from "../src/rules/house/index.js";
import { stashedCritical } from "../src/rules/house/stashed-critical.js";
import { ruleSystem } from "../src/rules/index.js";
import type { CheckOutcome, CheckSpec } from "../src/rules/index.js";
import { createHouseMechanics, resourcesView } from "../src/runtime/house-mechanics.js";
import { createHouseRules } from "../src/runtime/house-rules.js";
import { PushInbox } from "../src/runtime/push-inbox.js";
import { createCheckHandler } from "../src/runtime/commands/check-handler.js";
import type { HumanTurn } from "../src/ports/human-inbox.js";

// ADR-0022 #140 — 机制村规: the extension points, and 「暂存的大成功」 on them.

const STASH = "stashed-critical";
const camp = campaignId("c1");
const main = sceneId("main");
const aidm = actorId("aidm");
const me = actorId("player");
const zhao = actorId("ai:老赵");
const coc = ruleSystem("coc7").checks;
const ladder = coc.ladder!;
const sheet: Coc7Sheet = { system: "coc7", skills: { 侦查: 60 } };

/** A roll of `total` at 侦查 60 against `difficulty`, as BCDice + the module read it. */
function rolled(total: number, difficulty?: string, tier?: string): CheckOutcome {
  const band = difficulty === "hard" ? 30 : difficulty === "extreme" ? 12 : 60;
  const t =
    tier ?? (total > band ? "fail" : total <= 12 ? "extreme" : total <= 30 ? "hard" : "regular");
  return { total, success: t !== "fail" && t !== "fumble", tier: t, detail: `CC<=60 → ${total}` };
}
const spec = (difficulty?: string): CheckSpec => ({
  skill: "侦查",
  ...(difficulty !== undefined && { difficulty }),
});
const offerOn = (o: CheckOutcome, difficulty?: string, held = 1) =>
  stashedCritical.afterRoll!({
    outcome: o,
    check: spec(difficulty),
    checks: coc,
    sheet,
    held: { [STASH]: held },
  });

const enabledStash: CampaignHouseRule[] = [
  {
    id: STASH,
    version: 1,
    label: "暂存的大成功",
    text: stashedCritical.text,
    mechanical: true,
  },
];

describe("the registry, enabled like a 文字村规", () => {
  const rules = createHouseRules({
    store: new MemoryHouseRuleStore(),
    newId: () => "hr-1",
    now: () => new Date(),
  });

  test("listed for everyone beside the written ones, for CoC only", () => {
    const listed = rules.list("anyone").filter((r) => r.mechanical);
    expect(listed.map((r) => [r.id, r.systems, r.visibility])).toEqual([
      [STASH, ["coc7"], "public"],
    ]);
    expect(MECHANICAL_HOUSE_RULES.map((r) => r.id)).toEqual([STASH]);
  });

  test("enabled as a snapshot (id + version + text), marked mechanical; refused for D&D", () => {
    expect(rules.enable("player", "coc7", [STASH])).toEqual({ ok: true, rules: enabledStash });
    expect(rules.enable("player", "dnd5e", [STASH])).toEqual({
      ok: false,
      reason: "「暂存的大成功」不适用于D&D5e的团。",
    });
    // A written rule of the same name is no 机制村规: no hooks come with it.
    expect(mechanicalRulesOf([{ ...enabledStash[0]!, mechanical: undefined as never }])).toEqual(
      [],
    );
    expect(mechanicalRulesOf(enabledStash)).toEqual([stashedCritical]);
  });

  test("its DM text goes into the DM's prompt like a 文字村规's", () => {
    const prompt = withHouseRules("DM", enabledStash, "dm");
    expect(prompt).toContain("### 暂存的大成功");
    expect(prompt).toContain("grant_stashed_critical");
    expect(prompt).toContain("指向一条真实线索的方向");
    expect(withHouseRules("NPC", enabledStash, "npc")).toContain("值得的时候再用");
  });
});

describe("the CoC7 ladder (the system's checks)", () => {
  test("tiers worst to best", () => {
    expect(ladder.tiers.map((t) => t.label)).toEqual([
      "大失败",
      "失败",
      "成功",
      "困难成功",
      "极难成功",
      "大成功",
    ]);
  });

  test("each step up, success judged again on the new level", () => {
    const up = (o: CheckOutcome, d?: string) => {
      const r = ladder.raise(o, spec(d), sheet);
      return r && [r.tier, r.success];
    };
    expect(up(rolled(99, undefined, "fumble"))).toEqual(["fail", false]);
    expect(up(rolled(70))).toEqual(["regular", true]);
    expect(up(rolled(45))).toEqual(["hard", true]);
    expect(up(rolled(25))).toEqual(["extreme", true]);
    expect(up(rolled(10))).toEqual(["critical", true]);
    expect(up(rolled(1, undefined, "critical"))).toBeUndefined();
    // A hard check: a 40 missed the band but came to a regular success — one
    // step makes it hard; a 70 only reaches regular, still a miss.
    expect(up(rolled(40, "hard"), "hard")).toEqual(["hard", true]);
    expect(up(rolled(70, "hard"), "hard")).toEqual(["fail", false]);
    // A chain of criticals is never completed by one step.
    expect(up(rolled(10, "critical:3", "fail"), "critical:3")).toEqual(["fail", false]);
  });
});

describe("「暂存的大成功」 after a roll", () => {
  test("offers one step up, never to 大成功; nothing to offer without one", () => {
    expect(offerOn(rolled(99, undefined, "fumble"))?.take).toBe("用掉它：大失败 → 失败");
    expect(offerOn(rolled(70))?.take).toBe("用掉它：失败 → 成功");
    expect(offerOn(rolled(45))?.take).toBe("用掉它：成功 → 困难成功");
    expect(offerOn(rolled(25))?.take).toBe("用掉它：困难成功 → 极难成功");
    expect(offerOn(rolled(10))).toBeUndefined(); // 极难成功 can't use it
    expect(offerOn(rolled(1, undefined, "critical"))).toBeUndefined();
    expect(offerOn(rolled(70), undefined, 0)).toBeUndefined();
    // A step that changes nothing (a hard check's 70 → still a miss) isn't offered.
    expect(offerOn(rolled(70, "hard"), "hard")).toBeUndefined();
    expect(offerOn(rolled(40, "hard"), "hard")?.take).toBe("用掉它：失败 → 困难成功");
  });

  test("the offer: the new outcome, its line, its cost", () => {
    const offer = offerOn(rolled(70))!;
    expect(offer).toMatchObject({
      decline: "不用",
      outcome: {
        total: 70,
        success: true,
        tier: "regular",
        detail: "CC<=60 → 70；用掉暂存的大成功：失败 → 成功",
      },
      note: "用掉暂存的大成功：失败 → 成功",
      spend: { [STASH]: 1 },
    });
    expect(offer.question).toContain("（检定通过）");
  });
});

function mechanicsOn(resources: ResourceStore) {
  return createHouseMechanics({
    campaign: camp,
    system: "coc7",
    houseRules: enabledStash,
    resources,
    sheetOf: () => sheet,
    nameOf: (a) => ({ player: "玩家", "ai:老赵": "老赵" })[a],
  })!;
}
const grant = (m: ReturnType<typeof mechanicsOn>, actor: string) =>
  m.tools.find((t) => t.name === "grant_stashed_critical")!.run({ actor });

describe("the DM's grant tool", () => {
  test("one per character: granted, then refused while held; only someone at the table", () => {
    const m = mechanicsOn(new MemoryResourceStore());
    expect(grant(m, "player")).toMatchObject({ ok: true, text: expect.stringContaining("玩家") });
    expect(m.held("player")).toEqual({ [STASH]: 1 });
    const again = grant(m, "player");
    expect(again.ok).toBe(false);
    expect(again.text).toContain("已经存着一个暂存的大成功了（每人最多 1 个）");
    expect(m.held("player")).toEqual({ [STASH]: 1 });
    expect(grant(m, "ai:老赵").ok).toBe(true);
    expect(grant(m, "nobody")).toMatchObject({ ok: false });
  });

  test("on the DM's tool server: a refusal is an error result", async () => {
    const m = mechanicsOn(new MemoryResourceStore());
    const referee = new Referee({ aidmId: aidm, substrate: new FakeSubstrate() });
    const tool = dmTools(referee, undefined, undefined, undefined, m.tools).find(
      (t) => t.name === "grant_stashed_critical",
    )!;
    expect((await tool.handler({ actor: "player" }, {})).isError).toBeUndefined();
    expect((await tool.handler({ actor: "player" }, {})).isError).toBe(true);
    // No 机制村规 enabled: no such tool.
    expect(dmTools(referee).some((t) => t.name === "grant_stashed_critical")).toBe(false);
    expect(
      createHouseMechanics({
        campaign: camp,
        system: "coc7",
        houseRules: [],
        resources: new MemoryResourceStore(),
        sheetOf: () => sheet,
        nameOf: () => undefined,
      }),
    ).toBeUndefined();
  });
});

/** A table: the player (human) and 老赵 (AI); the DM called 侦查 on `who`. */
async function table(opts: {
  roll: RollResult;
  who: typeof me;
  resources: ResourceStore;
  npc?: NpcPort;
}) {
  const substrate = new FakeSubstrate();
  const inbox = new PushInbox();
  const m = mechanicsOn(opts.resources);
  const referee = new Referee({
    aidmId: aidm,
    substrate,
    humanInbox: inbox,
    roster: mapRoster({ player: "human", "ai:老赵": "ai" }),
    npcFor: () => opts.npc,
    presentActors: [me, zhao],
    dice: new FakeDice([opts.roll]),
    afterRoll: (a, c, r) => m.afterRoll(a, c, r),
  });
  await referee.callCheck(opts.who, "侦查");
  return { referee, inbox, substrate, m };
}
const miss: RollResult = {
  actorId: me,
  skill: "侦查",
  total: 70,
  success: false,
  tier: "fail",
  detail: "CC<=60 → 70 → 失败（侦查）",
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the result waits at the roller", () => {
  test("human: not delivered to the DM until chosen; using it upgrades and spends", async () => {
    const resources = new MemoryResourceStore();
    resources.set(camp, { player: { [STASH]: 1 } });
    const { referee, inbox, substrate, m } = await table({ roll: miss, who: me, resources });
    const beat = referee.nominate(main, me);
    let settled = false;
    void beat.then(() => (settled = true));
    await tick();
    inbox.deliverTurn({ kind: "roll" }, me);
    await tick();
    // Rolled and shown, but the DM's nominate hasn't returned: it waits on the choice.
    expect(substrate.transcript.map((p) => p.prose)).toEqual(["CC<=60 → 70 → 失败（侦查）"]);
    expect(referee.pendingChoiceFor(me)).toEqual({
      rule: "暂存的大成功",
      take: "用掉它：失败 → 成功",
      decline: "不用",
    });
    expect(settled).toBe(false);
    inbox.deliverTurn({ kind: "choose", take: true }, me);
    const r = await beat;
    expect(r).toMatchObject({ kind: "checked", success: true, total: 70 });
    expect(r.dmText).toContain("用掉暂存的大成功：失败 → 成功（成功");
    expect(substrate.transcript.map((p) => p.prose)).toEqual([
      "CC<=60 → 70 → 失败（侦查）",
      "用掉暂存的大成功：失败 → 成功",
    ]);
    expect(m.held("player")).toEqual({ [STASH]: 0 });
    expect(referee.pendingChoiceFor(me)).toBeUndefined();
  });

  test("human: 「不用」 — the roll goes on as rolled, the stash kept", async () => {
    const resources = new MemoryResourceStore();
    resources.set(camp, { player: { [STASH]: 1 } });
    const { referee, inbox, m } = await table({ roll: miss, who: me, resources });
    const beat = referee.nominate(main, me);
    await tick();
    inbox.deliverTurn({ kind: "roll" }, me);
    await tick();
    inbox.deliverTurn({ kind: "choose", take: false }, me);
    const r = await beat;
    expect(r).toMatchObject({ kind: "checked", success: false });
    expect(r.dmText).not.toContain("用掉");
    expect(m.held("player")).toEqual({ [STASH]: 1 });
  });

  test("nothing held, or no 机制村规: no pause at all", async () => {
    const { referee, inbox } = await table({
      roll: miss,
      who: me,
      resources: new MemoryResourceStore(),
    });
    const beat = referee.nominate(main, me);
    await tick();
    inbox.deliverTurn({ kind: "roll" }, me);
    expect(await beat).toMatchObject({ kind: "checked", success: false });
  });

  test("AI teammate: its agent decides through its port", async () => {
    const resources = new MemoryResourceStore();
    resources.set(camp, { "ai:老赵": { [STASH]: 1 } });
    const asked: string[] = [];
    const npc: NpcPort = {
      takeTurn: async () => ({ kind: "roll" }),
      choose: async (_ctx, q) => (asked.push(q), true),
    };
    const { referee, m } = await table({
      roll: { ...miss, actorId: zhao },
      who: zhao,
      resources,
      npc,
    });
    const r = await referee.nominate(main, zhao);
    expect(asked[0]).toContain("你存着一个暂存的大成功");
    expect(r).toMatchObject({ kind: "checked", success: true });
    expect(m.held("ai:老赵")).toEqual({ [STASH]: 0 });
  });

  test("AI teammate whose port can't be asked: used only when it turns a miss into a pass", async () => {
    const resources = new MemoryResourceStore();
    resources.set(camp, { "ai:老赵": { [STASH]: 1 } });
    const npc: NpcPort = { takeTurn: async () => ({ kind: "roll" }) };
    const pass: RollResult = { ...miss, actorId: zhao, total: 45, success: true, tier: "regular" };
    const first = await table({ roll: pass, who: zhao, resources, npc });
    // 成功 → 困难成功 isn't worth it: kept.
    expect(await first.referee.nominate(main, zhao)).toMatchObject({ success: true });
    expect(first.m.held("ai:老赵")).toEqual({ [STASH]: 1 });
    const second = await table({ roll: { ...miss, actorId: zhao }, who: zhao, resources, npc });
    expect(await second.referee.nominate(main, zhao)).toMatchObject({ success: true });
    expect(second.m.held("ai:老赵")).toEqual({ [STASH]: 0 });
  });
});

describe("the page's 「用掉它」 / 「不用」 go through /check", () => {
  test("with a choice waiting, `use` answers it; without, it asks", async () => {
    const turns: HumanTurn[] = [];
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => ({
        hasPending: () => false,
        hasChoice: () => true,
        deliverTurn: (t) => void turns.push(t),
        requestCheck: () => {},
      }),
      resolveActor: (id) => actorId(id),
      reply: async (t) => void replies.push(t),
    });
    const ev = (options: Record<string, string>) => ({
      name: "check",
      invokerId: "player",
      channelId: "c1/main",
      options,
    });
    await handler(ev({ use: "yes" }));
    await handler(ev({ use: "no" }));
    await handler(ev({}));
    expect(turns).toEqual([
      { kind: "choose", take: true },
      { kind: "choose", take: false },
    ]);
    expect(replies).toEqual(["掷骰结果在等你决定：用，还是不用。"]);
  });
});

describe("what characters hold", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-res-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("survives a restart (the campaign's own doc), per campaign", () => {
    const path = join(dir, "homunculus.db");
    const before = mechanicsOn(new SqliteResourceStore(openDb(path)));
    grant(before, "player");
    const after = new SqliteResourceStore(openDb(path));
    expect(after.get(camp)).toEqual({ player: { [STASH]: 1 } });
    expect(after.get(campaignId("other"))).toBeUndefined();
    expect(mechanicsOn(after).held("player")).toEqual({ [STASH]: 1 });
  });

  test("the table panel's view: every seat, only when an enabled rule keeps something", () => {
    const seats = [
      { actorId: "player", name: "玩家" },
      { actorId: "ai:老赵", name: "老赵" },
    ];
    expect(resourcesView(enabledStash, { player: { [STASH]: 1 } }, seats)).toEqual([
      { actorId: "player", name: "玩家", items: [{ label: "暂存的大成功", count: 1, max: 1 }] },
      { actorId: "ai:老赵", name: "老赵", items: [{ label: "暂存的大成功", count: 0, max: 1 }] },
    ]);
    expect(resourcesView([], undefined, seats)).toBeUndefined();
  });
});
