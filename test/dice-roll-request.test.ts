import { describe, expect, test } from "vite-plus/test";
import { diceSumText, parseDiceSum, sameNeed } from "../src/domain/dice-sum.js";
import { actorId, sceneId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeHumanInbox } from "../src/adapters/memory/fake-human-inbox.js";
import { FakeCardStore } from "../src/adapters/memory/fake-card-store.js";
import { NativeDice } from "../src/adapters/dice/native-dice.js";
import { mapRoster } from "../src/engine/roster.js";
import { checkView } from "../src/adapters/web/check-view.js";

/** #150 — plain dice the DM asks a player to roll (理智损失, 伤害), and the
 *  dice a roll takes for the page's tray. */

describe("dice sums (what call_roll accepts)", () => {
  test("reads NdM terms and a constant; merges like dice", () => {
    expect(parseDiceSum("1D6+1d4")).toEqual({
      dice: [
        { sides: 6, count: 1 },
        { sides: 4, count: 1 },
      ],
      add: 0,
    });
    expect(parseDiceSum("2D6 + d6 - 1")).toEqual({ dice: [{ sides: 6, count: 3 }], add: -1 });
    expect(diceSumText(parseDiceSum("1D6+1D3+2")!)).toBe("1D6+1D3+2");
  });

  test("refuses what isn't a plain sum: no dice, a subtracted die, a d1, too many", () => {
    for (const bad of ["3", "1D4-1D3", "1D1", "21D6", "1D101", "CC<=50", "1D4+100", ""])
      expect(parseDiceSum(bad), bad).toBeUndefined();
  });

  test("two needs are the same whatever order they're written in", () => {
    expect(sameNeed(parseDiceSum("1D4+1D6")!, parseDiceSum("1D6+1D4")!)).toBe(true);
    expect(sameNeed(parseDiceSum("1D4")!, parseDiceSum("1D4+1")!)).toBe(false);
  });
});

describe("call_roll → the actor rolls → the DM gets the total", () => {
  const player = actorId("player");
  const scene = sceneId("main");

  test("a human's roll turn resolves the plain dice: posted with its dice, the total to the DM", async () => {
    const substrate = new FakeSubstrate();
    const referee = new Referee({
      aidmId: actorId("aidm"),
      substrate,
      humanInbox: new FakeHumanInbox({ player: { kind: "roll" } }),
      // 0.5 → every die lands on its middle face.
      dice: new NativeDice(
        new FakeCardStore({ player: { system: "coc7", skills: {} } }),
        () => 0.5,
      ),
      roster: mapRoster({ player: "human" }),
      presentActors: [player],
    });
    referee.callRoll(player, "理智损失", "1D4+1");
    expect(referee.pendingCheckFor(player)).toEqual({
      actor: player,
      skill: "理智损失",
      expr: "1D4+1",
    });

    const res = await referee.nominate(scene, player);

    expect(res).toMatchObject({ kind: "rolled", for: "理智损失", total: 4 });
    expect(res.dmText).toContain("掷 理智损失：(1D4+1) ＞ 3[3]+1 ＞ 4（total=4）");
    expect(substrate.transcript.at(-1)).toMatchObject({
      prose: "理智损失：(1D4+1) ＞ 3[3]+1 ＞ 4",
      dice: [[{ sides: 4, face: "3" }]],
    });
    expect(referee.pendingCheckFor(player)).toBeUndefined();
  });

  test("the DM tool refuses dice it can't roll, and writes the rest the BCDice way", async () => {
    const referee = new Referee({ aidmId: actorId("aidm"), substrate: new FakeSubstrate() });
    const callRoll = dmTools(referee).find((t) => t.name === "call_roll")!;
    const bad = await callRoll.handler({ actor: "player", for: "伤害", dice: "1D6-1D4" }, {});
    expect(bad.isError).toBe(true);
    expect(referee.pendingCheckFor(player)).toBeUndefined();
    await callRoll.handler({ actor: "player", for: "伤害", dice: "1d4 + 1d3" }, {});
    expect(referee.pendingCheckFor(player)?.expr).toBe("1D4+1D3");
  });
});

describe("the dice a roll takes, for the page's tray", () => {
  test("a CoC check takes 1D100; a bonus or penalty die one D10 more", () => {
    const view = checkView("coc7", { actor: actorId("p"), skill: "侦查" });
    expect(view.need).toEqual({ dice: [{ sides: 100, count: 1 }], add: 0 });
    expect(view.modifiers.map((m) => [m.label, diceSumText(m.need)])).toEqual([
      ["奖励骰", "1D100+1D10"],
      ["惩罚骰", "1D100+1D10"],
    ]);
  });

  test("a D&D check takes 1D20; advantage two", () => {
    const view = checkView("dnd5e", { actor: actorId("p"), skill: "察觉" });
    expect(diceSumText(view.need)).toBe("1D20");
    expect(diceSumText(view.modifiers[0]!.need)).toBe("2D20");
  });

  test("a call_roll takes its own dice, and offers no extra dice", () => {
    const view = checkView("coc7", { actor: actorId("p"), skill: "伤害", expr: "1D3+1D4" });
    expect(view).toEqual({
      skill: "伤害",
      label: "掷骰",
      modifiers: [],
      need: parseDiceSum("1D3+1D4"),
    });
  });
});
