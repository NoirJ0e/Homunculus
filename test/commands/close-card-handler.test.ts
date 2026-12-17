import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId } from "../../src/domain/ids.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
} from "../../src/runtime/card-creation-session.js";
import { Dispatcher, type QueryHandle } from "../../src/runtime/dispatcher.js";
import { ruleSystem } from "../../src/rules/index.js";
import { createCloseCardHandler } from "../../src/runtime/commands/close-card-handler.js";

/**
 * #66 — closing the card panel tears the open-card session down (the Web
 * replacement for the old "thread archived" signal). Real table + real dispatcher: while
 * open, the card room's text reaches ONLY that session; after close it doesn't.
 */
describe("close-card — the card panel's explicit session teardown", () => {
  test("open: text goes only to the session; close: unbound, assistant stopped, page sent back", async () => {
    const room = "camp/card-u1";
    const table = new CardCreationSessionTable();
    const toAssistant: string[] = [];
    table.bind(
      new CardCreationSession({
        threadId: room,
        actorId: actorId("u1"),
        campaignId: campaignId("camp"),
        system: "coc7",
        deliver: (t) => void toAssistant.push(t),
        chargen: ruleSystem("coc7").chargen!.create(Math.random, "player"),
      }),
    );
    const spun: string[] = [];
    const runner = (ctx: { room: string }): QueryHandle => {
      spun.push(ctx.room);
      return { deliver: () => {} };
    };
    const dispatcher = new Dispatcher({
      runWriterQuery: runner,
      runAidmQuery: runner,
      deleteSession: () => {},
      cardSessionFor: (r) => table.get(r),
    });
    const routing = { campaign: "camp", role: "aidm" as const, scene: "card-u1" };
    const say = (prose: string) =>
      dispatcher.deliver(routing, { room, userId: "u1", turn: { kind: "prose", prose } });

    say("我想玩一个退休的灯塔看守");
    expect(toAssistant).toEqual(["我想玩一个退休的灯塔看守"]);
    expect(spun).toEqual([]);

    const closed: string[] = [];
    const left: string[] = [];
    await createCloseCardHandler({
      sessionTable: table,
      closeAssistant: (r) => void closed.push(r),
      leave: async (r) => void left.push(r),
    })({ name: "close-card", invokerId: "u1", channelId: room, options: {} });

    expect(table.get(room)).toBeUndefined();
    expect(closed).toEqual([room]);
    expect(left).toEqual([room]);
    say("还在吗");
    expect(toAssistant).toEqual(["我想玩一个退休的灯塔看守"]); // nothing new reaches it
  });
});
