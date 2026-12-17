import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { campaignId } from "../src/domain/ids.js";
import {
  FileCampaignScenarioStore,
  FileScenarioLibrary,
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
  migrateShelf,
} from "../src/adapters/store/file-scenario-store.js";
import { writeFileEnsuringDir } from "../src/adapters/store/layout.js";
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

const shelves: [string, () => ScenarioLibrary][] = [
  ["file", () => new FileScenarioLibrary(dir, later)],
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

test("the file shelf survives a restart", () => {
  new FileScenarioLibrary(dir).add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
  new FileScenarioLibrary(dir, later).revise("s1", { scenario: V2 });
  expect(new FileScenarioLibrary(dir).get("s1")?.version).toBe(2);
  expect(new FileScenarioLibrary(dir).get("s1", 1)?.scenario).toEqual(SCENARIO);
});

describe("a campaign keeps the version it opened with", () => {
  function setup() {
    const library = new MemoryScenarioLibrary(later);
    const store = new MemoryCampaignScenarioStore();
    const adaptedFrom: string[] = [];
    const prep = createPrepCoordinator({
      library,
      store,
      quickPrep: async () => undefined,
      adapt: async (master) => (adaptedFrom.push(master.title), master),
      announce: () => {},
      ownerOf: () => "player",
      newId: () => "x",
      now: later,
    });
    library.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO });
    return { library, store, prep, adaptedFrom };
  }

  test("a new version of the book doesn't reach a campaign already open", async () => {
    const h = setup();
    await h.prep.start(camp, { libraryId: "s1" });
    expect(h.store.status(camp)).toMatchObject({ state: "ready", from: "s1", version: 1 });
    h.library.revise("s1", { scenario: V2 });
    // Tailoring to the table starts from the campaign's version, not the latest.
    await h.prep.adapt(camp, []);
    expect(h.adaptedFrom).toEqual(["雾港账本"]);
    expect(h.store.status(camp)).toMatchObject({ version: 1 });
    expect(h.store.scenario(camp)?.title).toBe("雾港账本");
  });

  test("a campaign opened now gets the latest, or the version asked for", async () => {
    const h = setup();
    h.library.revise("s1", { scenario: V2 });
    await h.prep.start(camp, { libraryId: "s1" });
    expect(h.store.status(camp)).toMatchObject({ version: 2, title: "雾港账本（勘误版）" });
    const old = campaignId("c2");
    await h.prep.start(old, { libraryId: "s1", version: 1 });
    expect(h.store.status(old)).toMatchObject({ version: 1, title: "雾港账本" });
  });

  test("a book written for a campaign goes on its owner's private shelf", async () => {
    const library = new MemoryScenarioLibrary();
    const store = new MemoryCampaignScenarioStore();
    const prep = createPrepCoordinator({
      library,
      store,
      quickPrep: async () => SCENARIO,
      announce: () => {},
      ownerOf: () => "p7",
      newId: () => "new",
      now: later,
    });
    await prep.start(camp, { seed: { premise: "钢琴师失踪", tone: "t", desiredClimax: "c" } });
    expect(library.get("new")).toMatchObject({
      version: 1,
      system: "coc7",
      ownerId: "p7",
      visibility: "private",
      premise: "钢琴师失踪",
    });
    expect(store.status(camp)).toMatchObject({ from: "new", version: 1 });
  });
});

describe("migrating a data dir from before versions", () => {
  test("old 母本 become v1 private CoC books of the local player's; campaigns pin v1", () => {
    const old = join(dir, "scenarios", "s1");
    writeFileEnsuringDir(
      join(old, "meta.json"),
      JSON.stringify({
        id: "s1",
        title: "雾港账本",
        createdAt: "2026-12-15T00:00:00.000Z",
        mode: "full",
        premise: "会计失踪",
        report: { stages: [], notes: [], audit: "无矛盾" },
      }),
    );
    writeFileEnsuringDir(join(old, "scenario.json"), JSON.stringify(SCENARIO));
    const prep = join(dir, "campaigns", "c1", "prep.json");
    writeFileEnsuringDir(prep, JSON.stringify({ state: "ready", title: "雾港账本", from: "s1" }));

    migrateShelf(dir, "player");
    migrateShelf(dir, "player"); // a second start leaves it be

    const shelf = new FileScenarioLibrary(dir);
    expect(shelf.get("s1")).toMatchObject({
      version: 1,
      updatedAt: "2026-12-15T00:00:00.000Z",
      system: "coc7",
      ownerId: "player",
      visibility: "private",
      mode: "full",
      premise: "会计失踪",
      report: { audit: "无矛盾" },
    });
    expect(shelf.get("s1")?.scenario).toEqual(SCENARIO);
    expect(existsSync(join(old, "scenario.json"))).toBe(false);
    expect(JSON.parse(readFileSync(prep, "utf8"))).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
    expect(new FileCampaignScenarioStore(dir).status(camp)).toMatchObject({ version: 1 });
  });
});
