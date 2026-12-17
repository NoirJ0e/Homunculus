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
import { SqliteScenarioLibrary } from "../src/adapters/store/sqlite/shelf.js";
import type { ScenarioLibrary } from "../src/ports/scenario-store.js";
import { createPrepCoordinator } from "../src/runtime/prep-coordinator.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0020 #135 — 母本 have versions; a campaign keeps the one it opened with.

const camp = campaignId("c1");
const V2 = { ...SCENARIO, title: "雾港账本（勘误版）" };
const later = () => new Date("2026-12-20T00:00:00.000Z");

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-shelf-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
/** A fresh connection to the test's library file — what a restart sees. */
const reopen = () => openDb(join(dir, "homunculus.db"));

const shelves: [string, () => ScenarioLibrary][] = [
  ["sqlite", () => new SqliteScenarioLibrary(reopen(), later)],
  ["memory", () => new MemoryScenarioLibrary(later)],
];

describe.each(shelves)("the shelf (%s)", (_kind, make) => {
  test("a revision is a new version; the earlier one stays readable", () => {
    const shelf = make();
    shelf.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
    const v2 = shelf.revise("s1", { scenario: V2, note: "勘误" });
    expect(v2).toMatchObject({ version: 2, updatedAt: "2026-12-20T00:00:00.000Z", note: "勘误" });
    expect(shelf.get("s1")).toMatchObject({ version: 2, title: "雾港账本（勘误版）" });
    expect(shelf.get("s1", 1)?.scenario).toEqual(SCENARIO);
    expect(shelf.get("s1", 3)).toBeUndefined();
    expect(shelf.versions("s1")).toEqual([
      { version: 1, updatedAt: "2026-12-15T00:00:00.000Z" },
      { version: 2, updatedAt: "2026-12-20T00:00:00.000Z", note: "勘误" },
    ]);
  });

  test("a viewer sees public books and their own private ones", () => {
    const shelf = make();
    shelf.add(bookOf("mine", "我的"), { scenario: SCENARIO });
    shelf.add(bookOf("theirs", "别人的", { ownerId: "p2" }), { scenario: SCENARIO });
    shelf.add(bookOf("pub", "公共", { ownerId: "p2", visibility: "public" }), {
      scenario: SCENARIO,
    });
    const ids = (viewer?: string) =>
      shelf
        .list(viewer)
        .map((e) => e.id)
        .sort();
    expect(ids("player")).toEqual(["mine", "pub"]);
    expect(ids("p2")).toEqual(["pub", "theirs"]);
    expect(ids()).toEqual(["mine", "pub", "theirs"]);
  });
});

test("the shelf survives a restart", () => {
  new SqliteScenarioLibrary(reopen()).add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
  new SqliteScenarioLibrary(reopen(), later).revise("s1", { scenario: V2 });
  expect(new SqliteScenarioLibrary(reopen()).get("s1")?.version).toBe(2);
  expect(new SqliteScenarioLibrary(reopen()).get("s1", 1)?.scenario).toEqual(SCENARIO);
});

describe("a campaign keeps the version it opened with", () => {
  function setup() {
    const library = new MemoryScenarioLibrary(later);
    const store = new MemoryCampaignScenarioStore();
    const adaptedFrom: string[] = [];
    const prep = createPrepCoordinator({
      library,
      store,
      adapt: async (master) => (adaptedFrom.push(master.title), master),
      announce: () => {},
    });
    library.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
    return { library, store, prep, adaptedFrom };
  }

  test("a new version of the book doesn't reach a campaign already open", async () => {
    const h = setup();
    h.prep.start(camp, { libraryId: "s1" });
    expect(h.store.status(camp)).toMatchObject({ state: "ready", from: "s1", version: 1 });
    h.library.revise("s1", { scenario: V2 });
    // Tailoring to the table starts from the campaign's version, not the latest.
    await h.prep.adapt(camp, []);
    expect(h.adaptedFrom).toEqual(["雾港账本"]);
    expect(h.store.status(camp)).toMatchObject({ version: 1 });
    expect(h.store.scenario(camp)?.title).toBe("雾港账本");
  });

  test("a campaign opened now gets the latest, or the version asked for", () => {
    const h = setup();
    h.library.revise("s1", { scenario: V2 });
    h.prep.start(camp, { libraryId: "s1" });
    expect(h.store.status(camp)).toMatchObject({ version: 2, title: "雾港账本（勘误版）" });
    const old = campaignId("c2");
    h.prep.start(old, { libraryId: "s1", version: 1 });
    expect(h.store.status(old)).toMatchObject({ version: 1, title: "雾港账本" });
  });
});
