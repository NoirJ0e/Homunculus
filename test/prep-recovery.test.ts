import { describe, expect, test } from "vite-plus/test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { campaignId } from "../src/domain/ids.js";
import {
  FileCampaignScenarioStore,
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
} from "../src/adapters/store/file-scenario-store.js";
import { createPrepCoordinator } from "../src/runtime/prep-coordinator.js";
import { createRePrepHandler } from "../src/runtime/commands/re-prep-handler.js";
import { createStartGameHandler } from "../src/runtime/commands/start-game-handler.js";
import type { CommandEvent } from "../src/runtime/commands/command-router.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// #119 — a failed or interrupted prep is not the end of the campaign.

const camp = campaignId("c1");
const seed = { premise: "钢琴师失踪", tone: "上海克系", desiredClimax: "废船召唤" };

function coordinator(results: Array<typeof SCENARIO | undefined>) {
  const store = new MemoryCampaignScenarioStore();
  const library = new MemoryScenarioLibrary();
  const asked: string[] = [];
  let n = 0;
  const prep = createPrepCoordinator({
    library,
    store,
    quickPrep: async () => (asked.push("quick"), results[n++]),
    fullPrep: async () => {
      asked.push("full");
      const scenario = results[n++];
      return { ...(scenario && { scenario }), report: { stages: [], notes: ["真相评审超时"] } };
    },
    announce: () => {},
    ownerOf: () => "player",
    newId: () => `s${n}`,
    now: () => new Date("2026-12-16T00:00:00.000Z"),
  });
  return { store, library, prep, asked };
}

describe("retry", () => {
  test("a failed prep remembers its ask, and can try again — same mode or quick", async () => {
    const h = coordinator([undefined, undefined, SCENARIO]);
    await h.prep.start(camp, { seed, mode: "full" });
    expect(h.store.status(camp)).toMatchObject({ state: "failed", retry: { seed, mode: "full" } });

    expect(h.prep.retry(camp)).toContain("重新备团");
    await new Promise((r) => setTimeout(r, 0));
    expect(h.asked).toEqual(["full", "full"]);

    h.prep.retry(camp, { mode: "quick" });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.asked).toEqual(["full", "full", "quick"]);
    expect(h.store.status(camp)).toMatchObject({ state: "ready" });
  });

  test("only a failed prep can be retried; a library 母本 can replace it", async () => {
    const h = coordinator([undefined]);
    expect(h.prep.retry(camp)).toContain("没有失败");
    await h.prep.start(camp, { seed });
    h.library.add(bookOf("lib1", "雾港账本"), { scenario: SCENARIO });
    h.prep.retry(camp, { libraryId: "lib1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.store.status(camp)).toMatchObject({ state: "ready", from: "lib1" });
  });
});

describe("recover after a restart", () => {
  test("mid-prep → failed with its retry; mid-adaptation → back to the unadapted copy", () => {
    const h = coordinator([]);
    const other = campaignId("c2");
    h.store.setStatus(camp, { state: "prepping", mode: "full", since: "x", seed });
    h.store.setStatus(other, { state: "adapting", title: "雾港账本", from: "s1", version: 1 });
    h.prep.recover([camp, other, campaignId("c3")]);
    expect(h.store.status(camp)).toMatchObject({
      state: "failed",
      reason: "备团进行到一半时程序重启了。",
      retry: { seed, mode: "full" },
    });
    expect(h.store.status(other)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
  });
});

describe("guards", () => {
  const event: CommandEvent = { name: "x", invokerId: "p", channelId: "c1/main", options: {} };

  test("a running table can't be opened again (no re-adaptation under a live DM)", async () => {
    const said: string[] = [];
    let spawned = 0;
    let checked = 0;
    await createStartGameHandler({
      rosterStore: {
        get: () => [{ actorId: "p" as never, kind: "human", approved: true }],
        set() {},
        markApproved() {},
      },
      resolveCampaign: () => camp,
      spawnAidm: () => void spawned++,
      reply: async (t) => void said.push(t),
      scenarioNotReady: () => (checked++, undefined),
      isStarted: () => true,
    })(event);
    expect(said).toEqual(["已经开场了。"]);
    expect(spawned).toBe(0);
    expect(checked).toBe(0);
  });

  test("re-prep: refused once started; passes mode and library choice through", async () => {
    const said: string[] = [];
    const asked: unknown[] = [];
    const handler = (started: boolean) =>
      createRePrepHandler({
        resolveCampaign: () => camp,
        isStarted: () => started,
        retry: (_c, change) => (asked.push(change), "好"),
        reply: async (t) => void said.push(t),
      });
    await handler(true)(event);
    expect(said).toEqual(["已经开场了，不能重新备团。"]);
    await handler(false)({ ...event, options: { mode: "quick" } });
    await handler(false)({ ...event, options: { libraryId: "lib1", mode: "nonsense" } });
    expect(asked).toEqual([{ mode: "quick" }, { libraryId: "lib1" }]);
  });
});

test("file writes are atomic: no temp file is left behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "homunculus-atomic-"));
  try {
    const store = new FileCampaignScenarioStore(dir);
    store.setStatus(camp, { state: "failed", reason: "x" });
    store.setStatus(camp, { state: "ready", title: "t", from: "s", version: 1 });
    expect(store.status(camp)).toEqual({ state: "ready", title: "t", from: "s", version: 1 });
    const files = readdirSync(join(dir, "campaigns", "c1"));
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
