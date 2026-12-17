import { describe, expect, test } from "vite-plus/test";
import { campaignId } from "../src/domain/ids.js";
import {
  MemoryCampaignScenarioStore,
  MemoryScenarioLibrary,
} from "../src/adapters/store/memory.js";
import type { PrepStatus } from "../src/ports/scenario-store.js";
import { createPrepCoordinator } from "../src/runtime/prep-coordinator.js";
import { createStartGameHandler } from "../src/runtime/commands/start-game-handler.js";
import type { CommandEvent } from "../src/runtime/commands/command-router.js";

// #119 — a restart settles what was in flight.

const camp = campaignId("c1");

describe("recover after a restart", () => {
  test("mid-adaptation → back to the unadapted copy; a legacy mid-prep → failed", () => {
    const store = new MemoryCampaignScenarioStore();
    const prep = createPrepCoordinator({
      library: new MemoryScenarioLibrary(),
      store,
      announce: () => {},
    });
    const other = campaignId("c2");
    // From before ADR-0020: a campaign writing its own book.
    store.setStatus(camp, { state: "prepping", mode: "full", since: "x" } as unknown as PrepStatus);
    store.setStatus(other, { state: "adapting", title: "雾港账本", from: "s1", version: 1 });
    prep.recover([camp, other, campaignId("c3")]);
    expect(store.status(camp)).toEqual({
      state: "failed",
      reason: "备团进行到一半时程序重启了。",
    });
    expect(store.status(other)).toEqual({
      state: "ready",
      title: "雾港账本",
      from: "s1",
      version: 1,
    });
    expect(store.status(campaignId("c3"))).toBeUndefined();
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
});
