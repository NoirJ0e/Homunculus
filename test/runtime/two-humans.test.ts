import { expect, test } from "vite-plus/test";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import { PushInbox } from "../../src/runtime/push-inbox.js";
import { assembleTable } from "../../src/composition/table-assembly.js";

// #115 — two humans at one table: each has their own wait, and both are seated.

const MAIN = sceneId("main");
const A = actorId("alice");
const B = actorId("bob");

test("a turn answers only its sender's wait; another's waits for them", async () => {
  const inbox = new PushInbox();
  inbox.deliverTurn({ kind: "prose", prose: "鲍勃抢先说话" }, B); // early, kept for Bob
  const alice = inbox.poll(A, MAIN);
  inbox.deliverTurn({ kind: "prose", prose: "爱丽丝的话" }, A);
  expect(await alice).toEqual({ kind: "prose", prose: "爱丽丝的话" });
  expect(await inbox.poll(B, MAIN)).toEqual({ kind: "prose", prose: "鲍勃抢先说话" });
});

test("a turn with no sender goes to whoever is waiting (single seat)", async () => {
  const inbox = new PushInbox();
  const p = inbox.poll(A, MAIN);
  inbox.deliverTurn({ kind: "pass" });
  expect(await p).toEqual({ kind: "pass" });
});

test("every human on the roster is seated, named, and waited on", async () => {
  const waits: Array<string | undefined> = [];
  const t = assembleTable({
    scene: MAIN,
    campaign: campaignId("c"),
    rosterStore: {
      get: () => [
        { actorId: A, kind: "human", approved: true },
        { actorId: B, kind: "human", approved: true },
      ],
      set() {},
      markApproved() {},
    },
    soulStore: { load: () => undefined, save() {} },
    makeSubstrate: () => ({ emit: async () => {} }),
    generate: async () => "",
    onAwaiting: (a) => void waits.push(a),
  });
  expect(t.systemPrompt).toContain("`alice`");
  expect(t.systemPrompt).toContain("`bob`");
  // Bob is nominated → the table waits on Bob, and Alice's line doesn't free it.
  const r = t.referee.nominate(MAIN, B);
  await new Promise((x) => setTimeout(x, 0));
  t.inbox.deliverTurn({ kind: "prose", prose: "不是我" }, A);
  t.inbox.deliverTurn({ kind: "prose", prose: "我开门" }, B);
  expect(await r).toMatchObject({ kind: "acted", actor: B, prose: "我开门" });
  expect(waits).toEqual([B, undefined]);
});
