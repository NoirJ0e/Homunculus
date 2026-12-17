import { describe, expect, test } from "vite-plus/test";
import type { Scenario } from "../src/domain/scenario.js";
import { LIST_SECTIONS, ScenarioPrep, sectionsOf } from "../src/runtime/scenario-prep.js";
import { prepToolNames, prepTools } from "../src/adapters/agent-sdk/prep-mcp.js";
import { buildPrepPrompt } from "../src/adapters/agent-sdk/prep-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #93 — a 母本 written section by section, finished only when the
// engine accepts it.

const writeAll = (p: ScenarioPrep, s: Scenario = SCENARIO) => {
  for (const k of sectionsOf(s.system)) p.write(k, s[k] as never);
};

describe("ScenarioPrep", () => {
  test("sections in any order; check names what is missing", () => {
    const p = new ScenarioPrep("coc7");
    expect(p.write("npcs", SCENARIO.npcs)).toMatch(/^已写入「人物」。还没写：标题、基调、真相/);
    const r = p.check();
    expect(r.ok).toBe(false);
    expect(r.text).toContain("还没写：标题");
    expect(p.finish().ok).toBe(false);
  });

  test("a whole valid scenario checks and finishes", () => {
    const p = new ScenarioPrep("coc7");
    writeAll(p);
    expect(p.check()).toMatchObject({ ok: true });
    const done = p.finish();
    expect(done.ok && done.scenario).toEqual(SCENARIO);
  });

  test("list sections take one item at a time, upserted by id; remove drops one", () => {
    const p = new ScenarioPrep("coc7");
    const [a, b] = SCENARIO.npcs;
    expect(p.put("npcs", a!)).toBe("已加入人物「butler」（现有 1 条）。");
    expect(p.put("npcs", b!)).toBe("已加入人物「priest」（现有 2 条）。");
    expect(p.put("npcs", { ...a!, name: "沈老管家" })).toBe("已替换人物「butler」（现有 2 条）。");
    expect(p.remove("npcs", "priest")).toBe("已删除人物「priest」。");
    expect(p.remove("npcs", "priest")).toBe("人物里没有「priest」。");
    expect(p.render()).toContain("沈老管家");
    expect(p.render()).not.toContain("林神父");
  });

  test("violations come back with reasons; a rewrite fixes them", () => {
    const p = new ScenarioPrep("coc7");
    writeAll(p, { ...SCENARIO, proactive: [] });
    const r = p.check();
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(
      /校验没通过（\d+ 处）[\s\S]*\[proactive\] 核心结论「r1」没有主动节点兜底/,
    );
    expect(p.finish().ok).toBe(false);
    p.write("proactive", SCENARIO.proactive);
    expect(p.finish().ok).toBe(true);
    expect(p.checkCount).toBe(3);
  });
});

describe("prep tools", () => {
  const call = async (tools: ReturnType<typeof prepTools>, name: string, args: unknown = {}) =>
    tools.find((t) => t.name === name)!.handler(args as never, undefined);

  test("short sections are written whole, lists item by item, plus read_draft/check/finish", () => {
    const names = prepTools(new ScenarioPrep("coc7"), () => {}).map((t) => t.name);
    for (const s of LIST_SECTIONS.filter((x) => x !== "hooks")) {
      expect(names).toContain(`put_${s}`);
      expect(names).toContain(`remove_${s}`);
      expect(names).not.toContain(`write_${s}`);
    }
    expect(names).toContain("write_truth");
    expect(names).not.toContain("put_hooks"); // only an adaptation writes hooks
    expect(names.slice(-3)).toEqual(["read_draft", "check", "finish"]);
    expect(prepToolNames("coc7").map((t) => t.replace("mcp__prep__", ""))).toEqual(names);
  });

  test("finish hands over the scenario only once it passes", async () => {
    let finished: Scenario | undefined;
    const prep = new ScenarioPrep("coc7");
    const tools = prepTools(prep, (s) => (finished = s));
    expect(await call(tools, "finish")).toMatchObject({ isError: true });
    for (const k of sectionsOf("coc7"))
      if (k !== "hooks" && (LIST_SECTIONS as readonly string[]).includes(k))
        for (let i = 0; i < (SCENARIO[k] as unknown[]).length; i += 5)
          await call(tools, `put_${k}`, { items: (SCENARIO[k] as unknown[]).slice(i, i + 5) });
      else await call(tools, `write_${k}`, { value: SCENARIO[k] });
    expect(await call(tools, "check")).not.toHaveProperty("isError");
    await call(tools, "finish");
    expect(finished?.title).toBe("雾港账本");
  });
});

test("the prompt carries the seed and the principles, not any investigator", () => {
  const p = buildPrepPrompt({
    system: "coc7",
    premise: "钢琴师失踪",
    tone: "上海克系",
    desiredClimax: "废船召唤",
  });
  expect(p).toContain("前提：钢琴师失踪");
  expect(p).toContain("备局面，不备剧情");
  expect(p).toContain("至少 3 条线索");
  expect(p).toContain("核心线索不设检定");
  expect(p).toContain("不要写具体的调查员");
});

test("a put writes a small batch and reports each item", async () => {
  const prep = new ScenarioPrep("coc7");
  const put = prepTools(prep, () => {}).find((t) => t.name === "put_npcs")!;
  const r = JSON.stringify(await put.handler({ items: SCENARIO.npcs } as never, undefined));
  expect(r).toContain("已加入人物「butler」");
  expect(r).toContain("已加入人物「priest」（现有 2 条）");
});
