import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId } from "../src/domain/ids.js";
import { createSoul } from "../src/domain/soul.js";
import { FileCardVault, MemoryCardVault } from "../src/adapters/store/file-card-vault.js";
import type { VaultCard } from "../src/ports/card-vault.js";
import { Coc7Chargen } from "../src/runtime/coc7-chargen.js";
import { CardCreationSessionTable, type CardDrafts } from "../src/runtime/card-creation-session.js";
import {
  createNewCardHandler,
  createSaveCardHandler,
  VAULT_ONBOARDING_MESSAGE,
} from "../src/runtime/commands/vault-card-handlers.js";
import { buildPlayerChargenPrompt } from "../src/adapters/agent-sdk/card-assistant-prompt.js";
import type { CommandEvent } from "../src/runtime/commands/command-router.js";

// ADR-0016 / #86 — a card made outside any campaign, kept in the player's vault.

const card = (id: string, createdAt: string): VaultCard => ({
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

describe("FileCardVault", () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "homunculus-vault-"));
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  test("an empty vault lists nothing", () => {
    expect(new FileCardVault(dataDir, "player").list()).toEqual([]);
  });

  test("cards survive a fresh instance (a restart), newest first, whole", () => {
    const v = new FileCardVault(dataDir, "player");
    v.save(card("a", "2026-12-14T10:00:00.000Z"));
    v.save(card("b", "2026-12-14T11:00:00.000Z"));
    const again = new FileCardVault(dataDir, "player");
    expect(again.list().map((c) => c.id)).toEqual(["b", "a"]);
    const a = again.get("a")!;
    expect(a.soul.personaCore).toMatchObject({ name: "人物a", background: "跑社会版的记者。" });
    expect(a.sheet).toMatchObject({ occupation: "记者", skills: { 侦查: 60 }, luck: 45 });
    expect(again.get("nope")).toBeUndefined();
  });

  test("one player's vault is not another's", () => {
    new FileCardVault(dataDir, "p1").save(card("a", "2026-12-14T10:00:00.000Z"));
    expect(new FileCardVault(dataDir, "p2").list()).toEqual([]);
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
    actorId: actorId("player"),
    chargen: () => new Coc7Chargen(Math.random, "player"),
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
    expect(h.pushed[0]?.chargen?.rollsLeft).toBe(3);
    expect(h.log.gotos).toEqual(["vault/card-1"]);
    expect(h.log.posts).toEqual([VAULT_ONBOARDING_MESSAGE]);
  });

  test("only CoC7 for now", async () => {
    const h = harness();
    await h.newCard(cmd("new-card", "lobby/main", { system: "dnd5e" }));
    expect(h.table.get("vault/card-1")).toBeUndefined();
    expect(h.log.replies[0]).toContain("coc7");
  });

  test("an incomplete card is not stored; a complete one is, and the room closes home", async () => {
    const h = harness();
    await h.newCard(cmd("new-card", "lobby/main"));
    const c = h.table.get("vault/card-1")!.chargen!;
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
    const p = buildPlayerChargenPrompt();
    expect(p).toContain("这张卡不属于任何团");
    expect(p).toContain("「存入卡库」");
    expect(p).not.toContain("提交审卡");
    expect(p).not.toContain("【审卡官反馈】");
    const inCampaign = buildPlayerChargenPrompt({ tone: "克系悬疑" } as never);
    expect(inCampaign).toContain("基调：克系悬疑");
    expect(inCampaign).toContain("「提交审卡」");
  });
});
