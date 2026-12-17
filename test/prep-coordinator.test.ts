import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { campaignId } from "../src/domain/ids.js";
import {
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
} from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteCampaignScenarioStore } from "../src/adapters/store/sqlite/campaign-stores.js";
import { SqliteScenarioLibrary } from "../src/adapters/store/sqlite/shelf.js";
import { createPrepCoordinator } from "../src/runtime/prep-coordinator.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0017 / ADR-0020 — a campaign gets its scenario: the book it was opened from.

const camp = campaignId("c1");

describe("the library", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-scn-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const reopen = () => openDb(join(dir, "homunculus.db"));

  test("the library and a campaign's copy survive a restart", () => {
    new SqliteScenarioLibrary(reopen()).add(bookOf("s1", "雾港账本", { premise: "会计失踪" }), {
      scenario: SCENARIO,
    });
    const store = new SqliteCampaignScenarioStore(reopen());
    store.setScenario(camp, SCENARIO);
    store.setStatus(camp, { state: "ready", title: "雾港账本", from: "s1", version: 1 });

    expect(new SqliteScenarioLibrary(reopen()).list().map((e) => e.id)).toEqual(["s1"]);
    expect(new SqliteScenarioLibrary(reopen()).get("s1")?.scenario).toEqual(SCENARIO);
    const again = new SqliteCampaignScenarioStore(reopen());
    expect(again.scenario(camp)).toEqual(SCENARIO);
    expect(again.status(camp)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
  });
});

function coordinator() {
  const library = new MemoryScenarioLibrary();
  const store = new MemoryCampaignScenarioStore();
  const told: string[] = [];
  const prep = createPrepCoordinator({
    library,
    store,
    announce: (_c, t) => void told.push(t),
  });
  return { library, store, told, prep };
}

describe("prep coordinator", () => {
  test("a library 母本 is copied in at once", () => {
    const h = coordinator();
    h.library.add(bookOf("old", "旧本"), { scenario: { ...SCENARIO, title: "旧本" } });
    h.prep.start(camp, { libraryId: "old" });
    expect(h.store.status(camp)).toEqual({
      state: "ready",
      title: "旧本",
      from: "old",
      version: 1,
    });
    expect(h.store.scenario(camp)).toEqual({ ...SCENARIO, title: "旧本" });
    expect(h.told).toEqual(["📜 团本已就绪：《旧本》（来自书架）。"]);
  });

  test("a book that isn't on the shelf is a failure", () => {
    const h = coordinator();
    h.prep.start(camp, { libraryId: "missing" });
    expect(h.store.status(camp)).toEqual({
      state: "failed",
      reason: "书架上没有「missing」。",
    });
    expect(h.store.scenario(camp)).toBeUndefined();
  });
});
