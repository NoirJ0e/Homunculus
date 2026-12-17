import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { actorId, campaignId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import { openDb } from "../../src/adapters/store/sqlite/db.js";
import { importLegacy, LEGACY_BACKUP } from "../../src/adapters/store/sqlite/import-legacy.js";
import {
  SqliteCampaignScenarioStore,
  SqliteCampaignStore,
  SqliteCardStore,
  SqliteRosterStore,
  SqliteSoulStore,
} from "../../src/adapters/store/sqlite/campaign-stores.js";
import {
  SqliteCardVault,
  SqlitePlayerStore,
  SqliteWritingJobStore,
} from "../../src/adapters/store/sqlite/player-stores.js";
import { SqliteScenarioLibrary } from "../../src/adapters/store/sqlite/shelf.js";
import { SqliteRoomStore } from "../../src/adapters/store/sqlite/room-store.js";
import { SCENARIO } from "../fixtures/scenario.js";

// ADR-0021 — a data dir from before the library is imported on the first
// start; the JSON moves to .pre-sqlite/.

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-import-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (path: string, value: unknown) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), typeof value === "string" ? value : JSON.stringify(value));
};
const camp = campaignId("c1");
const rin = actorId("rin");

function legacyDir() {
  put("players/player/profile.json", { id: "player", name: "乔" });
  put("players/player/claim-code", "ABCD-1234\n");
  put("devices/h1.json", { player: "player" });
  put("players/player/cards/k1/meta.json", {
    id: "k1",
    system: "coc7",
    createdAt: "2026-12-14T10:00:00.000Z",
  });
  put("players/player/cards/k1/soul.json", createSoul(rin, { name: "林", temperament: "冷" }));
  put("players/player/cards/k1/sheet.json", { system: "coc7", skills: { 侦查: 60 } });
  put("players/player/writing/w1.json", {
    id: "w1",
    owner: "player",
    since: "1",
    state: "done",
    mode: "quick",
  });
  // A 母本 from before versions (ADR-0020 #135) — moved onto the shelf first.
  put("scenarios/s1/meta.json", {
    title: "雾港账本",
    createdAt: "2026-12-15T00:00:00.000Z",
    mode: "full",
    premise: "会计失踪",
    report: { stages: [], notes: [], audit: "无矛盾" },
  });
  put("scenarios/s1/scenario.json", SCENARIO);
  // A campaign from before ADR-0020: its bible also carries the old spine.
  put("campaigns/c1/bible.json", {
    secretTruth: "市长是凶手",
    system: "coc7",
    tone: "克系恐怖",
    era: "1920 年代波士顿",
    milestones: [{ id: "m1" }],
    bespokeRules: {},
  });
  put("campaigns/c1/roster.json", [{ actorId: rin, kind: "human", approved: true }]);
  put("campaigns/c1/prep.json", { state: "ready", title: "雾港账本", from: "s1" });
  put("campaigns/c1/souls/rin.json", createSoul(rin, { name: "林", temperament: "冷" }));
  put("campaigns/c1/sheets/rin.json", { system: "coc7", skills: { 侦查: 70 } });
  put(
    "rooms/c1/main.jsonl",
    '{"id":1,"event":{"kind":"error","message":"x"}}\n{"id":2}\n{"id":3,"ev',
  );
  put("traces/c1/run.jsonl", "{}\n");
}

describe("importing a data dir from before the library", () => {
  test("every store reads back what the JSON held", () => {
    legacyDir();
    const db = openDb(join(dir, "homunculus.db"));
    importLegacy(dir, db, "player");

    const players = new SqlitePlayerStore(db);
    expect(players.player("player")).toEqual({ id: "player", name: "乔" });
    expect(players.claimCode("player")).toBe("ABCD-1234");
    expect(players.deviceCount("player")).toBe(1);
    expect(new SqliteCardVault(db, "player").get("k1")).toMatchObject({
      system: "coc7",
      soul: { personaCore: { name: "林" } },
      sheet: { skills: { 侦查: 60 } },
    });
    expect(new SqliteWritingJobStore(db).get("w1")).toMatchObject({ state: "done" });

    expect(new SqliteScenarioLibrary(db).get("s1")).toMatchObject({
      version: 1,
      system: "coc7",
      ownerId: "player",
      visibility: "private",
      report: { audit: "无矛盾" },
      scenario: SCENARIO,
    });

    expect(new SqliteCampaignStore(db).get(camp)).toEqual({
      system: "coc7",
      tone: "克系恐怖",
      era: "1920 年代波士顿",
      bespokeRules: {},
    });
    expect(new SqliteCampaignStore(db).list()).toEqual([camp]);
    expect(new SqliteRosterStore(db).get(camp)).toEqual([
      { actorId: rin, kind: "human", approved: true },
    ]);
    // …and the campaign copied from the old 母本 pins its version 1.
    expect(new SqliteCampaignScenarioStore(db).status(camp)).toMatchObject({ version: 1 });
    expect(new SqliteSoulStore(db, camp).load(rin)?.personaCore.name).toBe("林");
    expect(new SqliteCardStore(db, camp).read(rin)).toMatchObject({ skills: { 侦查: 70 } });

    // A line torn by a crash is skipped; an id-only line still counts.
    expect(new SqliteRoomStore(db).load("c1/main")).toEqual({
      events: [{ id: 1, event: { kind: "error", message: "x" } }],
      lastId: 2,
    });
  });

  test("the JSON moves aside; traces stay; a second start changes nothing", () => {
    legacyDir();
    const db = openDb(join(dir, "homunculus.db"));
    importLegacy(dir, db, "player");
    new SqlitePlayerStore(db).savePlayer({ id: "player", name: "改过名" });
    importLegacy(dir, db, "player");

    for (const d of ["campaigns", "players", "devices", "scenarios", "rooms"]) {
      expect(existsSync(join(dir, d))).toBe(false);
      expect(existsSync(join(dir, LEGACY_BACKUP, d))).toBe(true);
    }
    expect(existsSync(join(dir, "traces", "c1", "run.jsonl"))).toBe(true);
    expect(new SqlitePlayerStore(db).player("player")?.name).toBe("改过名");
  });

  test("a row already in the library is not overwritten by the old JSON", () => {
    const db = openDb(join(dir, "homunculus.db"));
    new SqlitePlayerStore(db).savePlayer({ id: "player", name: "新" });
    put("players/player/profile.json", { id: "player", name: "旧" });
    importLegacy(dir, db, "player");
    expect(new SqlitePlayerStore(db).player("player")?.name).toBe("新");
  });

  test("an empty data dir imports nothing and moves nothing", () => {
    const db = openDb(join(dir, "homunculus.db"));
    importLegacy(dir, db, "player");
    expect(existsSync(join(dir, LEGACY_BACKUP))).toBe(false);
  });
});
