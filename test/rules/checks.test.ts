/**
 * #133 — each rule system's check module (ADR-0019 检定). How difficulty is
 * said, which extra dice a roller may declare and what kinds of roll there are
 * belong to the system; the engine, the ports and the page carry them without
 * knowing them.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { ruleSystem } from "../../src/rules/index.js";
import { checkView } from "../../src/adapters/web/check-view.js";
import { dmTools } from "../../src/adapters/agent-sdk/engine-mcp.js";
import { ExactSkillResolver } from "../../src/adapters/skills/skill-resolvers.js";
import { NativeDice } from "../../src/adapters/dice/native-dice.js";
import { FakeCardStore } from "../../src/adapters/memory/fake-card-store.js";
import { FakeSubstrate } from "../../src/adapters/memory/fake-substrate.js";
import { Referee } from "../../src/engine/referee.js";
import { actorId } from "../../src/domain/ids.js";
import { BcdiceDice } from "../../src/adapters/dice/bcdice-dice.js";
import { NativeEvaluator } from "../../src/adapters/dice/native-dice.js";

const coc7 = ruleSystem("coc7").checks;
const dnd5e = ruleSystem("dnd5e").checks;

describe("difficulty, in each system's own terms", () => {
  test("CoC7: three bands, absent = regular; a DC is refused with the bands", () => {
    expect(coc7.difficulty.parse()).toEqual({ value: "regular", label: "普通" });
    expect(coc7.difficulty.parse("困难")).toEqual({ value: "hard", label: "困难" });
    expect(coc7.difficulty.parse("Extreme")).toEqual({ value: "extreme", label: "极难" });
    const refused = coc7.difficulty.parse("dc15");
    expect(refused).toHaveProperty("refusal");
    expect(JSON.stringify(refused)).toContain("困难（hard）");
  });

  test("CoC7 (#145): needs a critical / N criticals in a row, which the roller is shown", () => {
    expect(coc7.difficulty.parse("critical")).toEqual({
      value: "critical",
      label: "需要大成功",
      shown: true,
    });
    for (const raw of ["critical:3", "critical×3", "连续 3 次大成功"])
      expect(coc7.difficulty.parse(raw)).toEqual({
        value: "critical:3",
        label: "需要连续 3 次大成功",
        shown: true,
      });
    expect(coc7.difficulty.parse("critical:0")).toHaveProperty("refusal");
    // A contest's need, in CoC's words.
    expect(coc7.difficulty.contest?.({ level: "hard" })).toMatchObject({ value: "hard" });
    expect(coc7.difficulty.contest?.({ level: "criticals", count: 4 })).toMatchObject({
      value: "critical:4",
    });
    // D&D doesn't rate contests by evidence (deferred).
    expect("contest" in dnd5e.difficulty).toBe(false);
  });

  test("D&D5e: a number (DC / AC), absent = 10; a band word is refused", () => {
    expect(dnd5e.difficulty.parse("AC 16")).toMatchObject({ value: "16" });
    expect(dnd5e.difficulty.parse("dc12")).toMatchObject({ value: "12" });
    expect(dnd5e.difficulty.parse()).toMatchObject({ value: "10" });
    expect(dnd5e.difficulty.parse("hard")).toHaveProperty("refusal");
  });
});

describe("the check card's words come from the system", () => {
  test("a CoC check offers only 奖励骰 / 惩罚骰", () => {
    const oneD100AndD10 = {
      dice: [
        { sides: 100, count: 1 },
        { sides: 10, count: 1 },
      ],
      add: 0,
    };
    const v = checkView("coc7", { actor: actorId("p"), skill: "侦查" });
    expect(v).toEqual({
      skill: "侦查",
      label: "检定",
      modifiers: [
        { id: "bonus", label: "奖励骰", need: oneD100AndD10 },
        { id: "penalty", label: "惩罚骰", need: oneD100AndD10 },
      ],
      // #150 — the dice the page's tray holds for it.
      need: { dice: [{ sides: 100, count: 1 }], add: 0 },
    });
  });

  test("#145: the card says what a chain of criticals needs — never a band or a DC", () => {
    const card = (system: string, difficulty: string) =>
      checkView(system, { actor: actorId("p"), skill: "说服", difficulty });
    const v = card("coc7", "critical:3");
    expect(`${v.label}：${v.skill}（${v.requirement}）`).toBe("检定：说服（需要连续 3 次大成功）");
    expect(card("coc7", "critical").requirement).toBe("需要大成功");
    expect(card("coc7", "hard")).not.toHaveProperty("requirement");
    expect(card("dnd5e", "15")).not.toHaveProperty("requirement");
  });

  test("a D&D attack offers 优势 / 劣势 and says 攻击", () => {
    const v = checkView("dnd5e", { actor: actorId("p"), skill: "攻击", mode: "attack" });
    expect(v.label).toBe("攻击");
    expect(v.modifiers.map((m) => m.label)).toEqual(["优势", "劣势"]);
  });
});

describe("call_check speaks the table's dice language", () => {
  const p = actorId("npc-tie");
  const callCheck = (system: "coc7" | "dnd5e") => {
    const referee = new Referee({ aidmId: actorId("aidm"), substrate: new FakeSubstrate() });
    const tool = dmTools(referee, { system, resolver: new ExactSkillResolver() }).find(
      (t) => t.name === "call_check",
    )!;
    const call = (args: object) =>
      tool.handler(args as never, undefined as never) as Promise<{ isError?: boolean }>;
    return { referee, tool, call };
  };

  test("a CoC DM is not told about DCs, ACs or attacks", () => {
    const { tool } = callCheck("coc7");
    expect(tool.description).toContain("hard=困难");
    expect(tool.description).not.toMatch(/DC|AC|attack/);
  });

  test("a CoC DM's band is stored in its canonical form; a DC is refused", async () => {
    const { referee, call } = callCheck("coc7");
    await call({ actor: p, skill: "侦查", difficulty: "困难" });
    expect(referee.pendingCheckFor(p)).toMatchObject({ skill: "侦查", difficulty: "hard" });

    const q = actorId("npc-other");
    const out = await call({ actor: q, skill: "侦查", difficulty: "DC 15" });
    expect(out.isError).toBe(true);
    expect(referee.pendingCheckFor(q)).toBeUndefined();
  });

  test("a D&D DM is told attacks take the target AC", () => {
    const { tool } = callCheck("dnd5e");
    expect(tool.description).toContain("attack（攻击）");
    expect(tool.description).toContain("AC");
  });
});

describe("the offline judge goes through the same module", () => {
  test("NativeDice: a bonus die rolls a second tens die and keeps the lower", async () => {
    const cards = new FakeCardStore({ "inv-1": { system: "coc7", skills: { 侦查: 60 } } });
    // d100 = 77 (rng 0.76), then the bonus tens die 1 → 10 (rng 0.1): 77 / 17 → 17.
    const rolls = [0.76, 0.1];
    const dice = new NativeDice(cards, () => rolls.shift()!);
    const r = await dice.roll({ actorId: actorId("inv-1"), skill: "侦查", modifier: "bonus" });
    expect(r.total).toBe(17);
    expect(r.success).toBe(true);
    expect(r.tier).toBe("hard");
    expect(r.detail).toContain("CC(1)<=60 → 77/17 → 17");
  });
});

describe("#145 — CoC criticals in a row", () => {
  const cards = new FakeCardStore({ "inv-1": { system: "coc7", skills: { 说服: 60 } } });
  // A d100 is one draw: rng 0 → 01 (a critical), 0.5 → 51.
  const roll = (difficulty: string, draws: number[]) => {
    const left = [...draws];
    const dice = new BcdiceDice(cards, new NativeEvaluator(() => left.shift()!));
    return {
      left,
      result: dice.roll({ actorId: actorId("inv-1"), skill: "说服", difficulty }),
    };
  };

  test("needs a critical: a 51 against 60 would pass, but fails here", async () => {
    const { result } = roll("critical", [0.5]);
    const r = await result;
    expect(r).toMatchObject({ success: false, tier: "fail", total: 51 });
    expect(r.detail).toBe("CC<=60c → 51 → 失败（说服，需要大成功）");
    expect(await roll("critical", [0]).result).toMatchObject({ success: true, tier: "critical" });
  });

  test("all criticals → success", async () => {
    const { result, left } = roll("critical:3", [0, 0, 0]);
    const r = await result;
    expect(r).toMatchObject({ success: true, tier: "critical", total: 1 });
    expect(r.detail).toBe("CC<=60c ×3 → 1 / 1 / 1 → 大成功（说服，连续 3 次大成功）");
    expect(left).toEqual([]);
  });

  test("one miss → fail, and the chain stops there", async () => {
    const { result, left } = roll("critical:3", [0, 0.5, 0]);
    const r = await result;
    expect(r).toMatchObject({ success: false, tier: "fail", total: 51 });
    expect(r.detail).toBe("CC<=60c ×3 → 1 / 51 → 失败（说服，需要连续 3 次大成功，第 2 次没掷出）");
    // The third roll was never made.
    expect(left).toEqual([0]);
  });
});

test("the engine, ports and runtime know no system's extra dice (code, not comments)", () => {
  const SRC = resolve(import.meta.dirname, "../../src");
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? files(join(dir, e.name))
        : e.name.endsWith(".ts")
          ? [join(dir, e.name)]
          : [],
    );
  const offenders = ["engine", "ports", "runtime", "domain"]
    .flatMap((layer) => files(join(SRC, layer)))
    .filter((f) => {
      const code = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      return /advantage|优势|劣势|\bDC\b/.test(code);
    });
  expect(offenders).toEqual([]);
});
