import { describe, expect, test } from "vite-plus/test";
import { RULE_SYSTEMS } from "../src/rules/index.js";
import { prepBlocksStart } from "../src/runtime/prep-coordinator.js";

// ADR-0019 #130 — what a system can do is the system's to say; the vault,
// seating and staged chargen ask it. Writing books asks whether it has a
// books module (#134).

describe("capabilities", () => {
  test("CoC7 keeps a vault, seats vault cards, builds in stages; D&D5e none yet", () => {
    expect(RULE_SYSTEMS.map((r) => [r.id, r.capabilities])).toEqual([
      ["coc7", { vault: true, seat: true, stagedChargen: true }],
      ["dnd5e", { vault: false, seat: false, stagedChargen: false }],
    ]);
  });

  test("#134 CoC7 has books written for it; D&D5e has no books module yet", () => {
    expect(RULE_SYSTEMS.filter((r) => r.books).map((r) => r.id)).toEqual(["coc7"]);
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
