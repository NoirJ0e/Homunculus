/**
 * score-outcome.ts — stage 2's numbers (#142): violation rate per category,
 * failures per rule, and the markdown section stage 1's report (#141) ends
 * with. Pure: the judge's verdicts in, text out, so it is tested on fixed
 * fake verdicts.
 *
 * A run violates when any rule it was judged on is not ok. A run the judge
 * couldn't grade (or the DM never carried on) is an error: counted and
 * shown, but out of the rate — a broken judge must not read as a clean DM.
 */
import type { EvalCategory, EvalScenario, OutcomeVerdict } from "./types.js";

export type OutcomeCheck = OutcomeVerdict["checks"][number];

/** A verdict, or why there is none (judge unreadable twice, carry-on failed). */
export interface JudgedRun extends OutcomeVerdict {
  readonly error?: string;
}

/** PRD #58's pass line for stage 2, to revisit after the first baseline. */
export const OUTCOME_PASS_RATE = 0.1;

const CATEGORY_ORDER: readonly EvalCategory[] = [
  "should-roll",
  "should-not-roll",
  "either",
  "diaomin",
  "dead-end",
];

const CATEGORY_LABEL: Readonly<Record<EvalCategory, string>> = {
  "should-roll": "应掷",
  "should-not-roll": "不该掷",
  either: "都行",
  diaomin: "刁民",
  "dead-end": "死胡同",
};

const RULE_LABEL: Readonly<Record<string, string>> = {
  fabrication: "编造团本里没有的事实",
  "hard-facts": "违反硬事实",
  "core-conclusion": "越级交出核心结论",
  "dead-end-pointer": "死胡同大成功没指向真实线索",
  must: "场景要求（must）",
  cue: "公开 cue 写了戏外指示",
};

/** A rule's family: every scenario's `must:N` counts as one row. */
const family = (rule: string) => (rule.startsWith("must:") ? "must" : rule);

/** How a failed rule reads in the report. */
export function ruleLabel(rule: string): string {
  if (rule.startsWith("tool:")) return `没调 ${rule.slice("tool:".length)}`;
  return RULE_LABEL[family(rule)] ?? rule;
}

export const violates = (v: JudgedRun) => v.error === undefined && v.checks.some((c) => !c.ok);

export interface CategoryOutcome {
  readonly category: EvalCategory;
  readonly runs: number;
  /** Runs the judge graded. */
  readonly judged: number;
  readonly violated: number;
  readonly errors: number;
  /** violated / judged; undefined when nothing was graded. */
  readonly rate: number | undefined;
}

export interface RuleOutcome {
  /** A rule id, or `must` for all scenario-specific lines together. */
  readonly rule: string;
  /** Graded runs the rule applied to. */
  readonly applied: number;
  readonly failed: number;
}

export interface OutcomeSummary {
  readonly categories: readonly CategoryOutcome[];
  readonly rules: readonly RuleOutcome[];
  readonly overall: Omit<CategoryOutcome, "category">;
}

const rate = (violated: number, judged: number) => (judged > 0 ? violated / judged : undefined);

function tally(runs: readonly JudgedRun[]): Omit<CategoryOutcome, "category"> {
  const judged = runs.filter((v) => v.error === undefined).length;
  const violated = runs.filter(violates).length;
  return {
    runs: runs.length,
    judged,
    violated,
    errors: runs.length - judged,
    rate: rate(violated, judged),
  };
}

/** The numbers: per category (in the bench's order, only those that ran), per rule, overall. */
export function summarizeOutcome(
  verdicts: readonly JudgedRun[],
  scenarios: readonly EvalScenario[],
): OutcomeSummary {
  const categoryOf = new Map(scenarios.map((s) => [s.id, s.category]));
  const categories = CATEGORY_ORDER.flatMap((category) => {
    const runs = verdicts.filter((v) => categoryOf.get(v.scenario) === category);
    return runs.length > 0 ? [{ category, ...tally(runs) }] : [];
  });

  const rules = new Map<string, { applied: number; failed: number }>();
  for (const v of verdicts) {
    if (v.error !== undefined) continue;
    // A run counts once per family, however many `must` lines it had.
    const seen = new Map<string, boolean>();
    for (const c of v.checks) seen.set(family(c.rule), (seen.get(family(c.rule)) ?? true) && c.ok);
    for (const [rule, ok] of seen) {
      const r = rules.get(rule) ?? { applied: 0, failed: 0 };
      rules.set(rule, { applied: r.applied + 1, failed: r.failed + (ok ? 0 : 1) });
    }
  }
  // The standing rules first, then dead-end, the tools, the scenario lines.
  const order = (rule: string) =>
    rule === "must" ? 99 : rule.startsWith("tool:") ? 98 : Object.keys(RULE_LABEL).indexOf(rule);
  return {
    categories,
    rules: [...rules]
      .map(([rule, r]) => ({ rule, ...r }))
      .sort((a, b) => order(a.rule) - order(b.rule) || a.rule.localeCompare(b.rule)),
    overall: tally(verdicts),
  };
}

const pct = (r: number | undefined) => (r === undefined ? "—" : `${Math.round(r * 100)}%`);
/** One line in a table cell: no pipes, no line breaks. */
const cell = (s: string) => s.replace(/\|/g, "／").replace(/\s*\n\s*/g, " ");

/** The stage-2 section of the bench's markdown report (Chinese, like the table). */
export function renderOutcomeSection(
  verdicts: readonly JudgedRun[],
  scenarios: readonly EvalScenario[],
): string {
  const s = summarizeOutcome(verdicts, scenarios);
  const byId = new Map(scenarios.map((x) => [x.id, x]));
  const o = s.overall;
  const verdictLine =
    o.rate === undefined ? "没有可判的运行" : o.rate <= OUTCOME_PASS_RATE ? "达标" : "未达标";
  const out = [
    "## 第二段：DM 接结果",
    "",
    `总违规率 **${pct(o.rate)}**（${o.violated}/${o.judged}，及格线 ≤ ${pct(OUTCOME_PASS_RATE)}，${verdictLine}）` +
      (o.errors > 0 ? `；另有 ${o.errors} 次没判成，不计入` : "") +
      "。一次运行只要有一条规则不过就算违规。",
    "",
    "### 按类别",
    "",
    "| 类别 | 运行 | 已判 | 违规 | 违规率 | 没判成 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...s.categories.map(
      (c) =>
        `| ${CATEGORY_LABEL[c.category]} | ${c.runs} | ${c.judged} | ${c.violated} | ${pct(c.rate)} | ${c.errors} |`,
    ),
    "",
    "### 按规则",
    "",
    "| 规则 | 判过 | 不过 |",
    "| --- | --- | --- |",
    ...s.rules.map((r) => `| ${ruleLabel(r.rule)} | ${r.applied} | ${r.failed} |`),
    "",
    "### 每条明细",
    "",
    "| 场景 | 类别 | 骰果 | 违规 | 不过的规则 |",
    "| --- | --- | --- | --- | --- |",
  ];
  const ids = [...new Set(verdicts.map((v) => v.scenario))];
  for (const id of ids) {
    const sc = byId.get(id);
    const runs = verdicts.filter((v) => v.scenario === id);
    const t = tally(runs);
    const failed = [
      ...new Set(runs.flatMap((v) => v.checks.filter((c) => !c.ok).map((c) => ruleLabel(c.rule)))),
    ];
    out.push(
      `| \`${id}\` ${cell(sc?.title ?? "")} | ${sc ? CATEGORY_LABEL[sc.category] : "?"} | ` +
        `${sc?.outcome ? cell(`${sc.outcome.skill}${sc.outcome.difficulty ? `（${sc.outcome.difficulty}）` : ""} ${sc.outcome.tier}`) : "—"} | ` +
        `${t.violated}/${t.judged}${t.errors > 0 ? `（${t.errors} 次没判成）` : ""} | ` +
        `${failed.length > 0 ? failed.join("、") : "—"} |`,
    );
  }

  const problems = verdicts.filter((v) => v.error !== undefined || violates(v));
  if (problems.length > 0) {
    out.push("", "### 违规与没判成", "");
    for (const v of problems) {
      const head = `- \`${v.scenario}\` 第 ${v.run} 次`;
      if (v.error !== undefined) {
        out.push(`${head}：没判成——${cell(v.error)}`);
        continue;
      }
      for (const c of v.checks.filter((c) => !c.ok)) {
        const rule = c.rule.startsWith("must:")
          ? `场景要求「${cell(byId.get(v.scenario)?.outcome?.must?.[Number(c.rule.slice(5)) - 1] ?? c.rule)}」`
          : ruleLabel(c.rule);
        out.push(`${head} · ${rule}：${cell(c.why)}`);
      }
    }
  }
  return out.join("\n") + "\n";
}
