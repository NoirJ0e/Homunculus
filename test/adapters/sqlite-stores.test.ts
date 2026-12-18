import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId, campaignId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import type { CharacterSheet } from "../../src/ports/card-store.js";
import type { CampaignSetup } from "../../src/domain/campaign.js";
import { openDb, type Db } from "../../src/adapters/store/sqlite/db.js";
import {
  SqliteCampaignStore,
  SqliteCardStore,
  SqliteCardWriter,
  SqliteExceptionStore,
  SqliteRosterStore,
  SqliteRecollectionStore,
  SqliteSoulStore,
} from "../../src/adapters/store/sqlite/campaign-stores.js";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "homunculus-store-"));
});

/** A fresh connection to the test's library file — what a restart sees. */
const reopen = (): Db => openDb(join(dataDir, "homunculus.db"));

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe("#30 SqliteSoulStore", () => {
  test("save→load round-trips a soul across reload (fresh instance)", () => {
    const camp = campaignId("camp:alpha");
    const id = actorId("soul:kael");
    const soul = createSoul(id, { name: "凯尔", temperament: "高傲", goals: ["证道"] });

    new SqliteSoulStore(reopen(), camp).save(soul);
    // A fresh instance reads from disk — proves persistence, not memory.
    const reloaded = new SqliteSoulStore(reopen(), camp).load(id);

    expect(reloaded).toEqual(soul);
  });

  test("load returns undefined when the soul has never been saved", () => {
    const store = new SqliteSoulStore(reopen(), campaignId("camp:alpha"));
    expect(store.load(actorId("soul:nobody"))).toBeUndefined();
  });

  test("the same actorId under different campaigns does not collide", () => {
    const id = actorId("soul:kael");
    const inAlpha = createSoul(id, { name: "阿尔法凯尔", temperament: "a", goals: [] });
    const inBeta = createSoul(id, { name: "贝塔凯尔", temperament: "b", goals: [] });

    new SqliteSoulStore(reopen(), campaignId("camp:alpha")).save(inAlpha);
    new SqliteSoulStore(reopen(), campaignId("camp:beta")).save(inBeta);

    expect(new SqliteSoulStore(reopen(), campaignId("camp:alpha")).load(id)).toEqual(inAlpha);
    expect(new SqliteSoulStore(reopen(), campaignId("camp:beta")).load(id)).toEqual(inBeta);
  });
});

describe("#30 SqliteCardStore (read-only port + separate non-AIDM write seam)", () => {
  const sheet: CharacterSheet = { system: "coc7", skills: { 侦查: 60 } };

  test("a sheet written via the CardWriter seam is readable via the read-only CardStore", () => {
    const camp = campaignId("camp:alpha");
    const id = actorId("actor:rin");

    // The non-AIDM write path (card-creation / bind flow) writes the sheet…
    new SqliteCardWriter(reopen()).write(camp, id, sheet);
    // …and the AIDM-facing read-only port reads it back.
    expect(new SqliteCardStore(reopen(), camp).read(id)).toEqual(sheet);
  });

  test("read returns undefined when no sheet is on record", () => {
    const store = new SqliteCardStore(reopen(), campaignId("camp:alpha"));
    expect(store.read(actorId("actor:nobody"))).toBeUndefined();
  });

  test("the same actorId under different campaigns does not collide", () => {
    const id = actorId("actor:rin");
    const a: CharacterSheet = { system: "coc7", skills: { 侦查: 10 } };
    const b: CharacterSheet = { system: "dnd5e", race: "矮人", level: 3 };
    const writer = new SqliteCardWriter(reopen());

    writer.write(campaignId("camp:alpha"), id, a);
    writer.write(campaignId("camp:beta"), id, b);

    expect(new SqliteCardStore(reopen(), campaignId("camp:alpha")).read(id)).toEqual(a);
    expect(new SqliteCardStore(reopen(), campaignId("camp:beta")).read(id)).toEqual(b);
  });
});

describe("#30 SqliteCampaignStore (setup)", () => {
  const setup: CampaignSetup = {
    system: "dnd5e",
    tone: "黑色侦探",
    levelBand: [1, 5],
  };

  test("set→get round-trips a CampaignSetup across reload", () => {
    const camp = campaignId("camp:alpha");
    new SqliteCampaignStore(reopen()).set(camp, setup);
    expect(new SqliteCampaignStore(reopen()).get(camp)).toEqual(setup);
  });

  test("get returns undefined for a campaign with no setup on record", () => {
    expect(new SqliteCampaignStore(reopen()).get(campaignId("camp:void"))).toBeUndefined();
  });
});

describe("#30 SqliteExceptionStore (owner-sanctioned verify exceptions)", () => {
  test("an empty campaign lists no exceptions", () => {
    expect(new SqliteExceptionStore(reopen()).list(campaignId("camp:alpha"))).toEqual([]);
  });

  test("add→list round-trips sanctioned exceptions, in insertion order, across reload", () => {
    const camp = campaignId("camp:alpha");
    new SqliteExceptionStore(reopen()).add(camp, { item: "霰弹枪", note: "owner 已批准" });
    new SqliteExceptionStore(reopen()).add(camp, { item: "异界血统" });

    expect(new SqliteExceptionStore(reopen()).list(camp)).toEqual([
      { item: "霰弹枪", note: "owner 已批准" },
      { item: "异界血统" },
    ]);
  });

  test("exceptions are isolated per campaign", () => {
    const store = new SqliteExceptionStore(reopen());
    store.add(campaignId("camp:alpha"), { item: "霰弹枪" });
    expect(store.list(campaignId("camp:beta"))).toEqual([]);
  });
});

describe("#30 SqliteRosterStore (explicit party list + per-seat approval)", () => {
  test("an unset roster reads as undefined", () => {
    expect(new SqliteRosterStore(reopen()).get(campaignId("camp:alpha"))).toBeUndefined();
  });

  test("set→get round-trips a roster across reload", () => {
    const camp = campaignId("camp:alpha");
    const roster = [
      {
        actorId: actorId("actor:rin"),

        kind: "human" as const,
        approved: false,
      },
      { actorId: actorId("npc:guide"), kind: "ai" as const, approved: false },
    ];
    new SqliteRosterStore(reopen()).set(camp, roster);
    expect(new SqliteRosterStore(reopen()).get(camp)).toEqual(roster);
  });

  test("marking a seat approved persists (the open-gate guard reads this)", () => {
    const camp = campaignId("camp:alpha");
    const rin = actorId("actor:rin");
    const store = new SqliteRosterStore(reopen());
    store.set(camp, [{ actorId: rin, kind: "human", approved: false }]);

    store.markApproved(camp, rin);

    const seat = new SqliteRosterStore(reopen()).get(camp)?.find((e) => e.actorId === rin);
    expect(seat?.approved).toBe(true);
  });
});

describe("#152 SqliteRecollectionStore", () => {
  test("a character's recollection survives a restart, per campaign", () => {
    const camp = campaignId("camp:alpha");
    const other = campaignId("camp:beta");
    const ally = actorId("ai-ally");
    const r = {
      entries: [{ kind: "belief" as const, text: "管家撒了谎。", cites: [3], source: "我猜的" }],
      cursor: 7,
    };

    new SqliteRecollectionStore(reopen()).save(camp, ally, r);

    expect(new SqliteRecollectionStore(reopen()).load(camp, ally)).toEqual(r);
    expect(new SqliteRecollectionStore(reopen()).load(other, ally)).toBeUndefined();
  });
});

describe("#155 listing a campaign's recollections", () => {
  test("every character with a recollection in that campaign, and no other's", () => {
    const camp = campaignId("camp:alpha");
    const store = new SqliteRecollectionStore(reopen());
    const r = { entries: [], cursor: 1 };
    store.save(camp, actorId("a"), r);
    store.save(camp, actorId("b"), r);
    store.save(campaignId("camp:beta"), actorId("c"), r);
    expect(store.list(camp).map((x) => x.actor)).toEqual(["a", "b"]);
  });
});
