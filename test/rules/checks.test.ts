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

  test("D&D5e: a number (DC / AC), absent = 10; a band word is refused", () => {
    expect(dnd5e.difficulty.parse("AC 16")).toMatchObject({ value: "16" });
    expect(dnd5e.difficulty.parse("dc12")).toMatchObject({ value: "12" });
    expect(dnd5e.difficulty.parse()).toMatchObject({ value: "10" });
    expect(dnd5e.difficulty.parse("hard")).toHaveProperty("refusal");
  });
});

describe("the check card's words come from the system", () => {
  test("a CoC check offers only 奖励骰 / 惩罚骰", () => {
    const v = checkView("coc7", { actor: actorId("p"), skill: "侦查" });
    expect(v).toEqual({
      skill: "侦查",
      label: "检定",
      modifiers: [
        { id: "bonus", label: "奖励骰" },
        { id: "penalty", label: "惩罚骰" },
      ],
    });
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
