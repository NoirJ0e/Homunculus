import { describe, expect, test } from "vite-plus/test";
import type { Scenario } from "../src/domain/scenario.js";
import { ScenarioPrep, SECTIONS } from "../src/runtime/scenario-prep.js";
import { prepTools, PREP_TOOLS } from "../src/adapters/agent-sdk/prep-mcp.js";
import { buildPrepPrompt } from "../src/adapters/agent-sdk/prep-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0017 / #93 — a 母本 written section by section, finished only when the
// engine accepts it.

const writeAll = (p: ScenarioPrep, s: Scenario = SCENARIO) => {
  for (const k of SECTIONS) p.write(k, s[k] as never);
};

describe("ScenarioPrep", () => {
  test("sections in any order; check names what is missing", () => {
    const p = new ScenarioPrep();
    expect(p.write("npcs", SCENARIO.npcs)).toMatch(/^已写入「人物」。还没写：标题、基调、真相/);
    const r = p.check();
    expect(r.ok).toBe(false);
    expect(r.text).toContain("还没写：标题");
    expect(p.finish().ok).toBe(false);
  });

  test("a whole valid scenario checks and finishes", () => {
    const p = new ScenarioPrep();
    writeAll(p);
    expect(p.check()).toMatchObject({ ok: true });
    const done = p.finish();
    expect(done.ok && done.scenario).toEqual(SCENARIO);
  });

  test("violations come back with reasons; a rewrite fixes them", () => {
    const p = new ScenarioPrep();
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

  test("one writer per section, plus check and finish", () => {
    const tools = prepTools(new ScenarioPrep(), () => {});
    expect(tools.map((t) => t.name)).toEqual([
      ...SECTIONS.map((s) => `write_${s}`),
      "check",
      "finish",
    ]);
    expect(PREP_TOOLS).toHaveLength(SECTIONS.length + 2);
  });

  test("finish hands over the scenario only once it passes", async () => {
    let finished: Scenario | undefined;
    const prep = new ScenarioPrep();
    const tools = prepTools(prep, (s) => (finished = s));
    expect(await call(tools, "finish")).toMatchObject({ isError: true });
    for (const k of SECTIONS) await call(tools, `write_${k}`, { value: SCENARIO[k] });
    expect(await call(tools, "check")).not.toHaveProperty("isError");
    await call(tools, "finish");
    expect(finished?.title).toBe("雾港账本");
  });
});

test("the prompt carries the seed and the principles, not any investigator", () => {
  const p = buildPrepPrompt({ premise: "钢琴师失踪", tone: "上海克系", desiredClimax: "废船召唤" });
  expect(p).toContain("前提：钢琴师失踪");
  expect(p).toContain("备局面，不备剧情");
  expect(p).toContain("至少 3 条线索");
  expect(p).toContain("核心线索不设检定");
  expect(p).toContain("不要写具体的调查员");
});
