import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId, campaignId, type CampaignId } from "../src/domain/ids.js";
import { createSoul } from "../src/domain/soul.js";
import { MemoryScenarioLibrary } from "../src/adapters/store/file-scenario-store.js";
import { FileCardWriter } from "../src/adapters/store/file-card-store.js";
import { createCampaignInstances } from "../src/composition/campaign-instance.js";
import type { LibraryEntry } from "../src/ports/scenario-store.js";
import type { Referee } from "../src/engine/referee.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0020 #113 — one campaign, one instance: its stores, views and rules.

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-inst-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup() {
  const library = new MemoryScenarioLibrary();
  library.add(bookOf("s1", "雾港账本", { setting: { era: "1920 年代港口" } }), {
    scenario: SCENARIO,
  });
  const copied: [CampaignId, string, number][] = [];
  const live = { started: new Set<string>(), paused: new Set<string>(), rooms: [] as string[] };
  let n = 0;
  const campaigns = createCampaignInstances({
    dataDir: dir,
    library,
    copyBook: (c, b) => {
      copied.push([c, b.id, b.version]);
      campaigns.stores.scenarios.setScenario(c, b.scenario);
      campaigns.stores.scenarios.setStatus(c, {
        state: "ready",
        title: b.title,
        from: b.id,
        version: b.version,
      });
    },
    isStarted: (room) => live.started.has(room),
    isPaused: (room) => live.paused.has(room),
    rooms: () => live.rooms,
    playerName: (p) => `名-${p}`,
    newId: () => `c${++n}`,
  });
  const book = library.get("s1")!;
  return { campaigns, copied, live, book };
}

/** A referee stand-in: the instance only reads its scene membership. */
const membership = (m: Record<string, string[]>) =>
  ({ snapshot: () => ({ sceneMembership: m }) }) as unknown as Referee;

describe("opening a campaign from a book", () => {
  test("takes the book's system and setting; the opener owns it and is seated; the version is copied in", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book as LibraryEntry);
    expect(c.id).toBe(campaignId("c1"));
    expect(c.setup()).toEqual({ system: "coc7", tone: SCENARIO.tone, era: "1920 年代港口" });
    expect(c.meta()).toEqual({ ownerId: "alice", title: "雾港账本" });
    expect(c.roster()).toEqual([{ actorId: "alice", kind: "human", approved: false }]);
    expect(h.copied).toEqual([[campaignId("c1"), "s1", 1]]);
    // The same instance every time; none for a campaign that isn't there.
    expect(h.campaigns.get(campaignId("c1"))).toBe(c);
    expect(h.campaigns.get(campaignId("nope"))).toBeUndefined();
  });

  test("「我在跑的团」 are the ones a player owns or sits in", () => {
    const h = setup();
    const a = h.campaigns.open("alice", h.book);
    h.campaigns.open("bob", h.book);
    h.campaigns.stores.rosters.set(a.id, [
      ...a.roster(),
      { actorId: actorId("carol"), kind: "human", approved: false },
    ]);
    const ids = (p: string) => h.campaigns.forPlayer(p).map((c) => c.id);
    expect(ids("alice")).toEqual([campaignId("c1")]);
    expect(ids("carol")).toEqual([campaignId("c1")]);
    expect(ids("bob")).toEqual([campaignId("c2")]);
    expect(ids("dave")).toEqual([]);
  });
});

describe("the instance's rules", () => {
  test("a player is their seated card's name at the table, else their own", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    expect(c.speaker("alice").name).toBe("名-alice");
    h.campaigns.stores
      .souls(c.id)
      .save(createSoul(actorId("alice"), { name: "林默", temperament: "沉默" }));
    expect(c.speaker("alice")).toEqual({ actorId: "alice", name: "林默", kind: "human" });
  });

  test("card legality reads the setup and the owner's exceptions", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    h.campaigns.stores.exceptions.add(c.id, { item: "一把左轮" });
    expect(c.legality()).toMatchObject({
      system: "coc7",
      era: "1920 年代港口",
      exceptions: [{ item: "一把左轮" }],
    });
  });

  test("the party the adaptation reads: approved seats with a soul, only their strengths", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    h.campaigns.stores.rosters.set(c.id, [
      { actorId: actorId("alice"), kind: "human", approved: true },
      { actorId: actorId("ai:老赵"), kind: "ai", approved: true },
      { actorId: actorId("bob"), kind: "human", approved: false },
    ]);
    h.campaigns.stores
      .souls(c.id)
      .save(createSoul(actorId("alice"), { name: "林默", temperament: "沉默" }));
    new FileCardWriter(dir).write(c.id, actorId("alice"), {
      system: "coc7",
      occupation: "记者",
      skills: { 侦查: 60, 潜行: 20 },
    });
    expect(c.party()).toEqual([
      {
        actorId: "alice",
        name: "林默",
        human: true,
        temperament: "沉默",
        goals: [],
        // Only the strong skills (50+): base values would drown them.
        sheet: ["职业：记者", "擅长：侦查 60"],
      },
    ]);
  });

  test("scenes: main always; a scene with members only for them; card rooms aren't scenes", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    h.live.rooms = ["c1/main", "c1/cellar", "c1/attic", "c1/card-alice", "c2/main"];
    c.referee = membership({ cellar: ["bob"], attic: [] });
    expect(c.scenes("alice")).toEqual(["main", "attic"]);
    expect(c.scenes("bob")).toEqual(["main", "cellar", "attic"]);
    expect(c.canSee("cellar", "alice")).toBe(false);
    expect(c.canSee("main", "anyone")).toBe(true);
  });

  test("the table view, for whoever is looking", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    h.live.started.add("c1/main");
    const view = c.state("bob")!;
    expect(view).toMatchObject({
      id: "c1",
      title: "雾港账本",
      system: "coc7",
      prep: { state: "ready", from: "s1", version: 1 },
      me: "bob",
      isOwner: false,
      seated: false,
      started: true,
      paused: false,
      scenes: ["main"],
      roster: [{ actorId: "alice", name: "名-alice", kind: "human", approved: false }],
    });
    expect(c.state("alice")).toMatchObject({ isOwner: true, seated: true });
  });

  test("the whole scenario only for an owner who chose spoilers", () => {
    const h = setup();
    const c = h.campaigns.open("alice", h.book);
    expect(c.scenarioView("alice")).toBe("blind");
    h.campaigns.stores.metas.set(c.id, { ...c.meta()!, spoiler: true });
    expect(c.scenarioView("bob")).toBe("blind");
    expect(c.scenarioView("alice")).toMatchObject({ scenario: SCENARIO });
  });
});
