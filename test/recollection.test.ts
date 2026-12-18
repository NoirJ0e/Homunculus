import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { checkDream, type RecollectionEntry } from "../src/domain/recollection.js";
import { Referee, type RefereeDeps } from "../src/engine/referee.js";
import { mapRoster } from "../src/engine/roster.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeNpc } from "../src/adapters/memory/fake-npc.js";

const tavern = sceneId("scene:tavern");
const aidm = actorId("aidm");
const ally = actorId("ai-ally");

const entry = (cites: number[], text = "我看见了。"): RecollectionEntry => ({
  kind: "memory",
  text,
  cites,
});

describe("#152 回忆 — only what cites posts they witnessed is kept (ADR-0023)", () => {
  test("an entry citing witnessed posts is accepted", () => {
    const r = checkDream([entry([0, 2])], new Set([0, 1, 2]));
    expect(r.accepted).toHaveLength(1);
    expect(r.rejected).toEqual([]);
  });

  test("an entry with no cite is refused", () => {
    const r = checkDream([entry([])], new Set([0]));
    expect(r.rejected.map((x) => x.reason)).toEqual(["no-cite"]);
  });

  test("an entry citing a post they didn't witness is refused", () => {
    const r = checkDream([entry([0, 5])], new Set([0]));
    expect(r.rejected.map((x) => x.reason)).toEqual(["not-witnessed"]);
  });
});

describe("#152 the engine hands a character its recollection, and only the raw record after it", () => {
  const table = (npc: FakeNpc, recollectionOf: RefereeDeps["recollectionOf"]) =>
    new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      scenes: { [tavern]: [ally] },
      roster: mapRoster({ [ally]: "ai" }),
      npcFor: () => npc,
      presentActors: [ally],
      ...(recollectionOf && { recollectionOf }),
    });

  test("witnessed() lists what they saw from a seq on, with each post's seq", async () => {
    const referee = table(new FakeNpc({}), undefined);
    await referee.narrate(tavern, "一");
    await referee.narrate(tavern, "二");
    await referee.narrate(tavern, "三");
    expect(referee.witnessed(ally, 1).map((w) => [w.seq, w.post.prose])).toEqual([
      [1, "二"],
      [2, "三"],
    ]);
    expect(referee.logLength()).toBe(3);
  });

  test("with a recollection, the turn carries it and the transcript starts at its cursor", async () => {
    const npc = new FakeNpc({ [ally]: [{ kind: "pass" }] });
    const recollection = { entries: [entry([0], "酒馆老板在撒谎。")], cursor: 2 };
    const referee = table(npc, (a) => (a === ally ? recollection : undefined));
    await referee.narrate(tavern, "一");
    await referee.narrate(tavern, "二");
    await referee.narrate(tavern, "三");
    await referee.nominate(tavern, ally);

    const ctx = npc.seen[0]!;
    expect(ctx.recollection).toEqual(recollection);
    expect(ctx.transcript.map((p) => p.prose)).toEqual(["三"]);
  });

  test("without a recollection, the transcript is everything they witnessed", async () => {
    const npc = new FakeNpc({ [ally]: [{ kind: "pass" }] });
    const referee = table(npc, () => undefined);
    await referee.narrate(tavern, "一");
    await referee.nominate(tavern, ally);
    expect(npc.seen[0]!.transcript.map((p) => p.prose)).toEqual(["一"]);
    expect(npc.seen[0]!.recollection).toBeUndefined();
  });
});
