import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId } from "../src/domain/ids.js";
import { createSoul } from "../src/domain/soul.js";
import { MemoryCardVault } from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteCardVault } from "../src/adapters/store/sqlite/player-stores.js";
import type { VaultCard } from "../src/ports/card-vault.js";
import type { Coc7Sheet } from "../src/ports/card-store.js";
import { Coc7Chargen } from "../src/rules/coc7/chargen.js";
import { ruleSystem } from "../src/rules/index.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
  type CardDrafts,
} from "../src/runtime/card-creation-session.js";
import {
  createNewCardHandler,
  createSaveCardHandler,
  createVaultOnPass,
} from "../src/runtime/commands/vault-card-handlers.js";
import { createSeatCardHandler } from "../src/runtime/commands/seat-card-handler.js";
import type { CommandEvent } from "../src/runtime/commands/command-router.js";

// ADR-0016 / #86 — a card made outside any campaign, kept in the player's vault.

const card = (id: string, createdAt: string): VaultCard & { readonly sheet: Coc7Sheet } => ({
  id,
  system: "coc7",
  createdAt,
  soul: createSoul(actorId("player"), {
    name: `人物${id}`,
    temperament: "沉默",
    goals: ["活下去"],
    background: "跑社会版的记者。",
    voice: "话少。",
  }),
  sheet: {
    system: "coc7",
    occupation: "记者",
    attributes: { 力量: 50 },
    skills: { 侦查: 60 },
    luck: 45,
  },
});

describe("SqliteCardVault", () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "homunculus-vault-"));
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));
  const reopen = () => openDb(join(dataDir, "homunculus.db"));

  test("an empty vault lists nothing", () => {
    expect(new SqliteCardVault(reopen(), "player").list()).toEqual([]);
  });

  test("cards survive a fresh instance (a restart), newest first, whole", () => {
    const v = new SqliteCardVault(reopen(), "player");
    v.save(card("a", "2026-12-14T10:00:00.000Z"));
    v.save(card("b", "2026-12-14T11:00:00.000Z"));
    const again = new SqliteCardVault(reopen(), "player");
    expect(again.list().map((c) => c.id)).toEqual(["b", "a"]);
    const a = again.get("a")!;
    expect(a.soul.personaCore).toMatchObject({ name: "人物a", background: "跑社会版的记者。" });
    expect(a.sheet).toMatchObject({ occupation: "记者", skills: { 侦查: 60 }, luck: 45 });
    expect(again.get("nope")).toBeUndefined();
  });

  test("one player's vault is not another's", () => {
    new SqliteCardVault(reopen(), "p1").save(card("a", "2026-12-14T10:00:00.000Z"));
    expect(new SqliteCardVault(reopen(), "p2").list()).toEqual([]);
  });

  test("#159 an AI teammate's card is kept the same way but never listed as the vault", () => {
    const v = new SqliteCardVault(reopen(), "player");
    v.save(card("mine", "2026-12-14T10:00:00.000Z"));
    v.save({
      ...card("ai-zhou", "2026-12-14T11:00:00.000Z"),
      kind: "ai",
      past: [
        {
          campaign: "c1",
          title: "雾港账本",
          ending: "救下会计",
          endedAt: "2026-12-15T00:00:00.000Z",
          entries: [{ kind: "memory", text: "赵铁替我挡过一刀。" }],
        },
      ],
    });
    const again = new SqliteCardVault(reopen(), "player");
    expect(again.list().map((c) => c.id)).toEqual(["mine"]);
    expect(again.listAi().map((c) => c.id)).toEqual(["ai-zhou"]);
    expect(again.get("ai-zhou")?.past?.[0]?.title).toBe("雾港账本");
    expect(new SqliteCardVault(reopen(), "someone-else").listAi()).toEqual([]);
  });
});

const PERSONA = {
  name: "沈默言",
  background: "出身药铺，后在报馆跑社会版。",
  temperament: "冷静多疑。",
  goals: ["查清父亲失踪的真相"],
  voice: "爱用反问。",
};
const cmd = (name: string, room: string, options: Record<string, string> = {}): CommandEvent => ({
  name,
  invokerId: "player",
  channelId: room,
  threadId: room,
  options,
});

function harness() {
  const table = new CardCreationSessionTable((_r, d) => pushed.push(d));
  const pushed: CardDrafts[] = [];
  const vault = new MemoryCardVault();
  const log = {
    gotos: [] as string[],
    posts: [] as string[],
    replies: [] as string[],
    closed: [] as string[],
    homes: [] as string[],
  };
  const newCard = createNewCardHandler({
    sessionTable: table,
    newRoom: () => "vault/card-1",
    goto: (r) => void log.gotos.push(r),
    startAssistant: () => () => {},
    post: async (_r, t) => void log.posts.push(t),
    reply: async (t) => void log.replies.push(t),
  });
  const saveCard = createSaveCardHandler({
    sessionTable: table,
    vault,
    newId: () => "c1",
    now: () => new Date("2026-12-14T12:00:00.000Z"),
    closeAssistant: (r) => void log.closed.push(r),
    goHome: (r) => void log.homes.push(r),
    reply: async (t) => void log.replies.push(t),
  });
  return { table, pushed, vault, log, newCard, saveCard };
}

describe("new-card / save-card", () => {
  test("new-card opens a vault room with no campaign, the dice ready", async () => {
    const h = harness();
    await h.newCard(cmd("new-card", "lobby/main", { system: "coc7" }));
    const session = h.table.get("vault/card-1")!;
    expect(session.campaignId).toBeUndefined();
    expect(session.system).toBe("coc7");
    expect(h.pushed[0]?.chargen.buttons[0]?.label).toBe("掷属性（还剩 3 次）");
    expect(h.log.gotos).toEqual(["vault/card-1"]);
    expect(h.log.posts).toEqual([ruleSystem("coc7").chargen!.onboarding.vault]);
  });

  test("only CoC7 for now", async () => {
    const h = harness();
    await h.newCard(cmd("new-card", "lobby/main", { system: "dnd5e" }));
    expect(h.table.get("vault/card-1")).toBeUndefined();
    expect(h.log.replies[0]).toContain("CoC7");
  });

  test("an incomplete card is not stored; a complete one is, and the room closes home", async () => {
    const h = harness();
    await h.newCard(cmd("new-card", "lobby/main"));
    const c = h.table.get("vault/card-1")!.chargen as Coc7Chargen;
    await h.saveCard(cmd("save-card", "vault/card-1"));
    expect(h.log.replies.at(-1)).toMatch(/^还不能存：还没完成：人设、属性、技能/);
    expect(h.vault.list()).toEqual([]);

    c.draftPersona(PERSONA);
    c.rollCharacteristics();
    c.chooseCharacteristics(1);
    c.allocateSkills({ occupation: "记者", occupationSkills: { 侦查: 30 }, interestSkills: {} });
    await h.saveCard(cmd("save-card", "vault/card-1"));
    const [saved] = h.vault.list();
    expect(saved).toMatchObject({
      id: "c1",
      system: "coc7",
      createdAt: "2026-12-14T12:00:00.000Z",
    });
    expect(saved?.origin).toBeUndefined();
    expect(saved?.soul.personaCore.name).toBe("沈默言");
    expect(saved?.sheet).toMatchObject({ occupation: "记者", skills: { 侦查: 55 } });
    expect(h.log.replies.at(-1)).toBe("已存入卡库：沈默言。");
    expect(h.table.get("vault/card-1")).toBeUndefined();
    expect(h.log.closed).toEqual(["vault/card-1"]);
    expect(h.log.homes).toEqual(["vault/card-1"]);
  });

  test("save-card outside a vault room refuses", async () => {
    const h = harness();
    await h.saveCard(cmd("save-card", "camp/card-player"));
    expect(h.log.replies).toEqual(["这里不是卡库的开卡房间。"]);
  });

  test("the vault assistant asks the era and points at 存入卡库, no campaign tone", () => {
    const coc7 = ruleSystem("coc7").chargen!;
    const p = coc7.prompt({ mode: "player", vault: true });
    expect(p).toContain("这张卡不属于任何团");
    expect(p).toContain("「存入卡库」");
    expect(p).not.toContain("提交审卡");
    expect(p).not.toContain("【审卡官反馈】");
    const inCampaign = coc7.prompt({ mode: "player", vault: false, tone: "克系悬疑" });
    expect(inCampaign).toContain("基调：克系悬疑");
    expect(inCampaign).toContain("「提交审卡」");
  });
});

// #88 — 带卡入座: a vault card copied into a campaign's card room.
describe("Coc7Chargen.restore", () => {
  test("the system restores only its own sheets", () => {
    const coc7 = ruleSystem("coc7").chargen!;
    expect(
      coc7.restore(Math.random, {
        persona: PERSONA,
        sheet: ruleSystem("dnd5e").sheet.defaultSheet(),
      }),
    ).toBeUndefined();
  });

  test("a finished card comes back locked where the dice were, editable elsewhere", () => {
    const c = Coc7Chargen.restore(Math.random, {
      persona: { ...PERSONA },
      sheet: {
        system: "coc7",
        occupation: "记者",
        attributes: {
          力量: 50,
          体质: 55,
          敏捷: 60,
          外貌: 45,
          意志: 60,
          体型: 60,
          智力: 70,
          教育: 60,
        },
        skills: { 侦查: 70 },
        luck: 45,
        sanity: 60,
      },
    });
    const snap = c.state();
    expect(snap).toMatchObject({
      rollsLeft: 0,
      luck: 45,
      sanity: 60,
      occupation: "记者",
      missing: [],
    });
    expect(snap.skills).toEqual({ 侦查: 70 });
    expect(c.rollCharacteristics().ok).toBe(false);
    expect(c.draftPersona({ ...PERSONA, name: "沈言" }).ok).toBe(true);
    expect(
      c.allocateSkills({ occupation: "记者", occupationSkills: { 侦查: 40 }, interestSkills: {} })
        .ok,
    ).toBe(true);
    expect(c.state().skills).toEqual({ 侦查: 65 });
    const done = c.finish();
    expect(done.ok && done.sheet.luck).toBe(45);
  });
});

describe("seat-card", () => {
  function seat(system: "coc7" | "dnd5e" = "coc7") {
    const table = new CardCreationSessionTable();
    const vault = new MemoryCardVault();
    const filled = card("v1", "2026-12-14T10:00:00.000Z");
    vault.save({ ...filled, sheet: { ...filled.sheet, sanity: 60 } });
    const log = { replies: [] as string[], onboard: [] as string[], told: [] as string[] };
    const handler = createSeatCardHandler({
      sessionTable: table,
      vault,
      createThread: async () => "camp/card-player",
      resolveActor: () => actorId("player"),
      resolveCampaign: () => "camp" as never,
      systemFor: () => system,
      startAssistant: () => (t) => void log.told.push(t),
      postOnboarding: async (_r, t) => void log.onboard.push(t),
      reply: async (t) => void log.replies.push(t),
    });
    return { table, vault, log, handler };
  }

  test("copies the card into the campaign's card room, tells the assistant, leaves the vault alone", async () => {
    const h = seat();
    await h.handler(cmd("seat-card", "camp/main", { card: "v1" }));
    const session = h.table.get("camp/card-player")!;
    expect(session.campaignId).toBe("camp");
    expect(session.fromVault).toBe("v1");
    const done = session.finish();
    if (!done.ok) throw new Error(done.reason);
    expect(done.card.soul.personaCore.name).toBe("人物v1");
    expect(done.card.sheet).toMatchObject({
      occupation: "记者",
      skills: { 侦查: 60 },
      luck: 45,
    });
    expect(session.drafts.chargen.missing).toEqual([]);
    expect(h.log.told[0]).toMatch(/^【带卡入座】[\s\S]*名字：人物v1/);
    expect(h.log.onboard[0]).toContain("「人物v1」");

    (session.chargen as Coc7Chargen).draftPersona({ ...PERSONA, name: "改过的名字" });
    expect(h.vault.get("v1")?.soul.personaCore.name).toBe("人物v1");
  });

  test("the card comes back through its system's chargen.restore", async () => {
    const restore = vi.spyOn(ruleSystem("coc7").chargen!, "restore");
    try {
      const h = seat();
      await h.handler(cmd("seat-card", "camp/main", { card: "v1" }));
      expect(restore).toHaveBeenCalledTimes(1);
      expect(restore.mock.calls[0]?.[1]).toMatchObject({
        persona: { name: "人物v1", voice: "话少。" },
        sheet: { system: "coc7", occupation: "记者" },
      });
      expect(h.table.get("camp/card-player")?.chargen).toBe(restore.mock.results[0]?.value);
    } finally {
      restore.mockRestore();
    }
  });

  test("a card of another rule system, or a missing card, is refused", async () => {
    const h = seat("dnd5e");
    await h.handler(cmd("seat-card", "camp/main", { card: "v1" }));
    await h.handler(cmd("seat-card", "camp/main", { card: "nope" }));
    expect(h.log.replies).toEqual([
      "「人物v1」是 coc7 的卡，这个团用的是 dnd5e。",
      "卡库里没有这张卡。",
    ]);
    expect(h.table.get("camp/card-player")).toBeUndefined();
  });
});

// #89 — a card made at a campaign goes to the vault when it first passes.
describe("vault on pass", () => {
  function onPass() {
    const table = new CardCreationSessionTable();
    const vault = new MemoryCardVault();
    let n = 0;
    const handler = createVaultOnPass({
      sessionFor: (r) => table.get(r),
      vault,
      newId: () => `p${++n}`,
      now: () => new Date("2026-12-14T12:00:00.000Z"),
      systemFor: () => "coc7",
      campaignOf: () => "camp",
    });
    return { table, vault, handler };
  }
  const passed = card("x", "2026-12-14T09:00:00.000Z");

  test("stored once with its campaign as origin, even if reviewed again", () => {
    const h = onPass();
    h.table.bind(
      new CardCreationSession({
        threadId: "camp/card-player",
        actorId: actorId("player"),
        campaignId: "camp" as never,
        system: "coc7",
        deliver: () => {},
        chargen: new Coc7Chargen(Math.random, "player"),
      }),
    );
    h.handler(cmd("verify-card", "camp/card-player"), passed);
    h.handler(cmd("verify-card", "camp/card-player"), passed);
    expect(h.vault.list()).toHaveLength(1);
    expect(h.vault.get("p1")).toMatchObject({ origin: "camp", system: "coc7" });
    expect(h.vault.get("p1")?.soul.personaCore.name).toBe("人物x");
  });

  test("a seated vault card is not stored again", () => {
    const h = onPass();
    h.table.bind(
      new CardCreationSession({
        threadId: "camp/card-player",
        actorId: actorId("player"),
        campaignId: "camp" as never,
        system: "coc7",
        deliver: () => {},
        chargen: new Coc7Chargen(Math.random, "player"),
        fromVault: "v1",
      }),
    );
    h.handler(cmd("verify-card", "camp/card-player"), passed);
    expect(h.vault.list()).toEqual([]);
  });
});
