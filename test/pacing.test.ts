import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { pauseFrom } from "../src/engine/pacing.js";

const h1 = actorId("human-1");
const h2 = actorId("human-2");
const n1 = actorId("npc-1");

describe("pacing — a held beat is the save state (ADR-0003)", () => {
  test("pauseFrom records who resolved and who the beat still waits on", () => {
    const pause = pauseFrom(
      sceneId("main"),
      actorId("aidm"),
      [h1, h2, n1],
      new Map([
        [h1, "acted"],
        [h2, "silent"],
        [n1, "passed"],
      ] as const),
    );
    expect(pause.acted).toEqual([h1, n1]);
    expect(pause.waitingOn).toEqual([h2]);
    expect(JSON.parse(JSON.stringify(pause))).toEqual(pause);
  });
});
