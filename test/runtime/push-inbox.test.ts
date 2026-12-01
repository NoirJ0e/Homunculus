import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../../src/domain/ids.js";
import type { ActorId } from "../../src/domain/ids.js";
import { PushInbox } from "../../src/runtime/push-inbox.js";

const scene = sceneId("scene-tavern");
const human = actorId("player");

const settled = async (p: Promise<unknown>) => {
  let done = false;
  void p.then(() => (done = true));
  await Promise.resolve();
  return done;
};

describe("PushInbox — the substrate-fed HumanInboxPort", () => {
  test("deliver-then-poll returns the buffered turn", async () => {
    const inbox = new PushInbox();
    inbox.deliverTurn({ kind: "prose", prose: "我推开门。" });
    expect(await inbox.poll(human, scene)).toEqual({ kind: "prose", prose: "我推开门。" });
  });

  test("poll-then-deliver resolves the pending poll (the ADR-0003 hold)", async () => {
    const inbox = new PushInbox();
    const pending = inbox.poll(human, scene);
    expect(await settled(pending)).toBe(false);
    inbox.deliverTurn({ kind: "roll", advantage: "advantage" });
    expect(await pending).toEqual({ kind: "roll", advantage: "advantage" });
  });

  test("turns buffer in order", async () => {
    const inbox = new PushInbox();
    inbox.deliverTurn({ kind: "prose", prose: "一" });
    inbox.deliverTurn({ kind: "pass" });
    expect(await inbox.poll(human, scene)).toEqual({ kind: "prose", prose: "一" });
    expect(await inbox.poll(human, scene)).toEqual({ kind: "pass" });
  });

  test("onAwaiting fires on a blocking poll and clears when answered — not for a buffered turn", async () => {
    const seen: Array<ActorId | undefined> = [];
    const inbox = new PushInbox((a) => seen.push(a));
    inbox.deliverTurn({ kind: "pass" });
    await inbox.poll(human, scene); // answered from the buffer: no wait signalled
    expect(seen).toEqual([]);

    const pending = inbox.poll(human, scene);
    expect(seen).toEqual([human]);
    inbox.deliverTurn({ kind: "pass" });
    await pending;
    expect(seen).toEqual([human, undefined]);
  });

  test("#68 the wait and its clear name the scene the engine polls in", async () => {
    const seen: Array<[ActorId | undefined, string]> = [];
    const inbox = new PushInbox((a, sc) => seen.push([a, sc]));
    const cellar = sceneId("cellar");
    const pending = inbox.poll(human, cellar);
    inbox.deliverTurn({ kind: "pass" });
    await pending;
    expect(seen).toEqual([
      [human, cellar],
      [undefined, cellar],
    ]);
  });
});
