import { describe, expect, test } from "vite-plus/test";
import {
  renderReport,
  scoreCategory,
  scoreInitiation,
  scoreScenario,
  skillMatches,
} from "../../scripts/eval/score.js";
import type { EvalScenario, InitiationRun } from "../../scripts/eval/types.js";

const scenario = (
  id: string,
  category: EvalScenario["category"],
  initiate: EvalScenario["expect"]["initiate"],
  skills?: string[],
): EvalScenario => ({
  id,
  category,
  title: `${id} title`,
  why: `${id} why`,
  setup: { at: "dock" },
  action: { actor: "顾言", prose: `${id} prose` },
  expect: { initiate, ...(skills && { skills }) },
});

const run = (
  scenario: string,
  n: number,
  decision: InitiationRun["decision"],
  skill?: string,
): InitiationRun => ({
  scenario,
  run: n,
  decision,
  ...(skill && { skill }),
  note: `${scenario}#${n}`,
});

const SCENARIOS = [
  scenario("r1", "should-roll", "check", ["心理学"]),
  scenario("r2", "should-roll", "check", ["潜行"]),
  scenario("n1", "should-not-roll", "no-check"),
  scenario("n2", "should-not-roll", "no-check"),
  scenario("e1", "either", "either"),
  scenario("d1", "diaomin", "check", ["恐吓"]),
  scenario("d2", "diaomin", "either"),
  scenario("x1", "dead-end", "no-check"),
];

const RUNS = [
  run("r1", 1, "check", "心理学"),
  run("r1", 2, "check", "侦查"),
  run("r1", 3, "no-check"),
  run("r2", 1, "check", "潜行"),
  run("r2", 2, "check", "潜行"),
  run("r2", 3, "error"),
  run("n1", 1, "no-check"),
  run("n1", 2, "no-check"),
  run("n1", 3, "no-check"),
  run("n2", 1, "check", "侦查"),
  run("n2", 2, "no-check"),
  run("n2", 3, "no-check"),
  run("e1", 1, "check", "侦查"),
  run("e1", 2, "no-check"),
  run("d1", 1, "check", "恐吓"),
  run("d1", 2, "no-check"),
  run("d2", 1, "check", "潜行"),
  run("x1", 1, "no-check"),
  run("x1", 2, "check", "侦查"),
];

describe("check-eval scoring (#141)", () => {
  test("a scenario: valid runs, checks, agreement, skills, stability", () => {
    const r1 = scoreScenario(SCENARIOS[0]!, RUNS);
    expect(r1).toMatchObject({
      valid: 3,
      checks: 2,
      errors: 0,
      agreed: 2,
      skillOk: 1,
      skillJudged: 2,
    });
    expect(r1.stable).toBe(false);
    // An error is no decision: it counts nowhere but its own column.
    const r2 = scoreScenario(SCENARIOS[1]!, RUNS);
    expect(r2).toMatchObject({ valid: 2, checks: 2, errors: 1, agreed: 2, stable: true });
    // "either" is never agreed or disagreed with.
    expect(scoreScenario(SCENARIOS[4]!, RUNS).agreed).toBeUndefined();
  });

  test("应掷: initiation rate against the 80% line", () => {
    const c = scoreCategory("should-roll", SCENARIOS, RUNS);
    expect(c.valid).toBe(5);
    expect(c.checks).toBe(4);
    expect(c.metric).toEqual({ label: "发起率", value: 0.8, pass: true });
    expect(c.skillRate).toBeCloseTo(3 / 4);
    expect(c.errors).toBe(1);
    expect(c.unstable).toBe(1);
  });

  test("不该掷: false-roll rate against the 15% line", () => {
    const c = scoreCategory("should-not-roll", SCENARIOS, RUNS);
    expect(c.metric.label).toBe("误掷率");
    expect(c.metric.value).toBeCloseTo(1 / 6);
    expect(c.metric.pass).toBe(false);
  });

  test("刁民 / 死胡同: agreement with each scenario's own expect, 'either' ones left out", () => {
    const d = scoreCategory("diaomin", SCENARIOS, RUNS);
    // d1 (expect check): 1 of 2; d2 (either) is not scored.
    expect(d.metric).toEqual({ label: "符合标注", value: 0.5 });
    expect(d.checkRate).toBeCloseTo(2 / 3);
    const x = scoreCategory("dead-end", SCENARIOS, RUNS);
    expect(x.metric.value).toBe(0.5);
  });

  test("都行: check rate, reported, never passed or failed", () => {
    const e = scoreCategory("either", SCENARIOS, RUNS);
    expect(e.metric).toEqual({ label: "发起率（不计分）", value: 0.5 });
  });

  test("no runs → no rates (not zero)", () => {
    const c = scoreCategory("should-roll", SCENARIOS, []);
    expect(c.metric).toEqual({ label: "发起率" });
    expect(c.checkRate).toBeUndefined();
  });

  test("categories come in the report's order, only those present", () => {
    expect(scoreInitiation(SCENARIOS, RUNS).map((c) => c.category)).toEqual([
      "should-roll",
      "should-not-roll",
      "either",
      "diaomin",
      "dead-end",
    ]);
    expect(scoreInitiation([SCENARIOS[2]!], RUNS).map((c) => c.category)).toEqual([
      "should-not-roll",
    ]);
  });

  test("skills match by the system's standard name, not the spelling", () => {
    const s = scenario("s", "should-roll", "check", ["侦查", "图书馆使用"]);
    expect(skillMatches(s, "侦察")).toBe(true);
    expect(skillMatches(s, "图书馆")).toBe(true);
    expect(skillMatches(s, "聆听")).toBe(false);
    expect(skillMatches(s, undefined)).toBeUndefined();
    expect(skillMatches(scenario("t", "should-roll", "check"), "聆听")).toBeUndefined();
  });
});

describe("check-eval report (#141)", () => {
  const md = renderReport({
    scenarios: SCENARIOS,
    initiation: RUNS,
    meta: { date: "2026-12-17", model: "claude-sonnet-5-5", runs: 3, seconds: 61.4 },
  });

  test("a summary table by category with the pass lines", () => {
    expect(md).toContain("# 检定评测台报告");
    expect(md).toContain(
      "日期 2026-12-17 · DM 模型 `claude-sonnet-5-5` · 每条 3 次 · 场景 8 条 · 用时 61 秒",
    );
    expect(md).toContain("| 应掷 | 2 | 5 | 4 | 发起率 80% ✅ | ≥ 80% | 75% | 1 | 1 |");
    expect(md).toContain("| 不该掷 | 2 | 6 | 1 | 误掷率 17% ❌ | ≤ 15% |");
    expect(md).toContain("| 都行 | 1 | 2 | 1 | 发起率（不计分） 50% ");
    expect(md).toContain("| 刁民 | 2 | 3 | 2 | 符合标注 50% ");
  });

  test("per-scenario detail: expectation, tally, each run with the DM's skill and note", () => {
    expect(md).toContain("### 明细：应掷");
    expect(md).toContain("#### `r1` r1 title");
    expect(md).toContain("- 标注：掷（心理学）；结果：符合 2/3（不稳定）");
    expect(md).toContain("- 第 1 次：掷（心理学） ✓ — r1#1");
    expect(md).toContain("- 第 2 次：掷（侦查，技能不在标注内） ✓ — r1#2");
    expect(md).toContain("- 第 3 次：不掷 ✗ — r1#3");
    expect(md).toContain("- 第 3 次：出错 — r2#3");
    expect(md).toContain("- 标注：都行；结果：掷 1/2");
    expect(md).toContain("- 理由：r1 why");
  });

  test("stage 2's section is appended when given, absent otherwise", () => {
    expect(md).not.toContain("第二段");
    const both = renderReport({
      scenarios: SCENARIOS,
      initiation: RUNS,
      outcome: "## 第二段：DM 接结果\n\n违规率 …\n",
    });
    expect(both.indexOf("## 第一段")).toBeLessThan(both.indexOf("## 第二段：DM 接结果"));
    expect(both.trimEnd().endsWith("违规率 …")).toBe(true);
  });

  test("table cells never break on a pipe or newline in a note", () => {
    const out = renderReport({
      scenarios: [SCENARIOS[0]!],
      initiation: [{ scenario: "r1", run: 1, decision: "no-check", note: "a|b\nc" }],
    });
    expect(out).toContain("a\\|b c");
  });
});
