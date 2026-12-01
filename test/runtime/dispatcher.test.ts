import { describe, expect, test } from "vite-plus/test";
import {
  Dispatcher,
  type QueryHandle,
  type QueryRunnerContext,
  type RoomMessage,
  type Routing,
} from "../../src/runtime/dispatcher.js";

const msg = (room: string, prose = "我想跑《凡达林的矿坑》"): RoomMessage => ({
  room,
  userId: "user-1",
  turn: { kind: "prose", prose },
});

const proseOf = (m: RoomMessage) => (m.turn.kind === "prose" ? m.turn.prose : m.turn.kind);

/** Records every spin-up + every message delivered to its slot. */
class RecordingRunner {
  readonly spinUps: QueryRunnerContext[] = [];
  readonly delivered: RoomMessage[] = [];
  run = (ctx: QueryRunnerContext): QueryHandle => {
    this.spinUps.push(ctx);
    return { deliver: (m) => void this.delivered.push(m) };
  };
}

function makeHarness(cardSessions: Map<string, string[]> = new Map()) {
  const concierge = new RecordingRunner();
  const aidm = new RecordingRunner();
  const card = new RecordingRunner();
  const deleted: string[] = [];
  const dispatcher = new Dispatcher({
    runConciergeQuery: concierge.run,
    runAidmQuery: aidm.run,
    runCardCreationQuery: card.run,
    deleteSession: (room) => void deleted.push(room),
    cardSessionFor: (room) => {
      const sink = cardSessions.get(room);
      return sink ? { deliver: (text) => void sink.push(text) } : undefined;
    },
  });
  return { concierge, aidm, card, deleted, dispatcher };
}

const lobby: Routing = { campaign: "root", role: "concierge" };
const tavern: Routing = { campaign: "mine-01", role: "aidm", scene: "tavern" };

describe("Dispatcher — room → role → query with on-demand lifecycle", () => {
  test("a concierge room spins up exactly once; later messages go to its slot", () => {
    const h = makeHarness();
    h.dispatcher.deliver(lobby, msg("lobby", "一"));
    h.dispatcher.deliver(lobby, msg("lobby", "二"));
    expect(h.concierge.spinUps).toHaveLength(1);
    expect(proseOf(h.concierge.spinUps[0]!.firstMessage!)).toBe("一");
    expect(h.concierge.delivered.map(proseOf)).toEqual(["二"]);
  });

  test("#33 OPEN GATE: a plain message in an aidm room does NOT spawn the AIDM", () => {
    const h = makeHarness();
    h.dispatcher.deliver(tavern, msg("mine-01/tavern"));
    h.dispatcher.deliver(tavern, msg("mine-01/tavern"));
    expect(h.aidm.spinUps).toHaveLength(0);
  });

  test("#33 after startAidm, messages route to the running AIDM; start is idempotent", () => {
    const h = makeHarness();
    h.dispatcher.startAidm("mine-01/tavern", tavern);
    h.dispatcher.startAidm("mine-01/tavern", tavern);
    expect(h.aidm.spinUps).toHaveLength(1);
    expect(h.aidm.spinUps[0]).toEqual({ room: "mine-01/tavern", routing: tavern });

    h.dispatcher.deliver(tavern, msg("mine-01/tavern", "我推门"));
    h.dispatcher.deliver(tavern, { room: "mine-01/tavern", userId: "u", turn: { kind: "pass" } });
    expect(h.aidm.delivered.map(proseOf)).toEqual(["我推门", "pass"]);
  });

  test("close tears the query down; a later message spins up afresh", () => {
    const h = makeHarness();
    const cardRoom: Routing = { campaign: "mine-01", role: "cardcreation" };
    h.dispatcher.deliver(cardRoom, msg("mine-01/card/u1"));
    h.dispatcher.close("mine-01/card/u1");
    expect(h.deleted).toEqual(["mine-01/card/u1"]);

    h.dispatcher.deliver(cardRoom, msg("mine-01/card/u1"));
    expect(h.card.spinUps).toHaveLength(2);
    expect(h.card.delivered).toHaveLength(0);
  });

  test("closing a room with no live query is a no-op", () => {
    const h = makeHarness();
    h.dispatcher.close("never-seen");
    expect(h.deleted).toEqual([]);
  });
});

describe("#34 Dispatcher — a room bound to an open-card session short-circuits routing", () => {
  test("its prose goes to that session, never to a role runner", () => {
    const alice: string[] = [];
    const h = makeHarness(new Map([["mine-01/card/alice", alice]]));
    h.dispatcher.deliver(tavern, msg("mine-01/card/alice", "我是个图书管理员"));
    expect(alice).toEqual(["我是个图书管理员"]);
    expect(h.aidm.spinUps).toHaveLength(0);
    expect(h.card.spinUps).toHaveLength(0);
  });

  test("one player's text never crosses into another player's session", () => {
    const alice: string[] = [];
    const bob: string[] = [];
    const h = makeHarness(
      new Map([
        ["c/card/alice", alice],
        ["c/card/bob", bob],
      ]),
    );
    h.dispatcher.deliver(lobby, msg("c/card/alice", "alice 的话"));
    h.dispatcher.deliver(lobby, msg("c/card/bob", "bob 的话"));
    expect(alice).toEqual(["alice 的话"]);
    expect(bob).toEqual(["bob 的话"]);
  });

  test("an unbound room falls through to normal routing", () => {
    const h = makeHarness(new Map());
    h.dispatcher.deliver(lobby, msg("lobby"));
    expect(h.concierge.spinUps).toHaveLength(1);
  });
});
