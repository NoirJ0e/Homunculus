import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { campaignId } from "../src/domain/ids.js";
import {
  FileCampaignScenarioStore,
  FileScenarioLibrary,
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
} from "../src/adapters/store/file-scenario-store.js";
import { createPrepCoordinator } from "../src/runtime/prep-coordinator.js";
import { genesisTools } from "../src/adapters/agent-sdk/genesis-mcp.js";
import { buildConciergePrompt } from "../src/adapters/agent-sdk/concierge-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0017 / #93 — a campaign gets its scenario: a library 母本, or a new one.

const camp = campaignId("c1");
const seed = { premise: "钢琴师失踪", tone: "上海克系", desiredClimax: "废船召唤" };

describe("file stores", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-scn-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("the library and a campaign's copy survive a restart", () => {
    new FileScenarioLibrary(dir).add(bookOf("s1", "雾港账本", { premise: "会计失踪" }), {
      scenario: SCENARIO,
    });
    const store = new FileCampaignScenarioStore(dir);
    store.setScenario(camp, SCENARIO);
    store.setStatus(camp, { state: "ready", title: "雾港账本", from: "s1", version: 1 });

    expect(new FileScenarioLibrary(dir).list().map((e) => e.id)).toEqual(["s1"]);
    expect(new FileScenarioLibrary(dir).get("s1")?.scenario).toEqual(SCENARIO);
    const again = new FileCampaignScenarioStore(dir);
    expect(again.scenario(camp)).toEqual(SCENARIO);
    expect(again.status(camp)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
    expect(new FileScenarioLibrary(join(dir, "none")).list()).toEqual([]);
  });
});

function coordinator(quickPrep: () => Promise<typeof SCENARIO | undefined>) {
  const library = new MemoryScenarioLibrary();
  const store = new MemoryCampaignScenarioStore();
  const told: string[] = [];
  const prep = createPrepCoordinator({
    library,
    store,
    quickPrep,
    announce: (_c, t) => void told.push(t),
    ownerOf: () => "player",
    newId: () => "s1",
    now: () => new Date("2026-12-15T00:00:00.000Z"),
  });
  return { library, store, told, prep };
}

describe("prep coordinator", () => {
  test("a fresh prep: prepping, then saved to the library and copied in", async () => {
    let release!: (s: typeof SCENARIO) => void;
    const h = coordinator(() => new Promise((r) => (release = r)));
    const done = h.prep.start(camp, { seed });
    expect(h.store.status(camp)).toMatchObject({ state: "prepping", mode: "quick" });
    expect(h.told[0]).toContain("正在备团");
    release(SCENARIO);
    await done;
    expect(h.library.get("s1")).toMatchObject({
      title: "雾港账本",
      mode: "quick",
      premise: "钢琴师失踪",
    });
    expect(h.store.scenario(camp)).toEqual(SCENARIO);
    expect(h.store.status(camp)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
    expect(h.told[1]).toBe("📜 备团完成：《雾港账本》，已存进母本库。");
  });

  test("a library 母本 is copied in at once", async () => {
    const h = coordinator(async () => undefined);
    h.library.add(bookOf("old", "旧本"), { scenario: { ...SCENARIO, title: "旧本" } });
    await h.prep.start(camp, { libraryId: "old" });
    expect(h.store.status(camp)).toEqual({
      state: "ready",
      title: "旧本",
      from: "old",
      version: 1,
    });
    expect(h.told).toEqual(["📜 团本已就绪：《旧本》（来自母本库）。"]);
  });

  test("a prep that never passes the checker, or throws, is a failure the table hears about", async () => {
    const h = coordinator(async () => undefined);
    await h.prep.start(camp, { seed });
    expect(h.store.status(camp)).toMatchObject({ state: "failed" });
    expect(h.told.at(-1)).toContain("备团失败");
    const boom = coordinator(async () => {
      throw new Error("x");
    });
    await boom.prep.start(camp, { seed });
    expect(boom.store.status(camp)).toMatchObject({ state: "failed" });
    await boom.prep.start(camp, { libraryId: "missing" });
    expect(boom.store.status(camp)).toMatchObject({
      state: "failed",
      reason: "母本库里没有「missing」。",
    });
  });
});

describe("the concierge's side", () => {
  test("list_scenarios shows title + premise; genesis passes the choice on", async () => {
    const created: unknown[] = [];
    const tools = genesisTools(
      { get: () => undefined, set: () => {}, list: () => [] } as never,
      (_id, s, choice, spoiler) => void created.push([s.premise, choice, spoiler]),
      () => [{ id: "old", title: "旧本", premise: "会计失踪" }],
    );
    const call = (name: string, args: unknown = {}) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined as never);
    const listed = await call("list_scenarios", { system: "coc7" });
    expect(JSON.stringify(listed)).toContain("old：《旧本》—— 会计失踪");
    const base = { ...seed, minLevel: 1, maxLevel: 1, system: "coc7" };
    await call("genesis_campaign", base);
    await call("genesis_campaign", { ...base, scenarioId: "old" });
    await call("genesis_campaign", { ...base, prepMode: "full", spoiler: true });
    expect(created).toEqual([
      ["钢琴师失踪", { fresh: true, mode: "quick" }, false],
      ["钢琴师失踪", { libraryId: "old" }, false],
      ["钢琴师失踪", { fresh: true, mode: "full" }, true],
    ]);
  });

  test("the concierge asks only when the library has something", () => {
    const p = buildConciergePrompt();
    expect(p).toContain("list_scenarios");
    expect(p).toContain("库是空的就直接新做");
  });
});

describe("#99 full prep through the coordinator", () => {
  test("runs the relay, shows each stage on the campaign, files it as a full 母本", async () => {
    const library = new MemoryScenarioLibrary();
    const store = new MemoryCampaignScenarioStore();
    const stages: unknown[] = [];
    const told: string[] = [];
    const prep = createPrepCoordinator({
      library,
      store,
      quickPrep: async () => undefined,
      fullPrep: async (_seed, onStage) => {
        onStage("线索设计", 4, 8);
        stages.push(store.status(camp));
        return {
          scenario: SCENARIO,
          report: { stages: [{ label: "主编统稿", seconds: 60 }], notes: [], audit: "无矛盾" },
        };
      },
      announce: (_c, t) => void told.push(t),
      ownerOf: () => "player",
      newId: () => "s9",
      now: () => new Date("2026-12-15T00:00:00.000Z"),
    });
    await prep.start(camp, { seed, mode: "full" });
    expect(stages).toEqual([
      {
        state: "prepping",
        mode: "full",
        since: "2026-12-15T00:00:00.000Z",
        stage: "线索设计 4/8",
        seed,
      },
    ]);
    expect(told[0]).toContain("正在完整备团");
    expect(library.get("s9")?.mode).toBe("full");
    // #121 — the report is filed with the 母本.
    expect(library.get("s9")?.report).toMatchObject({ audit: "无矛盾" });
    expect(store.status(camp)).toMatchObject({ state: "ready" });
  });
});
