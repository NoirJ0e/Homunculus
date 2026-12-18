import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { buildNpcTurnPrompt } from "../src/adapters/agent-sdk/npc-prompt.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeNpc } from "../src/adapters/memory/fake-npc.js";
import { FakeHumanInbox } from "../src/adapters/memory/fake-human-inbox.js";
import { mapRoster } from "../src/engine/roster.js";

/** #160 — the DM's direction for a nominated AI character: theirs alone,
 *  never on the record (the public cue is in-fiction only). */

const scene = sceneId("main");
const aidm = actorId("aidm");
const butler = actorId("butler");
const player = actorId("player");
const DIRECTION = "你被吓住了，只交出账本的事；教团和灯塔守住。";

describe("nominate's direction", () => {
  test("reaches only the nominated AI character's turn — not the record", async () => {
    const substrate = new FakeSubstrate();
    const npc = new FakeNpc({ butler: [{ kind: "speak", prose: "账、账本……" }] });
    const referee = new Referee({
      aidmId: aidm,
      substrate,
      npcFor: () => npc,
      presentActors: [butler],
    });
    const nominate = dmTools(referee).find((t) => t.name === "nominate")!;

    await nominate.handler(
      { sceneId: "main", actor: "butler", desc: "刀尖顶着沈管家的喉咙。", direction: DIRECTION },
      {},
    );

    expect(npc.seen[0]?.direction).toBe(DIRECTION);
    expect(substrate.transcript.map((p) => p.prose)).toEqual([
      "刀尖顶着沈管家的喉咙。",
      "账、账本……",
    ]);
  });

  test("is used once: the next beat has none", async () => {
    const npc = new FakeNpc({
      butler: [
        { kind: "speak", prose: "账本。" },
        { kind: "speak", prose: "……" },
      ],
    });
    const referee = new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      npcFor: () => npc,
      presentActors: [butler],
    });
    await referee.nominate(scene, butler, undefined, DIRECTION);
    await referee.nominate(scene, butler);
    expect(npc.seen.map((c) => c.direction)).toEqual([DIRECTION, undefined]);
  });

  test("a refused nomination keeps no stale direction", async () => {
    const npc = new FakeNpc({
      butler: [
        { kind: "speak", prose: "账本。" },
        { kind: "speak", prose: "……" },
      ],
    });
    const referee = new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      npcFor: () => npc,
      presentActors: [butler, player],
      roster: mapRoster({ player: "human" }),
      humanInbox: new FakeHumanInbox({ player: { kind: "pass" } }),
    });
    await referee.nominate(scene, butler);
    // Already acted this round: refused — its direction must not wait for later.
    expect((await referee.nominate(scene, butler, undefined, DIRECTION)).kind).toBe("rejected");
    await referee.nominate(scene, player);
    await referee.nominate(scene, butler);
    expect(npc.seen.map((c) => c.direction)).toEqual([undefined, undefined]);
  });

  test("a human's nomination doesn't pass it on, and the receipt says so", async () => {
    const referee = new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      humanInbox: new FakeHumanInbox({ player: { kind: "pass" } }),
      roster: mapRoster({ player: "human" }),
      presentActors: [player],
    });
    const res = await referee.nominate(scene, player, "你怎么做？", DIRECTION);
    expect(res.dmText).toContain("没有转达");
  });

  test("the character's prompt has it as the DM's, apart from what others said", () => {
    const prompt = buildNpcTurnPrompt({ transcript: [], direction: DIRECTION });
    expect(prompt).toContain("## 主持人给你的这一拍（只有你看得见）");
    expect(prompt).toContain(DIRECTION);
    expect(prompt).not.toContain("刚刚有人对你说的话");
  });
});
