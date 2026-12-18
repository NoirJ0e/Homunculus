import { describe, expect, test } from "vite-plus/test";
import { ruleSystem } from "../../src/rules/index.js";
import type { Vitals } from "../../src/domain/vitals.js";

const v = ruleSystem("coc7").vitals!;
const at = (hp: number, status: Vitals["status"] = "ok", max = 12): Vitals => ({ hp, max, status });

describe("#157 CoC7 体力与死亡 (the engine's call, ADR-0023)", () => {
  test("HP max is (体质 + 体型) / 10, rounded down; no characteristics → unknown", () => {
    expect(v.maxHp({ system: "coc7", skills: {}, attributes: { 体质: 60, 体型: 65 } })).toBe(12);
    expect(v.maxHp({ system: "coc7", skills: {} })).toBeUndefined();
  });

  test("a light blow just takes HP", () => {
    expect(v.hurt(at(12), 3).vitals).toEqual(at(9));
  });

  test("half max HP or more in one blow is a major wound", () => {
    const r = v.hurt(at(12), 6);
    expect(r.vitals).toEqual(at(6, "major-wound"));
    expect(r.note).toContain("重伤");
  });

  test("HP to 0 without a major wound: unconscious, not dying", () => {
    const r = v.hurt(at(4), 4);
    expect(r.vitals).toEqual(at(0, "unconscious"));
  });

  test("HP to 0 with a major wound: dying — and the note says what the DM does now", () => {
    expect(v.hurt(at(3, "major-wound"), 3).vitals.status).toBe("dying");
    const r = v.hurt(at(5), 6);
    expect(r.vitals).toEqual(at(0, "dying"));
    expect(r.note).toContain("体质");
    expect(r.note).toContain("stabilize");
  });

  test("more than max HP in one blow kills outright", () => {
    expect(v.hurt(at(12), 13).vitals).toEqual(at(0, "dead"));
  });

  test("the dead stay dead", () => {
    expect(v.hurt(at(0, "dead"), 1).vitals).toEqual(at(0, "dead"));
  });

  test("stabilizing the dying: back to 1 HP, still badly hurt; anyone else unchanged", () => {
    expect(v.stabilize(at(0, "dying"))).toEqual(at(1, "major-wound"));
    expect(v.stabilize(at(5))).toEqual(at(5));
  });

  test("a dying character's check is 体质", () => {
    expect(v.dyingCheck).toBe("体质");
  });
});
