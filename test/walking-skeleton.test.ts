import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeNpc } from "../src/adapters/memory/fake-npc.js";
import { FakeHumanInbox } from "../src/adapters/memory/fake-human-inbox.js";
import { mapRoster } from "../src/engine/roster.js";
import { runDmToolFlow } from "../src/adapters/memory/fake-tool-flow.js";

/**
 * #17 walking skeleton — the tracer bullet for the ADR-0009 pivot.
 *
 * A fake TOOL-CALL flow drives the DM (narrate → nominate each → narrate); the
 * engine pulls up each nominated NPC (wake-gate → speak/pass) and reports back. Headless, deterministic, no network — the new FakeNpc + tool-flow
 * harness replace the old FakeAgent.
 */
const tavern = sceneId("scene:tavern");
const aidm = actorId("aidm");
const rogue = actorId("npc-rogue");
const cleric = actorId("npc-cleric");

describe("#17 DM tool-flow drives one round, engine paces the NPCs", () => {
  test("narrate → nominate each → NPC speak/pass → narrate", async () => {
    const substrate = new FakeSubstrate();
    const npc = new FakeNpc({
      "npc-rogue": [{ kind: "speak", prose: "罗格悄悄把手探向腰间的匕首。" }],
      "npc-cleric": [{ kind: "pass" }],
    });
    const referee = new Referee({
      aidmId: aidm,
      substrate,
      npcFor: () => npc,
      presentActors: [rogue, cleric],
    });

    const flow = await runDmToolFlow(referee, [
      { tool: "narrate", sceneId: tavern, prose: "夜风灌进酒馆。门口的陌生人盯着你们。" },
      { tool: "nominate", sceneId: tavern, actor: rogue },
      { tool: "nominate", sceneId: tavern, actor: cleric },
      { tool: "narrate", sceneId: tavern, prose: "陌生人见无人妄动，松开了按在剑柄上的手。" },
    ]);

    expect(flow.suspended).toBe(false); // nobody held, so the DM ran its closing narrate

    // The transcript: the passing NPC produces nothing; order is preserved.
    expect(substrate.transcript.map((p) => [p.actorId, p.prose])).toEqual([
      [aidm, "夜风灌进酒馆。门口的陌生人盯着你们。"],
      [rogue, "罗格悄悄把手探向腰间的匕首。"],
      [aidm, "陌生人见无人妄动，松开了按在剑柄上的手。"],
    ]);

    // The DM sees each beat as it happens, and who is left.
    expect(flow.receipts.map((r) => [r.kind, r.remaining])).toEqual([
      ["acted", [cleric]],
      ["passed", []],
    ]);
  });

  test("a wake-gated NPC produces no post but does not block the barrier", async () => {
    const substrate = new FakeSubstrate();
    const npc = new FakeNpc(
      {
        "npc-rogue": [{ kind: "speak", prose: "我才不该说话。" }], // scripted, but gated out
        "npc-cleric": [{ kind: "speak", prose: "牧师抬头看向钟楼。" }],
      },
      { "npc-rogue": false, "npc-cleric": true }, // wake-gate verdict
    );
    const referee = new Referee({
      aidmId: aidm,
      substrate,
      npcFor: () => npc,
      presentActors: [rogue, cleric],
    });

    const flow = await runDmToolFlow(referee, [
      { tool: "narrate", sceneId: tavern, prose: "钟楼传来钟声。" },
      { tool: "nominate", sceneId: tavern, actor: rogue },
      { tool: "nominate", sceneId: tavern, actor: cleric },
    ]);

    expect(flow.suspended).toBe(false);
    // The gated NPC's scripted line is never consumed → no post.
    expect(substrate.transcript.map((p) => [p.actorId, p.prose])).toEqual([
      [aidm, "钟楼传来钟声。"],
      [cleric, "牧师抬头看向钟楼。"],
    ]);
    expect(flow.receipts.map((r) => r.kind)).toEqual(["passed", "acted"]);
  });

  test("后手看前手: a later NPC's context contains an earlier NPC's just-made post", async () => {
    const substrate = new FakeSubstrate();
    const npc = new FakeNpc({
      "npc-rogue": [{ kind: "speak", prose: "罗格踢翻了酒桌。" }],
      "npc-cleric": [{ kind: "speak", prose: "牧师皱眉。" }],
    });
    const referee = new Referee({
      aidmId: aidm,
      substrate,
      npcFor: () => npc,
      presentActors: [rogue, cleric],
    });

    await runDmToolFlow(referee, [
      { tool: "narrate", sceneId: tavern, prose: "酒馆陷入寂静。" },
      { tool: "nominate", sceneId: tavern, actor: rogue },
      { tool: "nominate", sceneId: tavern, actor: cleric },
    ]);

    // The cleric (later) saw the rogue's (earlier) post made THIS round.
    const clericCtx = npc.seen.find((c) => c.actorId === cleric)!;
    expect(clericCtx.transcript.map((p) => p.prose)).toContain("罗格踢翻了酒桌。");
    // The rogue (earlier) did NOT see the cleric's not-yet-made post.
    const rogueCtx = npc.seen.find((c) => c.actorId === rogue)!;
    expect(rogueCtx.transcript.map((p) => p.prose)).not.toContain("牧师皱眉。");
  });

  test("a silent human holds → serializable pause, DM blocked, earlier effects kept", async () => {
    const human = actorId("human-1");
    const substrate = new FakeSubstrate();
    const npc = new FakeNpc({ "npc-rogue": [{ kind: "speak", prose: "罗格拔刀戒备。" }] });
    const referee = new Referee({
      aidmId: aidm,
      substrate,
      npcFor: () => npc,
      roster: mapRoster({ "human-1": "human", "npc-rogue": "ai" }),
      humanInbox: new FakeHumanInbox({ "human-1": undefined }), // silent
      presentActors: [rogue, human],
    });

    const flow = await runDmToolFlow(referee, [
      { tool: "narrate", sceneId: tavern, prose: "门被撞开。" },
      { tool: "nominate", sceneId: tavern, actor: rogue },
      { tool: "nominate", sceneId: tavern, actor: human },
      { tool: "narrate", sceneId: tavern, prose: "（这一句不该发生——DM 被挂起。）" },
    ]);

    expect(flow.suspended).toBe(true);
    expect(flow.executed).toBe(3); // the closing narrate never ran

    const held = flow.receipts[1];
    if (!held || held.kind !== "held") throw new Error("expected a held outcome");
    // The rogue's effect is retained even though the human went silent.
    expect(substrate.transcript.map((p) => p.prose)).toEqual(["门被撞开。", "罗格拔刀戒备。"]);
    expect(held.pause.waitingOn).toEqual([human]);
    // The pause must survive a JSON round-trip (save/restore).
    expect(JSON.parse(JSON.stringify(held.pause))).toEqual(held.pause);
  });
});
