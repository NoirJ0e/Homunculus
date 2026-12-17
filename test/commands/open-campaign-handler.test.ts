import { describe, expect, test } from "vite-plus/test";
import { campaignId, type CampaignId } from "../../src/domain/ids.js";
import { MemoryScenarioLibrary } from "../../src/adapters/store/file-scenario-store.js";
import type { LibraryEntry } from "../../src/ports/scenario-store.js";
import { createOpenCampaignHandler } from "../../src/runtime/commands/open-campaign-handler.js";
import { SCENARIO } from "../fixtures/scenario.js";
import { bookOf } from "../fixtures/book.js";

// ADR-0020 #136 — 「用这本开团」: a campaign from a book on the invoker's shelf.

function setup() {
  const library = new MemoryScenarioLibrary();
  library.add(bookOf("mine", "雾港账本"), { scenario: SCENARIO });
  library.revise("mine", { scenario: { ...SCENARIO, title: "雾港账本 v2" } });
  library.add(bookOf("theirs", "别人的", { ownerId: "p2" }), { scenario: SCENARIO });
  library.add(bookOf("pub", "公共本", { ownerId: "p2", visibility: "public" }), {
    scenario: { ...SCENARIO, title: "公共本" },
  });
  const opened: [string, string, number][] = [];
  const went: CampaignId[] = [];
  const replies: string[] = [];
  const handler = createOpenCampaignHandler({
    library,
    open: (owner, b: LibraryEntry) => (opened.push([owner, b.id, b.version]), campaignId("new")),
    goto: (c) => void went.push(c),
    reply: async (t) => void replies.push(t),
  });
  const run = (options: Record<string, string>) =>
    handler({ name: "open-campaign", options, invokerId: "player", channelId: "lobby/player" });
  return { run, opened, went, replies };
}

describe("open-campaign", () => {
  test("opens the latest version by default, or the one picked, and goes there", async () => {
    const h = setup();
    await h.run({ book: "mine" });
    await h.run({ book: "mine", version: "1" });
    expect(h.opened).toEqual([
      ["player", "mine", 2],
      ["player", "mine", 1],
    ]);
    expect(h.went).toEqual([campaignId("new"), campaignId("new")]);
  });

  test("a public book is on everyone's shelf", async () => {
    const h = setup();
    await h.run({ book: "pub" });
    expect(h.opened).toEqual([["player", "pub", 1]]);
  });

  test("someone else's private book, a missing one or a bad version opens nothing", async () => {
    const h = setup();
    await h.run({ book: "theirs" });
    await h.run({ book: "nope" });
    await h.run({ book: "mine", version: "9" });
    await h.run({ book: "mine", version: "x" });
    await h.run({});
    expect(h.opened).toEqual([]);
    expect(h.replies).toEqual(Array(5).fill("书架上没有这本。"));
  });
});
