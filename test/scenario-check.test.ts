import { describe, expect, test } from "vite-plus/test";
import type { Scenario } from "../src/domain/scenario.js";
import {
  checkScenario,
  reachableRevelations,
  type ScenarioRule,
} from "../src/domain/scenario-check.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #92 — what the engine verifies before a scenario is played.

const rules = (s: Scenario): ScenarioRule[] => [...new Set(checkScenario(s).map((v) => v.rule))];
const messages = (s: Scenario) => checkScenario(s).map((v) => v.message);
const clue = (s: Scenario, id: string, change: object): Scenario => ({
  ...s,
  clues: s.clues.map((c) => (c.id === id ? { ...c, ...change } : c)),
});
const npc = (s: Scenario, id: string, change: object): Scenario => ({
  ...s,
  npcs: s.npcs.map((n) => (n.id === id ? { ...n, ...change } : n)),
});
const place = (s: Scenario, id: string, change: object): Scenario => ({
  ...s,
  locations: s.locations.map((l) => (l.id === id ? { ...l, ...change } : l)),
});

test("the fixture is a scenario that passes everything", () => {
  expect(checkScenario(SCENARIO)).toEqual([]);
});

describe("ref — every id resolves", () => {
  test("a clue pointing at a missing node, fact or carrier", () => {
    const s = clue(SCENARIO, "c1", { leadsTo: ["nowhere"], carriers: ["dock", "ghost"] });
    expect(rules(s)).toContain("ref");
    expect(messages(s).join()).toContain("「nowhere」");
    expect(messages(s).join()).toContain("「ghost」");
  });

  test("duplicate ids", () => {
    const s = { ...SCENARIO, horror: [{ id: "dock", text: "x", at: "dock" }] };
    expect(messages(s).join()).toContain("id「dock」重复");
  });

  test("a move of a clue the carrier never had, or back onto itself", () => {
    const s = place(SCENARIO, "dock", {
      onDestroyed: { remains: "", moves: { c5: "butler", c1: "dock" } },
    });
    const m = messages(s).join();
    expect(m).toContain("迁移了线索「c5」，但它本来就不在这里");
    expect(m).toContain("迁回了它自己");
  });

  test("no core conclusion at all", () => {
    const s = {
      ...SCENARIO,
      revelations: SCENARIO.revelations.map((r) => ({ ...r, core: false })),
    };
    expect(messages(s).join()).toContain("没有核心结论");
  });
});

describe("three-clues — redundancy that spans carriers and kinds", () => {
  test("fewer than three un-gated clues", () => {
    // r1 has four (c1 c2 c3 + the proactive c9): take two away.
    const s = clue(clue(SCENARIO, "c3", { revelation: "r3" }), "c9", { revelation: "r3" });
    expect(rules(s)).toContain("three-clues");
    expect(messages(s).join()).toContain("核心结论「r1」只有 2 条");
  });

  test("a gated clue doesn't count toward the three", () => {
    const s = clue(clue(SCENARIO, "c3", { tier: "bonus", check: "图书馆使用" }), "c9", {
      tier: "bonus",
      check: "说服",
    });
    expect(rules(s)).toContain("three-clues");
  });

  test("three clues of one kind at one place fail together", () => {
    const s: Scenario = {
      ...SCENARIO,
      clues: SCENARIO.clues.map((c) =>
        c.revelation === "r1" ? { ...c, vector: "document", carriers: ["office"] } : c,
      ),
    };
    expect(messages(s).join()).toMatch(/核心结论「r1」.*1 个载体.*1 种类型/);
  });
});

describe("single-point — losing any one NPC or place", () => {
  test("something is left of them", () => {
    const s = npc(SCENARIO, "butler", {
      onDeath: { ...SCENARIO.npcs.find((n) => n.id === "butler")!.onDeath, remains: " " },
    });
    expect(messages(s).join()).toContain("「butler」死后什么都没留下");
  });
  test("a clue only one place carries, with no move written, is a single point", () => {
    const s = place(SCENARIO, "lighthouse", { onDestroyed: { remains: "一地焦木", moves: {} } });
    // c6 survives only at the lighthouse, but c4/c5 still reach r2: fine.
    expect(rules(s)).not.toContain("single-point");

    const fragile: Scenario = {
      ...SCENARIO,
      opening: ["dock"],
      clues: SCENARIO.clues.map((c) => (c.id === "c4" ? { ...c, carriers: ["office"] } : c)),
      locations: SCENARIO.locations.map((l) =>
        l.id === "office" ? { ...l, onDestroyed: { remains: "", moves: {} } } : l,
      ),
    };
    // Burn the office: nothing leads to the priest or the lighthouse any more.
    expect(rules(fragile)).toContain("single-point");
    expect(messages(fragile).join()).toMatch(
      /失去「office」（地点被毁）后，核心结论「r2」就到不了了/,
    );
  });

  test("a written move is what saves it", () => {
    expect(reachableRevelations(SCENARIO, "office")).toEqual(new Set(["r1", "r2"]));
    const s = place(SCENARIO, "office", { onDestroyed: { remains: "", moves: {} } });
    expect(reachableRevelations(s, "office").has("r2")).toBe(true); // via the dock's copy of c4
  });

  test("killing the only opening NPC is survivable when there is another way in", () => {
    expect(reachableRevelations(SCENARIO, "butler")).toEqual(new Set(["r1", "r2"]));
  });
});

describe("npc — every one worth talking to", () => {
  test("knows nothing", () => {
    expect(messages(npc(SCENARIO, "priest", { knows: [] })).join()).toContain(
      "「priest」什么都不知道",
    );
  });
  test("a lie with no cover story — the NPC would have to make one up", () => {
    const s = npc(SCENARIO, "butler", {
      lies: [{ about: "f3", cover: " ", why: "怕", exposedBy: ["c7"] }],
    });
    expect(messages(s).join()).toContain("没写对外说法（cover）");
  });

  test("a lie nothing can expose", () => {
    const s = npc(SCENARIO, "butler", {
      lies: [{ about: "f3", cover: "不知道", why: "怕", exposedBy: [] }],
    });
    expect(messages(s).join()).toContain("没有任何线索能拆穿");
  });
});

describe("clock — the world moves, concretely, toward a doom", () => {
  test("no clock at all", () => {
    expect(messages({ ...SCENARIO, clocks: [] }).join()).toContain("没有时钟");
  });
  test("a step with no consequence", () => {
    const s = {
      ...SCENARIO,
      clocks: [{ ...SCENARIO.clocks[0]!, segments: [{ text: "x", consequence: " ", clues: [] }] }],
    };
    expect(messages(s).join()).toContain("第 1 格没有写具体后果");
  });
  test("a clock that ends in no doom", () => {
    const s = { ...SCENARIO, endings: SCENARIO.endings.filter((e) => !e.bad) };
    expect(messages(s).join()).toContain("走满之后没有对应的坏结局");
  });
});

test("proactive — a stuck table gets every core conclusion brought to it", () => {
  const s = { ...SCENARIO, proactive: SCENARIO.proactive.filter((p) => p.id !== "p2") };
  expect(rules(s)).toContain("proactive");
  expect(messages(s).join()).toContain("核心结论「r1」没有主动节点兜底");
});

test("grounded — nothing floats free of the truth", () => {
  const s = clue(SCENARIO, "c6", { facts: [] });
  expect(messages(s).join()).toContain("线索「c6」没有对应任何硬事实");
});

test("core-no-check — a core clue is never behind a roll", () => {
  const s = clue(SCENARIO, "c1", { check: "侦查" });
  expect(rules(s)).toContain("core-no-check");
});

describe("reachable — investigating from the opening", () => {
  test("a conclusion no path leads to", () => {
    const s: Scenario = {
      ...SCENARIO,
      clues: SCENARIO.clues.map((c) => ({
        ...c,
        leadsTo: c.leadsTo.filter((n) => n !== "lighthouse" && n !== "priest"),
      })),
    };
    // r2's clues sit in office/dock too, so it is still reached; cut those as well.
    const cut = clue(clue(s, "c4", { carriers: ["lighthouse"] }), "c5", {
      carriers: ["lighthouse"],
    });
    expect(messages(cut).join()).toContain("到不了核心结论「r2」");
  });
  test("no ending but the doom is reachable", () => {
    const s = { ...SCENARIO, endings: SCENARIO.endings.map((e) => ({ ...e, requires: ["r3"] })) };
    expect(messages(s).join()).toContain("到不了任何一个非坏结局");
  });
});
