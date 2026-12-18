import { MECHANICAL_HOUSE_RULES } from "../src/rules/house/index.js";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MemoryHouseRuleStore,
  MemoryScenarioLibrary,
  MemoryWritingJobStore,
} from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteScenarioLibrary } from "../src/adapters/store/sqlite/shelf.js";
import type { HouseRule } from "../src/ports/house-rule-store.js";
import type { ScenarioLibrary } from "../src/ports/scenario-store.js";
import type { BookSeed } from "../src/ports/writing-job-store.js";
import { createHouseRules } from "../src/runtime/house-rules.js";
import { createBookWriter } from "../src/runtime/book-writer.js";
import { shelfBookView } from "../src/adapters/web/shelf-view.js";
import { writerTools } from "../src/adapters/agent-sdk/writer-mcp.js";
import { buildWriterPrompt } from "../src/adapters/agent-sdk/writer-prompt.js";
import { recommendedChoice } from "../web/src/recommendedRules.js";
import { SCENARIO } from "./fixtures/scenario.js";
import { bookOf } from "./fixtures/book.js";

// ADR-0022 #148 — a book recommends 村规: per version; the shelf names the
// ones the viewer could enable; opening with it ticks them by default; the
// writing assistant records them.

const later = () => new Date("2026-12-20T00:00:00.000Z");
const V2 = { ...SCENARIO, title: "雾港账本（勘误版）" };

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-book-rules-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const reopen = () => openDb(join(dir, "homunculus.db"));

const shelves: [string, () => ScenarioLibrary][] = [
  ["sqlite", () => new SqliteScenarioLibrary(reopen(), later)],
  ["memory", () => new MemoryScenarioLibrary(later)],
];

describe.each(shelves)("recommended 村规 are kept per version (%s)", (_kind, make) => {
  test("a revise can change them; absent = none; the earlier version keeps its own", () => {
    const shelf = make();
    shelf.add(bookOf("s1", "雾港账本"), { scenario: SCENARIO, houseRules: ["hr-a"] });
    shelf.revise("s1", { scenario: V2, houseRules: ["hr-a", "hr-b"] });
    shelf.revise("s1", { scenario: V2, note: "去掉推荐" });
    expect(shelf.get("s1", 1)?.houseRules).toEqual(["hr-a"]);
    expect(shelf.get("s1", 2)?.houseRules).toEqual(["hr-a", "hr-b"]);
    expect(shelf.get("s1")?.version).toBe(3);
    expect(shelf.get("s1")?.houseRules).toBeUndefined();
    expect(shelf.list("player")[0]?.houseRules).toBeUndefined();
  });
});

test("they survive a restart", () => {
  new SqliteScenarioLibrary(reopen()).add(bookOf("s1", "雾港账本"), {
    scenario: SCENARIO,
    houseRules: ["hr-a"],
  });
  expect(new SqliteScenarioLibrary(reopen()).get("s1")?.houseRules).toEqual(["hr-a"]);
});

/** Rules: mine (CoC), a public one (CoC), someone else's private one (CoC),
 *  and mine for D&D only. */
function rules() {
  const store = new MemoryHouseRuleStore(later);
  const rule = (id: string, label: string, over: Partial<HouseRule> = {}) =>
    store.add(
      {
        id,
        label,
        systems: ["coc7"],
        ownerId: "player",
        visibility: "private",
        createdAt: "2026-12-15T00:00:00.000Z",
        ...over,
      },
      { text: { dm: `${label}的规则文字。` } },
    );
  rule("mine", "暂存大成功");
  rule("pub", "理智幻觉", { ownerId: "p2", visibility: "public" });
  rule("secret", "别人的私房规则", { ownerId: "p2" });
  rule("dnd", "龙之怒", { systems: ["dnd5e"] });
  const houseRules = createHouseRules({ store, newId: () => "x", now: later });
  return { store, houseRules };
}

describe("the shelf names the recommended 村规 the viewer could enable", () => {
  const book = {
    ...bookOf("s1", "雾港账本", { ownerId: "p2", visibility: "public" as const }),
    version: 1,
    updatedAt: "2026-12-15T00:00:00.000Z",
    scenario: SCENARIO,
    houseRules: ["secret", "pub", "mine", "dnd", "gone"],
  };

  test("someone else's private rule is left out, name and all; so are rules for other systems", () => {
    const { houseRules } = rules();
    const view = shelfBookView(book, "player", houseRules);
    expect(view.houseRules).toEqual([
      { id: "pub", label: "理智幻觉" },
      { id: "mine", label: "暂存大成功" },
    ]);
    expect(JSON.stringify(view)).not.toContain("别人的私房规则");
    // Its owner sees their own private rule (and not the player's).
    expect(shelfBookView(book, "p2", houseRules).houseRules.map((r) => r.id)).toEqual([
      "secret",
      "pub",
    ]);
  });

  test("a book may recommend a built-in mechanical rule (#140): kept for its own systems", () => {
    const { houseRules } = rules();
    const id = MECHANICAL_HOUSE_RULES[0]!.id;
    expect(houseRules.recommended("player", "coc7", [id]).map((r) => r.id)).toEqual([id]);
    expect(houseRules.recommended("player", "dnd5e", [id])).toEqual([]);
  });

  test("a rule's current name shows; none recommended = an empty list", () => {
    const { store, houseRules } = rules();
    store.revise("pub", { label: "理智幻觉（新）", systems: ["coc7"], text: { dm: "新" } });
    expect(shelfBookView(book, "player", houseRules).houseRules[0]?.label).toBe("理智幻觉（新）");
    const { houseRules: _h, ...plain } = book;
    expect(shelfBookView(plain, "player", houseRules).houseRules).toEqual([]);
    expect(shelfBookView(book, "player").houseRules).toEqual([]);
  });
});

describe("opening with a book: what is ticked by default", () => {
  test("the recommended ones on offer; the rest stay off", () => {
    const offered = [{ id: "mine" }, { id: "pub" }, { id: "other" }];
    expect([...recommendedChoice([{ id: "pub" }, { id: "gone" }], offered)]).toEqual(["pub"]);
    expect([...recommendedChoice([], offered)]).toEqual([]);
    expect([...recommendedChoice([{ id: "pub" }], [])]).toEqual([]);
  });
});

describe("the writing assistant records recommendations", () => {
  const args = {
    system: "coc7",
    premise: "钢琴师失踪",
    tone: "上海克系",
    desiredClimax: "废船召唤",
    mode: "quick",
  };
  function tools() {
    const { houseRules } = rules();
    const got: BookSeed[] = [];
    const [write, list] = writerTools((s) => (got.push(s), "已开始快速写本"), {
      list: () => houseRules.list("player"),
      check: (system, ids) => houseRules.enable("player", system, ids),
    });
    const call = async (t: typeof write, a: object) =>
      JSON.stringify(await t!.handler(a as never, undefined as never));
    return { got, write: (a: object) => call(write, a), list: (a: object) => call(list, a) };
  }

  test("list_house_rules lists the player's rules for the system — not others' private ones", async () => {
    const t = tools();
    const listed = await t.list({ system: "coc7" });
    expect(listed).toContain("mine「暂存大成功」");
    expect(listed).toContain("pub「理智幻觉」");
    expect(listed).not.toContain("secret");
    expect(listed).not.toContain("龙之怒");
  });

  test("write_book keeps visible, applicable ids on the seed", async () => {
    const t = tools();
    expect(await t.write({ ...args, houseRules: ["mine", " pub ", "mine"] })).toContain(
      "已开始快速写本",
    );
    expect(t.got[0]?.houseRules).toEqual(["mine", "pub"]);
    await t.write(args);
    expect(t.got[1]).not.toHaveProperty("houseRules");
  });

  test.each([
    ["someone else's private rule", "secret", "没有这条村规：secret"],
    ["an unknown id", "nope", "没有这条村规：nope"],
    ["a rule for another system", "dnd", "「龙之怒」不适用于CoC7的团"],
  ])("refuses %s with why, and writes nothing", async (_what, id, why) => {
    const t = tools();
    const r = await t.write({ ...args, houseRules: ["mine", id] });
    expect(r).toContain("没开始写");
    expect(r).toContain(why);
    expect(r).toContain("list_house_rules");
    expect(t.got).toEqual([]);
  });

  test("without the 村规 wired, a recommendation is refused (a plain book is not)", async () => {
    const got: BookSeed[] = [];
    const [write] = writerTools((s) => (got.push(s), "ok"));
    const r = JSON.stringify(
      await write!.handler({ ...args, houseRules: ["mine"] } as never, undefined as never),
    );
    expect(r).toContain("没开始写");
    expect(got).toEqual([]);
  });

  test("the prompt says when to look and where to put them", () => {
    const p = buildWriterPrompt();
    expect(p).toContain("list_house_rules");
    expect(p).toContain("houseRules");
  });

  test("the book written from the seed recommends them on version 1", async () => {
    const library = new MemoryScenarioLibrary();
    let ids = 0;
    const w = createBookWriter({
      library,
      jobs: new MemoryWritingJobStore(),
      quickPrep: async () => SCENARIO,
      onDone: () => {},
      onFailed: () => {},
      newId: () => `id${++ids}`,
      now: later,
    });
    const seed: BookSeed = {
      premise: "钢琴师失踪",
      tone: "上海克系",
      desiredClimax: "废船召唤",
      system: "coc7",
      setting: {},
      houseRules: ["mine"],
    };
    w.start("player", seed, "quick");
    await new Promise((r) => setTimeout(r, 0));
    expect(library.list("player")).toMatchObject([{ version: 1, houseRules: ["mine"] }]);
  });
});
