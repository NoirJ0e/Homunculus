import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { mapRoster } from "../src/engine/roster.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { FakeNpc } from "../src/adapters/memory/fake-npc.js";
import { ruleSystem } from "../src/rules/index.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import type { CharacterSheet } from "../src/ports/card-store.js";
import type { DicePort, RollRequest } from "../src/ports/dice.js";

const scene = sceneId("main");
const aidm = actorId("aidm");
const zhao = actorId("ai-zhao");
const zhou = actorId("ai-zhou");

// 体质 60 + 体型 60 → 12 HP each.
const sheet: CharacterSheet = { system: "coc7", skills: {}, attributes: { 体质: 60, 体型: 60 } };

/** Dice that land where the test says: plain sums, and checks pass or fail. */
function dice(o: { sum?: number; success?: boolean } = {}): DicePort {
  return {
    roll: async (r: RollRequest) => ({
      actorId: r.actorId,
      skill: r.skill,
      total: o.success ? 10 : 90,
      success: o.success ?? false,
      tier: o.success ? "success" : "fail",
      detail: `${r.skill} ${o.success ? "成功" : "失败"}`,
    }),
    rollDice: async () => ({ total: o.sum ?? 0, detail: `→ ${o.sum ?? 0}`, dice: [] }),
  } as DicePort;
}

function table(o: { sum?: number; success?: boolean } = {}) {
  const dead: string[] = [];
  const npc = new FakeNpc({
    [zhao]: [{ kind: "roll" }, { kind: "roll" }],
    [zhou]: [{ kind: "roll" }],
  });
  const referee = new Referee({
    aidmId: aidm,
    substrate: new FakeSubstrate(),
    roster: mapRoster({ [zhao]: "ai", [zhou]: "ai" }),
    presentActors: [zhao, zhou],
    npcFor: () => npc,
    dice: dice(o),
    cards: { read: (a) => (a === zhao || a === zhou ? sheet : undefined) },
    vitals: ruleSystem("coc7").vitals!,
    onDeath: (a) => void dead.push(a),
  });
  return { referee, dead };
}

describe("#157 the engine keeps 体力 and judges death (ADR-0023)", () => {
  test("someone unhurt is at full HP from their sheet; no sheet → nothing to keep", () => {
    const { referee } = table();
    expect(referee.vitalsOf(zhou)).toEqual({ hp: 12, max: 12, status: "ok" });
    expect(referee.vitalsOf(actorId("stranger"))).toBeUndefined();
  });

  test("damage is applied and judged; the DM is told what it means", () => {
    const { referee } = table();
    expect(referee.damage(zhou, 6)).toContain("重伤");
    expect(referee.vitalsOf(zhou)).toEqual({ hp: 6, max: 12, status: "major-wound" });
    expect(referee.damage(actorId("stranger"), 3)).toContain("由你叙述");
  });

  test("call_roll with a target: the attacker's damage roll lands on the target", async () => {
    const { referee } = table({ sum: 7 });
    referee.callRoll(zhao, "伤害", "1D8", zhou);
    const r = await referee.nominate(scene, zhao);
    expect(r.kind).toBe("rolled");
    expect(r.dmText).toContain("重伤");
    expect(referee.vitalsOf(zhou)?.hp).toBe(5);
  });

  test("a blow past max HP kills, and the table hears of the death", () => {
    const { referee, dead } = table();
    referee.damage(zhou, 13);
    expect(referee.vitalsOf(zhou)?.status).toBe("dead");
    expect(dead).toEqual([zhou]);
  });

  test("dying: a failed 体质 check kills", async () => {
    const { referee, dead } = table({ success: false });
    referee.damage(zhao, 7); // major
    referee.damage(zhao, 5); // to 0 with a major wound → dying
    expect(referee.vitalsOf(zhao)?.status).toBe("dying");
    await referee.callCheck(zhao, "体质");
    const r = await referee.nominate(scene, zhao);
    expect(r.dmText).toContain("死亡");
    expect(referee.vitalsOf(zhao)?.status).toBe("dead");
    expect(dead).toEqual([zhao]);
  });

  test("dying: a passed 体质 check keeps them dying; stabilize brings them back to 1 HP", async () => {
    const { referee, dead } = table({ success: true });
    referee.damage(zhao, 7);
    referee.damage(zhao, 5);
    await referee.callCheck(zhao, "体质");
    await referee.nominate(scene, zhao);
    expect(referee.vitalsOf(zhao)?.status).toBe("dying");
    expect(referee.stabilize(zhao)).toContain("稳住");
    expect(referee.vitalsOf(zhao)).toEqual({ hp: 1, max: 12, status: "major-wound" });
    expect(dead).toEqual([]);
  });

  test("deal_damage: the engine rolls the world's dice (a monster's claw) onto someone", async () => {
    const { referee } = table({ sum: 4 });
    const text = await referee.dealDamage(zhou, "1D6", "食尸鬼的爪子");
    expect(text).toContain("食尸鬼的爪子");
    expect(referee.vitalsOf(zhou)?.hp).toBe(8);
  });

  test("vitals survive pause / resume", () => {
    const { referee } = table();
    referee.damage(zhou, 3);
    const snap = JSON.parse(JSON.stringify(referee.snapshot()));
    const back = Referee.restore(
      {
        aidmId: aidm,
        substrate: new FakeSubstrate(),
        cards: { read: () => sheet },
        vitals: ruleSystem("coc7").vitals!,
      },
      snap,
    );
    expect(back.vitalsOf(zhou)).toEqual({ hp: 9, max: 12, status: "ok" });
  });
});

describe("#157 the DM's tools for hurt", () => {
  const tool = (referee: Referee, name: string) => dmTools(referee).find((t) => t.name === name)!;
  const textOf = (r: { content: { type: string; text?: string }[] }) => r.content[0]!.text!;

  test("deal_damage rolls the world's dice onto someone; bad dice are refused", async () => {
    const { referee } = table({ sum: 5 });
    const ok = await tool(referee, "deal_damage").handler(
      { actor: zhou, dice: "1d6", why: "坠落" },
      {},
    );
    expect(textOf(ok)).toContain("坠落");
    expect(referee.vitalsOf(zhou)?.hp).toBe(7);
    const bad = await tool(referee, "deal_damage").handler(
      { actor: zhou, dice: "x", why: "?" },
      {},
    );
    expect(bad.isError).toBe(true);
  });

  test("call_roll takes a target; stabilize saves the dying", async () => {
    const { referee } = table();
    await tool(referee, "call_roll").handler(
      { actor: zhao, for: "伤害", dice: "1D3", target: zhou },
      {},
    );
    expect(referee.pendingCheckFor(zhao)?.damageTo).toBe(zhou);
    referee.damage(zhou, 6);
    referee.damage(zhou, 6);
    const r = await tool(referee, "stabilize").handler({ actor: zhou }, {});
    expect(textOf(r)).toContain("稳住");
  });
});

describe("#158 the dead take no more turns", () => {
  test("a dead teammate can't be nominated, and the round no longer waits on them", async () => {
    const { referee } = table();
    referee.damage(zhou, 13);
    const r = await referee.nominate(scene, zhou);
    expect(r.kind).toBe("rejected");
    expect(r.dmText).toContain("死亡");
    const z = await referee.nominate(scene, zhao);
    expect(z.remaining).not.toContain(zhou);
  });
});
