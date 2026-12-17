import { describe, expect, test } from "vite-plus/test";
import { RULE_SYSTEMS } from "../src/rules/index.js";
import { prepBlocksStart } from "../src/runtime/prep-coordinator.js";

// ADR-0019 #130 — what a system can do is the system's to say; writing books,
// the vault and seating ask its flags; card creation is a sub-module (#132):
// a system has one or it can't make cards yet.

describe("capabilities", () => {
  test("CoC7 has books written for it, keeps a vault, seats vault cards; D&D5e none yet", () => {
    expect(RULE_SYSTEMS.map((r) => [r.id, r.capabilities])).toEqual([
      ["coc7", { writeBooks: true, vault: true, seat: true }],
      ["dnd5e", { writeBooks: false, vault: false, seat: false }],
    ]);
  });

  test("CoC7 builds cards in stages; D&D5e has no card creation yet (#139)", () => {
    expect(RULE_SYSTEMS.map((r) => [r.id, r.chargen !== undefined])).toEqual([
      ["coc7", true],
      ["dnd5e", false],
    ]);
  });
});

describe("the start gate (ADR-0020: the DM runs only a scenario)", () => {
  test("adapting waits; no scenario can't open, and says the way out", () => {
    expect(prepBlocksStart({ state: "adapting", title: "x", from: "y", version: 1 })).toContain(
      "改编",
    );
    expect(prepBlocksStart({ state: "ready", title: "x", from: "y", version: 1 })).toBeUndefined();
    expect(prepBlocksStart({ state: "failed", reason: "母本库里没有「x」。" })).toBe(
      "团本没备成（母本库里没有「x」。），开不了场。回首页从书架选一本，开一场新团。",
    );
    // A campaign from before ADR-0020 that never got a scenario.
    expect(prepBlocksStart(undefined)).toBe(
      "这一团没有团本，开不了场。回首页从书架选一本，开一场新团。",
    );
  });
});
