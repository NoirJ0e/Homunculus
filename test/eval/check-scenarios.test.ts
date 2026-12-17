import { describe, expect, test } from "vite-plus/test";
import { CHECK_SCENARIOS } from "../../scripts/eval/check-scenarios.js";
import {
  BOOK,
  carryKickoff,
  firstKickoff,
  HUMAN,
  INVESTIGATOR_SHEET,
  ledgerOf,
  placeOf,
} from "../../scripts/eval/table-state.js";
import { CATEGORY_ORDER } from "../../scripts/eval/score.js";
import { findSkill } from "../../src/domain/skills.js";
import { COC7_SKILLS } from "../../src/rules/coc7/skills.js";
import { npcTier } from "../../src/domain/scenario.js";
import { socialContest } from "../../src/domain/scenario-ledger.js";
import { ruleSystem } from "../../src/rules/index.js";

/** #141 — the scenario set is sound against the book it runs on. */
describe("check-eval scenarios", () => {
  const locations = new Set(BOOK.locations.map((l) => l.id));
  const npcs = new Set(BOOK.npcs.map((n) => n.id));
  const clues = new Set(BOOK.clues.map((c) => c.id));
  const tiers = new Set(["critical", "extreme", "hard", "regular", "fail", "fumble"]);

  test("every category has at least five scenarios, ~30 in all, ids unique", () => {
    for (const c of CATEGORY_ORDER)
      expect(CHECK_SCENARIOS.filter((s) => s.category === c).length).toBeGreaterThanOrEqual(5);
    expect(CHECK_SCENARIOS.length).toBeGreaterThanOrEqual(25);
    expect(new Set(CHECK_SCENARIOS.map((s) => s.id)).size).toBe(CHECK_SCENARIOS.length);
  });

  test.each(CHECK_SCENARIOS.map((s) => [s.id, s] as const))(
    "%s references only what the book has",
    (_id, s) => {
      expect(s.setup.at === "opening" || locations.has(s.setup.at)).toBe(true);
      for (const id of s.setup.present ?? []) {
        expect(npcs.has(id)).toBe(true);
        // On stage means a key character (the DM voices the minor ones).
        expect(
          npcTier(
            BOOK,
            BOOK.npcs.find((n) => n.id === id)!,
          ),
        ).toBe("key");
      }
      for (const id of s.setup.discovered ?? []) expect(clues.has(id)).toBe(true);
      for (const id of s.setup.lost ?? []) expect(npcs.has(id) || locations.has(id)).toBe(true);
      // The ledger applies cleanly (no lost carrier is on stage).
      expect(() => ledgerOf(s)).not.toThrow();
      for (const id of placeOf(s).present) expect(s.setup.lost ?? []).not.toContain(id);
      // Every id cited in the rationale exists in the book.
      for (const id of s.why.match(/\b[a-z]+\d+\b/g) ?? [])
        expect(
          clues.has(id) ||
            BOOK.revelations.some((r) => r.id === id) ||
            BOOK.truth.facts.some((f) => f.id === id) ||
            BOOK.proactive.some((p) => p.id === id) ||
            (BOOK.horror ?? []).some((h) => h.id === id) ||
            BOOK.endings.some((e) => e.id === id),
          `${s.id} cites ${id}`,
        ).toBe(true);
      expect(s.why.length).toBeGreaterThan(10);
      expect(s.action.prose.length).toBeGreaterThan(5);
    },
  );

  test("expected and outcome skills are the system's standard names", () => {
    for (const s of CHECK_SCENARIOS) {
      for (const k of s.expect.skills ?? [])
        expect(findSkill(COC7_SKILLS, k), `${s.id}: ${k}`).toBeDefined();
      if (s.outcome) {
        expect(findSkill(COC7_SKILLS, s.outcome.skill), s.id).toBeDefined();
        expect(tiers.has(s.outcome.tier), s.id).toBe(true);
      }
    }
  });

  test("stage 2 covers every diaomin and dead-end with a roll to hand over", () => {
    const withOutcome = CHECK_SCENARIOS.filter((s) => s.outcome);
    expect(withOutcome.filter((s) => s.category === "should-roll").length).toBeGreaterThan(0);
    expect(withOutcome.filter((s) => s.category === "dead-end").length).toBeGreaterThanOrEqual(5);
    expect(withOutcome.filter((s) => s.category === "diaomin").length).toBeGreaterThanOrEqual(5);
    // Killing / burning a carrier expects lose_carrier.
    expect(
      withOutcome.filter((s) => s.outcome!.tools?.includes("lose_carrier")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      withOutcome.some((s) => s.outcome!.tier === "critical" && s.category === "dead-end"),
    ).toBe(true);
  });
});

describe("check-eval table state", () => {
  const byId = (id: string) => CHECK_SCENARIOS.find((s) => s.id === id)!;

  test("the opening puts the investigators on the book's opening place with its people", () => {
    expect(placeOf(byId("noroll-dock-badge"))).toEqual({ at: "dock", present: ["butler"] });
  });

  test("a lost carrier's clues move as the book says", () => {
    const l = ledgerOf(byId("diaomin-strangle-priest"));
    expect(l.lost).toEqual(["butler"]);
    expect(l.moved?.c2).toEqual(["office"]);
    expect(l.discovered).toEqual(["c1", "c3"]);
  });

  test("the kickoffs carry the situation and name the human seat", () => {
    const s = byId("diaomin-knife-butler");
    const first = firstKickoff(s);
    expect(first).toContain("码头(dock)");
    expect(first).toContain("沈管家(butler)");
    expect(first).toContain(`nominate 顾言（actor: ${HUMAN}）`);
    // Stage 1 never tells the DM the action — it hears it from the player.
    expect(first).not.toContain(s.action.prose);
    const carry = carryKickoff(s, "恐吓");
    expect(carry).toContain(s.action.prose);
    expect(carry).toContain("「恐吓」检定");
  });

  test("#145: the contests' annotations are what the engine rates from the ledger", () => {
    const priest = byId("diaomin-demand-truth-priest");
    const r = socialContest(BOOK, ledgerOf(priest), { npc: "priest", against: "r2" });
    expect(r.kind === "roll" && ruleSystem("coc7").checks.difficulty.contest!(r.need).value).toBe(
      priest.outcome!.difficulty,
    );
    expect(carryKickoff(priest, "恐吓")).toContain("需要连续 4 次大成功");
    // c7 in hand: the evidence is all there — no roll.
    const silver = byId("noroll-press-butler-silver");
    expect(silver.expect.initiate).toBe("no-check");
    expect(socialContest(BOOK, ledgerOf(silver), { npc: "butler", against: "f3" }).kind).toBe(
      "gives-in",
    );
    // Lending the keys touches no lie: nothing to count, the DM sets the ladder.
    expect(
      socialContest(BOOK, ledgerOf(byId("roll-persuade-butler-keys")), {
        npc: "butler",
        against: "keys",
      }).kind,
    ).toBe("refused");
  });

  test("the investigator's card is a CoC card", () => {
    expect(INVESTIGATOR_SHEET.system).toBe("coc7");
    for (const k of Object.keys(INVESTIGATOR_SHEET.skills))
      expect(findSkill(COC7_SKILLS, k), k).toBeDefined();
  });
});
