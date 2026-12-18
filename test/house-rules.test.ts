import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryHouseRuleStore } from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteHouseRuleStore } from "../src/adapters/store/sqlite/house-rules.js";
import type { HouseRule, HouseRuleStore } from "../src/ports/house-rule-store.js";
import { createHouseRules } from "../src/runtime/house-rules.js";
import { houseRulesApi } from "../src/adapters/web/house-rule-view.js";
import { startWebServer, type RunningServer } from "../src/adapters/web/server.js";
import { SceneHub } from "../src/adapters/web/scene-hub.js";
import { actorId } from "../src/domain/ids.js";

// ADR-0022 #146 — 文字村规: kept like books (owner, private / public, versions).

const later = () => new Date("2026-12-20T00:00:00.000Z");
const ruleOf = (id: string, over: Partial<HouseRule> = {}): HouseRule => ({
  id,
  label: "暂存的大成功",
  systems: ["coc7"],
  ownerId: "player",
  visibility: "private",
  createdAt: "2026-12-15T00:00:00.000Z",
  ...over,
});
const TEXT = { dm: "死胡同上掷出的大成功先存起来。" };

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-rules-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const reopen = () => openDb(join(dir, "homunculus.db"));

const stores: [string, () => HouseRuleStore][] = [
  ["sqlite", () => new SqliteHouseRuleStore(openDb(":memory:"), later)],
  ["memory", () => new MemoryHouseRuleStore(later)],
];

describe.each(stores)("the house-rule store (%s)", (_kind, make) => {
  test("an edit is a new version; the earlier one stays readable", () => {
    const store = make();
    store.add(ruleOf("r1"), { text: TEXT });
    const v2 = store.revise("r1", {
      label: "暂存大成功",
      systems: ["coc7", "dnd5e"],
      text: { dm: "新的", npc: "NPC 也知道" },
      note: "改名",
    });
    expect(v2).toMatchObject({ version: 2, updatedAt: "2026-12-20T00:00:00.000Z", note: "改名" });
    expect(store.get("r1")).toMatchObject({
      version: 2,
      label: "暂存大成功",
      systems: ["coc7", "dnd5e"],
      text: { dm: "新的", npc: "NPC 也知道" },
    });
    expect(store.get("r1", 1)?.text).toEqual(TEXT);
    expect(store.get("r1", 3)).toBeUndefined();
    expect(store.get("nope")).toBeUndefined();
    expect(store.versions("r1")).toEqual([
      { version: 1, updatedAt: "2026-12-15T00:00:00.000Z" },
      { version: 2, updatedAt: "2026-12-20T00:00:00.000Z", note: "改名" },
    ]);
  });

  test("a viewer sees public rules and their own private ones", () => {
    const store = make();
    store.add(ruleOf("mine"), { text: TEXT });
    store.add(ruleOf("theirs", { ownerId: "p2" }), { text: TEXT });
    store.add(ruleOf("pub", { ownerId: "p2", visibility: "public" }), { text: TEXT });
    const ids = (viewer?: string) =>
      store
        .list(viewer)
        .map((e) => e.id)
        .sort();
    expect(ids("player")).toEqual(["mine", "pub"]);
    expect(ids("p2")).toEqual(["pub", "theirs"]);
    expect(ids()).toEqual(["mine", "pub", "theirs"]);
  });

  test("visibility is the rule's: it changes no version", () => {
    const store = make();
    store.add(ruleOf("r1"), { text: TEXT });
    store.revise("r1", { label: "暂存的大成功", systems: ["coc7"], text: { dm: "v2" } });
    expect(store.setVisibility("r1", "public")).toMatchObject({ visibility: "public", version: 2 });
    expect(store.get("r1", 1)?.visibility).toBe("public");
    expect(store.list("p2").map((e) => e.id)).toEqual(["r1"]);
    expect(store.versions("r1")).toHaveLength(2);
  });
});

test("house rules survive a restart", () => {
  new SqliteHouseRuleStore(reopen()).add(ruleOf("r1"), { text: TEXT });
  new SqliteHouseRuleStore(reopen(), later).revise("r1", {
    label: "暂存的大成功",
    systems: ["coc7"],
    text: { dm: "v2" },
  });
  new SqliteHouseRuleStore(reopen()).setVisibility("r1", "public");
  const store = new SqliteHouseRuleStore(reopen());
  expect(store.get("r1")).toMatchObject({ version: 2, visibility: "public", text: { dm: "v2" } });
  expect(store.get("r1", 1)?.text).toEqual(TEXT);
});

describe("the 村规 page's actions", () => {
  function setup() {
    const store = new MemoryHouseRuleStore(later);
    let n = 0;
    const rules = createHouseRules({
      store,
      newId: () => `hr-${++n}`,
      now: () => new Date("2026-12-18T00:00:00.000Z"),
    });
    return { store, rules };
  }
  const draft = {
    label: " 暂存的大成功 ",
    systems: ["coc7"],
    dm: " 存起来 ",
    npc: "",
    chargen: "",
  };

  test("a new rule is the writer's, private, version 1; empty optional texts are left out", () => {
    const { rules } = setup();
    const r = rules.create("player", draft);
    expect(r).toEqual({
      ok: true,
      rule: {
        id: "hr-1",
        label: "暂存的大成功",
        systems: ["coc7"],
        ownerId: "player",
        visibility: "private",
        createdAt: "2026-12-18T00:00:00.000Z",
        version: 1,
        updatedAt: "2026-12-18T00:00:00.000Z",
        text: { dm: "存起来" },
      },
    });
  });

  test("what won't do is refused, and says why", () => {
    const { rules, store } = setup();
    const why = (body: unknown) => {
      const r = rules.create("player", body);
      return r.ok ? "saved" : r.reason;
    };
    expect(why({ ...draft, label: " " })).toBe("村规要有个名字。");
    expect(why({ ...draft, label: "长".repeat(41) })).toBe("名字最多 40 个字。");
    expect(why({ ...draft, systems: [] })).toBe("至少选一个适用的规则系统。");
    expect(why({ ...draft, systems: ["gurps"] })).toBe("不认识的规则系统：gurps。");
    expect(why({ ...draft, dm: "" })).toBe("给 DM 的规则文字不能空着。");
    expect(why({ ...draft, dm: "字".repeat(4001) })).toBe("给 DM 的规则文字最多 4000 字。");
    expect(why({ ...draft, npc: "字".repeat(2001) })).toBe("给 NPC 扮演者的文字最多 2000 字。");
    expect(why(null)).toBe("村规要有个名字。");
    expect(store.list()).toEqual([]);
  });

  test("only the owner edits or changes visibility; someone else's private rule isn't there", () => {
    const { rules, store } = setup();
    rules.create("player", draft);
    const edit = { ...draft, dm: "改过的" };
    expect(rules.revise("p2", "hr-1", edit)).toMatchObject({ ok: false, why: "missing" });
    expect(rules.setVisibility("p2", "hr-1", { visibility: "public" })).toMatchObject({
      ok: false,
      reason: "没有这条村规。",
    });
    expect(rules.setVisibility("player", "hr-1", { visibility: "public" })).toMatchObject({
      ok: true,
      rule: { visibility: "public" },
    });
    expect(rules.revise("p2", "hr-1", edit)).toMatchObject({
      ok: false,
      why: "not-yours",
      reason: "只有写这条村规的人能改它。",
    });
    expect(rules.setVisibility("player", "hr-1", { visibility: "everyone" })).toMatchObject({
      ok: false,
      reason: "可见范围只能是私人或公共。",
    });
    expect(rules.revise("player", "hr-1", { ...edit, note: "措辞" })).toMatchObject({
      ok: true,
      rule: { version: 2, text: { dm: "改过的" }, note: "措辞" },
    });
    expect(rules.revise("player", "hr-1", edit)).toMatchObject({
      ok: false,
      reason: "没有改动，没存新版本。",
    });
    expect(store.versions("hr-1")).toHaveLength(2);
    // The 机制村规 (#140) follow the written ones, everyone's.
    expect(rules.list("p2").map((r) => r.id)).toEqual(["hr-1", "stashed-critical"]);
  });
});

describe("the 村规 routes", () => {
  let server: RunningServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  test("list, create, edit, make public — as the asking player; refusals carry why", async () => {
    let n = 0;
    const rules = createHouseRules({
      store: new MemoryHouseRuleStore(later),
      newId: () => `hr-${++n}`,
      now: () => new Date("2026-12-18T00:00:00.000Z"),
    });
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => ({ actorId: actorId("u1"), name: "玩家", kind: "human" }),
      onInbound: () => {},
      houseRules: houseRulesApi(rules),
    });
    const as = (player: string) => async (path: string, body?: object) => {
      const r = await fetch(`${server!.url}/api/house-rules${path}`, {
        method: body ? "POST" : "GET",
        headers: { cookie: `hp=${player}` },
        ...(body && { body: JSON.stringify(body) }),
      });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };
    const me = as("p-1");
    const them = as("p-2");
    const made = await me("", { label: "不许 PVP", systems: ["coc7"], dm: "玩家之间不动手。" });
    expect(made).toMatchObject({
      status: 200,
      body: {
        id: "hr-1",
        systems: [{ id: "coc7", label: "CoC7" }],
        version: 1,
        visibility: "private",
        mine: true,
      },
    });
    expect(await me("", { label: "", systems: ["coc7"], dm: "x" })).toEqual({
      status: 400,
      body: { error: "村规要有个名字。" },
    });
    expect((await them("")).body).toMatchObject([{ id: "stashed-critical", mechanical: true }]);
    expect((await them("/hr-1", { label: "x", systems: ["coc7"], dm: "y" })).status).toBe(404);
    expect(
      (await me("/hr-1", { label: "不许 PVP", systems: ["coc7"], dm: "改过" })).body,
    ).toMatchObject({ version: 2 });
    expect((await me("/hr-1/visibility", { visibility: "public" })).body).toMatchObject({
      visibility: "public",
    });
    expect((await them("")).body).toMatchObject([
      { id: "hr-1", mine: false, version: 2 },
      { id: "stashed-critical", mine: false },
    ]);
    expect((await them("/hr-1/visibility", { visibility: "private" })).status).toBe(403);
  });
});
