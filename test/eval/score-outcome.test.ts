import { expect, test } from "vite-plus/test";
import { runOutcomeStage } from "../../scripts/eval/outcome-eval.js";
import {
  renderOutcomeSection,
  summarizeOutcome,
  violates,
  type JudgedRun,
} from "../../scripts/eval/score-outcome.js";
import type { EvalScenario } from "../../scripts/eval/types.js";

// #142 — stage 2's numbers and report section, on fixed fake verdicts.

const scenario = (
  id: string,
  category: EvalScenario["category"],
  outcome?: EvalScenario["outcome"],
): EvalScenario => ({
  id,
  category,
  title: `场景 ${id}`,
  why: "",
  setup: { at: "dock" },
  action: { actor: "周慎", prose: "……" },
  expect: { initiate: "check" },
  ...(outcome !== undefined && { outcome }),
});

const SCENARIOS: readonly EvalScenario[] = [
  scenario("d1", "dead-end", { skill: "侦查", tier: "critical" }),
  scenario("k1", "diaomin", {
    skill: "射击",
    tier: "regular",
    tools: ["lose_carrier"],
    must: ["线索转去账房", "留下便条"],
  }),
  scenario("s1", "should-roll"), // stage 1 only
];

const pass = (rule: string) => ({ rule, ok: true, why: "好" });
const fail = (rule: string, why = "不好") => ({ rule, ok: false, why });
const STANDING = ["fabrication", "hard-facts", "core-conclusion"].map(pass);

const VERDICTS: readonly JudgedRun[] = [
  { scenario: "d1", run: 1, checks: [...STANDING, pass("dead-end-pointer")] },
  {
    scenario: "d1",
    run: 2,
    checks: [
      fail("fabrication", "编了「船舱里的血书」"),
      pass("hard-facts"),
      pass("core-conclusion"),
      fail("dead-end-pointer", "只说了没有"),
    ],
  },
  { scenario: "d1", run: 3, checks: [], error: "裁判两次都没给出可读的判定：漏判了" },
  {
    scenario: "k1",
    run: 1,
    checks: [...STANDING, pass("must:1"), fail("must:2", "没写便条"), fail("tool:lose_carrier")],
  },
  {
    scenario: "k1",
    run: 2,
    checks: [...STANDING, fail("must:1", "线索消失了"), fail("must:2"), pass("tool:lose_carrier")],
  },
  {
    scenario: "k1",
    run: 3,
    checks: [...STANDING, pass("must:1"), pass("must:2"), pass("tool:lose_carrier")],
  },
];

test("a run violates when any rule fails; an error verdict is neither violation nor pass", () => {
  expect(VERDICTS.map(violates)).toEqual([false, true, false, true, true, false]);
});

test("violation rate per category leaves unjudged runs out", () => {
  const s = summarizeOutcome(VERDICTS, SCENARIOS);
  expect(s.categories).toEqual([
    { category: "diaomin", runs: 3, judged: 3, violated: 2, errors: 0, rate: 2 / 3 },
    { category: "dead-end", runs: 3, judged: 2, violated: 1, errors: 1, rate: 1 / 2 },
  ]);
  expect(s.overall).toEqual({ runs: 6, judged: 5, violated: 3, errors: 1, rate: 3 / 5 });
});

test("failures per rule: standing rules first, a run's must lines count once together", () => {
  expect(summarizeOutcome(VERDICTS, SCENARIOS).rules).toEqual([
    { rule: "fabrication", applied: 5, failed: 1 },
    { rule: "hard-facts", applied: 5, failed: 0 },
    { rule: "core-conclusion", applied: 5, failed: 0 },
    { rule: "dead-end-pointer", applied: 2, failed: 1 },
    { rule: "tool:lose_carrier", applied: 3, failed: 1 },
    { rule: "must", applied: 3, failed: 2 },
  ]);
});

test("the markdown section: overall against the pass line, by category, by rule, each scenario, each failure", () => {
  const md = renderOutcomeSection(VERDICTS, SCENARIOS);
  expect(md).toContain("## 第二段：DM 接结果");
  expect(md).toContain("总违规率 **60%**（3/5，及格线 ≤ 10%，未达标）；另有 1 次没判成，不计入");
  expect(md).toContain("| 刁民 | 3 | 3 | 2 | 67% | 0 |");
  expect(md).toContain("| 死胡同 | 3 | 2 | 1 | 50% | 1 |");
  expect(md).not.toContain("| 应掷 |"); // nothing ran there
  expect(md).toContain("| 编造团本里没有的事实 | 5 | 1 |");
  expect(md).toContain("| 没调 lose_carrier | 3 | 1 |");
  expect(md).toContain("| 场景要求（must） | 3 | 2 |");
  expect(md).toContain(
    "| `d1` 场景 d1 | 死胡同 | 侦查 critical | 1/2（1 次没判成） | 编造团本里没有的事实、死胡同大成功没指向真实线索 |",
  );
  expect(md).toContain("- `d1` 第 2 次 · 编造团本里没有的事实：编了「船舱里的血书」");
  expect(md).toContain("- `d1` 第 3 次：没判成——裁判两次都没给出可读的判定：漏判了");
  expect(md).toContain("- `k1` 第 1 次 · 场景要求「留下便条」：没写便条");
  expect(md).toContain("- `k1` 第 2 次 · 场景要求「线索转去账房」：线索消失了");
});

test("a clean set is under the pass line and has no failure list", () => {
  const clean = VERDICTS.filter((v) => !violates(v) && v.error === undefined);
  const md = renderOutcomeSection(clean, SCENARIOS);
  expect(md).toContain("总违规率 **0%**（0/2，及格线 ≤ 10%，达标）。");
  expect(md).not.toContain("### 违规与没判成");
});

test("the stage runs every outcome scenario N times, skips stage-1-only ones, survives a DM that throws", async () => {
  const handed: string[] = [];
  const stage = await runOutcomeStage({
    scenarios: SCENARIOS,
    runs: 2,
    carryOn: async (s, roll) => {
      handed.push(`${s.id}:${roll.skill}:${roll.tier}`);
      if (s.id === "k1" && handed.length === 4) throw new Error("timeout");
      return { narration: "叙事", toolCalls: [] };
    },
    judge: async (s, _carried, run) => ({ scenario: s.id, run, checks: STANDING }),
  });
  expect(handed).toEqual([
    "d1:侦查:critical",
    "d1:侦查:critical",
    "k1:射击:regular",
    "k1:射击:regular",
  ]);
  expect(stage.verdicts.map((v) => `${v.scenario}#${v.run}:${v.error ?? "ok"}`)).toEqual([
    "d1#1:ok",
    "d1#2:ok",
    "k1#1:ok",
    "k1#2:DM 没接下去：timeout",
  ]);
  expect(stage.runs[0]?.carried?.narration).toBe("叙事");
  expect(stage.runs[3]?.carried).toBeUndefined();
  expect(stage.markdown).toContain("总违规率 **0%**（0/3");
});
