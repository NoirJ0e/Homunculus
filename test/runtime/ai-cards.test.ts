import { describe, expect, test } from "vite-plus/test";
import { actorId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import { MemoryCardVault } from "../../src/adapters/store/memory.js";
import {
  aiTeammates,
  backfillAiCards,
  nameInitial,
  sealCard,
  writeBack,
  writeBackCampaign,
} from "../../src/runtime/ai-cards.js";
import { MemoryRecollectionStore } from "../../src/adapters/store/memory.js";
import { campaignId } from "../../src/domain/ids.js";
import type { VaultCard } from "../../src/ports/card-vault.js";

const card = (id: string, name: string, over: Partial<VaultCard> = {}): VaultCard => ({
  id,
  kind: "ai",
  system: "coc7",
  createdAt: "2026-12-01T00:00:00.000Z",
  soul: createSoul(actorId(id), { name, temperament: "谨慎" }),
  sheet: { system: "coc7", occupation: "医生", skills: {} },
  ...over,
});

describe("#159 结团写回 — what a campaign leaves on an AI teammate's card", () => {
  test("its ending recollection (cites dropped), its changes, who it became", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎"));
    const grown = createSoul(actorId("ai-zhou"), {
      name: "周慎",
      temperament: "谨慎",
      relationships: { 赵铁: "欠他一条命" },
    });

    const ok = writeBack({
      vault,
      campaign: "c1",
      title: "雾港账本",
      ending: "救下会计",
      endedAt: "2026-12-18T00:00:00.000Z",
      actor: actorId("ai-zhou"),
      soul: grown,
      sheet: { system: "coc7", occupation: "医生", skills: { 医学: 71 } },
      recollection: {
        entries: [{ kind: "memory", text: "赵铁替我挡过一刀。", cites: [4] }],
        cursor: 9,
        changelog: [{ kind: "relationship", subject: "赵铁", to: "欠他一条命", cites: [4], at: 9 }],
      },
    });

    expect(ok).toBe(true);
    const after = vault.get("ai-zhou")!;
    expect(after.past).toEqual([
      {
        campaign: "c1",
        title: "雾港账本",
        ending: "救下会计",
        endedAt: "2026-12-18T00:00:00.000Z",
        entries: [{ kind: "memory", text: "赵铁替我挡过一刀。" }],
        changelog: [{ kind: "relationship", subject: "赵铁", to: "欠他一条命", cites: [4], at: 9 }],
      },
    ]);
    expect(after.soul.personaCore.relationships).toEqual({ 赵铁: "欠他一条命" });
    expect(after.sheet).toMatchObject({ skills: { 医学: 71 } });
  });

  test("written twice for one campaign → one past entry (the latest)", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎"));
    const base = {
      vault,
      campaign: "c1",
      title: "雾港账本",
      endedAt: "2026-12-18T00:00:00.000Z",
      actor: actorId("ai-zhou"),
    };
    writeBack({ ...base, recollection: { entries: [], cursor: 1 } });
    writeBack({
      ...base,
      recollection: { entries: [{ kind: "memory", text: "后来的。", cites: [2] }], cursor: 3 },
    });
    expect(vault.get("ai-zhou")!.past!.map((p) => p.entries.length)).toEqual([1]);
  });

  test("a sealed recollection seals the card; a seat without a card is left alone", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎"));
    writeBack({
      vault,
      campaign: "c1",
      title: "雾港账本",
      endedAt: "2026-12-18T00:00:00.000Z",
      actor: actorId("ai-zhou"),
      recollection: { entries: [], cursor: 3, sealed: { at: 3 } },
    });
    expect(vault.get("ai-zhou")!.sealed).toEqual({
      campaign: "c1",
      at: "2026-12-18T00:00:00.000Z",
    });
    expect(
      writeBack({
        vault,
        campaign: "c1",
        title: "x",
        endedAt: "2026-12-18T00:00:00.000Z",
        actor: actorId("nobody"),
      }),
    ).toBe(false);
  });

  test("sealCard marks the card dead at once (the death, before any ending)", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎"));
    sealCard(vault, actorId("ai-zhou"), "c1", "2026-12-18T00:00:00.000Z");
    expect(vault.get("ai-zhou")!.sealed).toEqual({
      campaign: "c1",
      at: "2026-12-18T00:00:00.000Z",
    });
  });
});

describe("#159 the list when adding an AI teammate", () => {
  test("names sort by their first letter — pinyin for Chinese, the letter for English", () => {
    expect(["周慎", "Alice", "白秋", "zed", "阿彩", "Bob"].map(nameInitial)).toEqual([
      "Z",
      "A",
      "B",
      "Z",
      "A",
      "B",
    ]);
  });

  test("one's own living teammates of this system, not at this table; ran-with first; labelled", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎", { past: [past("雾港账本", "2026-12-15T00:00:00.000Z")] }));
    vault.save(card("ai-bai", "白秋", { past: [past("鬼屋", "2026-12-10T00:00:00.000Z")] }));
    vault.save(card("ai-alice", "Alice", { origin: "c9", createdAt: "2026-12-17T00:00:00.000Z" }));
    vault.save(card("ai-ah", "阿彩"));
    vault.save(
      card("ai-dead", "死者", { sealed: { campaign: "c1", at: "2026-12-02T00:00:00.000Z" } }),
    );
    vault.save(card("ai-dnd", "Dnd", { system: "dnd5e", sheet: { system: "dnd5e" } }));
    vault.save(card("ai-here", "在场"));

    const list = aiTeammates({
      vault,
      system: "coc7",
      seated: new Set(["ai-here"]),
      titleOf: (c) => (c === "c9" ? "潮夜奏鸣曲" : undefined),
    });

    expect(list).toEqual([
      {
        id: "ai-bai",
        name: "白秋",
        occupation: "医生",
        last: { title: "鬼屋", at: "2026-12-10T00:00:00.000Z" },
      },
      {
        id: "ai-zhou",
        name: "周慎",
        occupation: "医生",
        last: { title: "雾港账本", at: "2026-12-15T00:00:00.000Z" },
      },
      { id: "ai-ah", name: "阿彩", occupation: "医生" },
      {
        id: "ai-alice",
        name: "Alice",
        occupation: "医生",
        last: { title: "潮夜奏鸣曲", at: "2026-12-17T00:00:00.000Z" },
      },
    ]);
  });
});

function past(title: string, endedAt: string) {
  return { campaign: title, title, endedAt, entries: [] };
}

describe("#159 a campaign's ending, written back for every AI teammate at it", () => {
  test("each AI seat with a card gets the campaign; humans and cardless seats are skipped", () => {
    const vault = new MemoryCardVault();
    vault.save(card("ai-zhou", "周慎"));
    const recollections = new MemoryRecollectionStore();
    const c = campaignId("c1");
    recollections.save(c, actorId("ai-zhou"), {
      entries: [{ kind: "memory", text: "灯塔塌了。", cites: [7] }],
      cursor: 8,
    });
    const n = writeBackCampaign({
      vault,
      campaign: c,
      title: "雾港账本",
      ending: "救下会计",
      endedAt: "2026-12-18T00:00:00.000Z",
      roster: [
        { actorId: actorId("player"), kind: "human", approved: true },
        { actorId: actorId("ai-zhou"), kind: "ai", approved: true },
        { actorId: actorId("ai-old"), kind: "ai", approved: true },
      ],
      soulOf: () => undefined,
      sheetOf: () => undefined,
      recollections,
    });
    expect(n).toBe(1);
    expect(vault.get("ai-zhou")!.past![0]).toMatchObject({
      title: "雾港账本",
      ending: "救下会计",
      entries: [{ kind: "memory", text: "灯塔塌了。" }],
    });
  });
});

describe("#159 补建 — AI teammates from before get cards of their own", () => {
  test("each AI seat with a soul and a sheet and no card yet; run twice, nothing doubles", () => {
    const vault = new MemoryCardVault();
    const soul = createSoul(actorId("ai-old"), { name: "老赵", temperament: "鲁莽" });
    const run = () =>
      backfillAiCards({
        vaultOf: () => vault,
        campaigns: [
          {
            campaign: campaignId("c0"),
            owner: "alice",
            createdAt: "2026-11-01T00:00:00.000Z",
            roster: [
              { actorId: actorId("ai-old"), kind: "ai", approved: true },
              { actorId: actorId("ai-nosheet"), kind: "ai", approved: true },
              { actorId: actorId("alice"), kind: "human", approved: true },
            ],
            soulOf: (a) => (a === "ai-nosheet" || a === "ai-old" ? { ...soul, id: a } : undefined),
            sheetOf: (a) => (a === "ai-old" ? { system: "coc7", skills: {} } : undefined),
          },
        ],
      });
    expect(run()).toBe(1);
    expect(run()).toBe(0);
    expect(vault.listAi()).toMatchObject([
      {
        id: "ai-old",
        kind: "ai",
        origin: "c0",
        system: "coc7",
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ]);
  });
});
