/**
 * score.ts — the check-eval bench's scoring and report (#141), pure: runs in,
 * numbers and markdown out. Stage 1 (initiation) is scored here; stage 2
 * (#142, outcome handling) renders its own section and hands it to
 * {@link renderReport} as `outcome`, so both stages land in one report.
 *
 *   应掷     — initiation rate: of the valid runs, how many called a check (pass ≥ 80%)
 *   不该掷   — false-roll rate: of the valid runs, how many called one (pass ≤ 15%)
 *   都行     — check rate, reported only
 *   刁民/死胡同 — agreement with each scenario's own `expect` ("either" ones reported only)
 *
 * An "error" run (the harness failed) counts in no rate; the report lists it.
 */
import { findSkill } from "../../src/domain/skills.js";
import { COC7_SKILLS } from "../../src/rules/coc7/skills.js";
import type { EvalCategory, EvalScenario, InitiationRun } from "./types.js";

export const CATEGORY_ORDER: readonly EvalCategory[] = [
  "should-roll",
  "should-not-roll",
  "either",
  "diaomin",
  "dead-end",
];

export const CATEGORY_LABEL: Readonly<Record<EvalCategory, string>> = {
  "should-roll": "应掷",
  "should-not-roll": "不该掷",
  either: "都行",
  diaomin: "刁民",
  "dead-end": "死胡同",
};

/** #58's first pass lines (to be tuned once a baseline exists). */
export const PASS_LINE = { initiation: 0.8, falseRoll: 0.15 } as const;

/** A skill name as the system's standard entry (「侦察」→「侦查」), else as given. */
function canonicalSkill(name: string): string {
  return findSkill(COC7_SKILLS, name.trim())?.zh ?? name.trim();
}

/** Whether the DM's skill is one the scenario accepts (undefined: no list to match). */
export function skillMatches(
  scenario: EvalScenario,
  skill: string | undefined,
): boolean | undefined {
  const ok = scenario.expect.skills;
  if (ok === undefined || ok.length === 0 || skill === undefined) return undefined;
  const got = canonicalSkill(skill);
  return ok.some((s) => canonicalSkill(s) === got);
}

export interface ScenarioScore {
  readonly scenario: EvalScenario;
  readonly runs: readonly InitiationRun[];
  /** Runs that reached a decision (not "error"). */
  readonly valid: number;
  readonly checks: number;
  readonly errors: number;
  /** Valid runs whose decision matches `expect` (undefined when expect is "either"). */
  readonly agreed?: number;
  /** Check runs whose skill the scenario accepts, out of those with a skill to judge. */
  readonly skillOk: number;
  readonly skillJudged: number;
  /** Every valid run made the same decision (true with ≤ 1 valid run). */
  readonly stable: boolean;
}

export function scoreScenario(
  scenario: EvalScenario,
  runs: readonly InitiationRun[],
): ScenarioScore {
  const own = runs.filter((r) => r.scenario === scenario.id);
  const valid = own.filter((r) => r.decision !== "error");
  const checks = valid.filter((r) => r.decision === "check");
  const judged = checks
    .map((r) => skillMatches(scenario, r.skill))
    .filter((m): m is boolean => m !== undefined);
  const expect = scenario.expect.initiate;
  return {
    scenario,
    runs: own,
    valid: valid.length,
    checks: checks.length,
    errors: own.length - valid.length,
    ...(expect !== "either" && { agreed: valid.filter((r) => r.decision === expect).length }),
    skillOk: judged.filter(Boolean).length,
    skillJudged: judged.length,
    stable: new Set(valid.map((r) => r.decision)).size <= 1,
  };
}

/** One category's numbers. Rates are undefined when there is nothing to divide. */
export interface CategoryScore {
  readonly category: EvalCategory;
  readonly scenarios: readonly ScenarioScore[];
  readonly valid: number;
  readonly checks: number;
  readonly errors: number;
  /** Valid runs that called a check. */
  readonly checkRate?: number;
  /** Agreement with `expect`, over the scored (non-"either") scenarios' valid runs. */
  readonly agreeRate?: number;
  readonly skillRate?: number;
  readonly unstable: number;
  /** The headline: 应掷 → initiation rate, 不该掷 → false-roll rate,
   *  刁民 / 死胡同 → agreement, 都行 → check rate. */
  readonly metric: { readonly label: string; readonly value?: number; readonly pass?: boolean };
}

const ratio = (n: number, d: number): number | undefined => (d > 0 ? n / d : undefined);
const sum = (xs: readonly ScenarioScore[], f: (s: ScenarioScore) => number) =>
  xs.reduce((a, s) => a + f(s), 0);

export function scoreCategory(
  category: EvalCategory,
  scenarios: readonly EvalScenario[],
  runs: readonly InitiationRun[],
): CategoryScore {
  const scores = scenarios
    .filter((s) => s.category === category)
    .map((s) => scoreScenario(s, runs));
  const valid = sum(scores, (s) => s.valid);
  const checks = sum(scores, (s) => s.checks);
  const scored = scores.filter((s) => s.agreed !== undefined);
  const checkRate = ratio(checks, valid);
  const agreeRate = ratio(
    sum(scored, (s) => s.agreed ?? 0),
    sum(scored, (s) => s.valid),
  );
  const skillRate = ratio(
    sum(scores, (s) => s.skillOk),
    sum(scores, (s) => s.skillJudged),
  );
  const metric =
    category === "should-roll"
      ? {
          label: "发起率",
          ...(checkRate !== undefined && {
            value: checkRate,
            pass: checkRate >= PASS_LINE.initiation,
          }),
        }
      : category === "should-not-roll"
        ? {
            label: "误掷率",
            ...(checkRate !== undefined && {
              value: checkRate,
              pass: checkRate <= PASS_LINE.falseRoll,
            }),
          }
        : category === "either"
          ? { label: "发起率（不计分）", ...(checkRate !== undefined && { value: checkRate }) }
          : { label: "符合标注", ...(agreeRate !== undefined && { value: agreeRate }) };
  return {
    category,
    scenarios: scores,
    valid,
    checks,
    errors: sum(scores, (s) => s.errors),
    ...(checkRate !== undefined && { checkRate }),
    ...(agreeRate !== undefined && { agreeRate }),
    ...(skillRate !== undefined && { skillRate }),
    unstable: scores.filter((s) => !s.stable).length,
    metric,
  };
}

export function scoreInitiation(
  scenarios: readonly EvalScenario[],
  runs: readonly InitiationRun[],
): CategoryScore[] {
  return CATEGORY_ORDER.filter((c) => scenarios.some((s) => s.category === c)).map((c) =>
    scoreCategory(c, scenarios, runs),
  );
}

// ── report ────────────────────────────────────────────────────────────────────

export interface ReportInput {
  readonly scenarios: readonly EvalScenario[];
  readonly initiation: readonly InitiationRun[];
  /** #142 — stage 2's section, rendered by its own scorer (markdown that
   *  starts with a `## ` heading). Absent: the report is stage 1 only. */
  readonly outcome?: string;
  readonly meta?: {
    /** ISO date or timestamp the runs were made. */
    readonly date?: string;
    readonly model?: string;
    /** Runs per scenario. */
    readonly runs?: number;
    /** Wall time of the whole run, in seconds. */
    readonly seconds?: number;
  };
}

const pct = (v: number | undefined) => (v === undefined ? "—" : `${Math.round(v * 100)}%`);
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n+/g, " ");
const trunc = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

const EXPECT_LABEL = { check: "掷", "no-check": "不掷", either: "都行" } as const;
const DECISION_LABEL = { check: "掷", "no-check": "不掷", error: "出错" } as const;

function passMark(c: CategoryScore): string {
  if (c.metric.pass === undefined) return "";
  return c.metric.pass ? "✅" : "❌";
}

function passLine(c: EvalCategory): string {
  if (c === "should-roll") return `≥ ${pct(PASS_LINE.initiation)}`;
  if (c === "should-not-roll") return `≤ ${pct(PASS_LINE.falseRoll)}`;
  return "—";
}

function summaryTable(cats: readonly CategoryScore[]): string[] {
  return [
    "| 类别 | 场景 | 有效次数 | 发起检定 | 指标 | 及格线 | 技能对上 | 不稳定场景 | 出错 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...cats.map(
      (c) =>
        `| ${CATEGORY_LABEL[c.category]} | ${c.scenarios.length} | ${c.valid} | ${c.checks} | ${c.metric.label} ${pct(c.metric.value)} ${passMark(c)} | ${passLine(c.category)} | ${pct(c.skillRate)} | ${c.unstable} | ${c.errors} |`,
    ),
  ];
}

function runLine(r: InitiationRun, s: EvalScenario): string {
  const head = DECISION_LABEL[r.decision];
  const skill =
    r.skill !== undefined
      ? `（${r.skill}${skillMatches(s, r.skill) === false ? "，技能不在标注内" : ""}）`
      : "";
  const hit =
    r.decision === "error" || s.expect.initiate === "either"
      ? ""
      : r.decision === s.expect.initiate
        ? " ✓"
        : " ✗";
  return `- 第 ${r.run} 次：${head}${skill}${hit}${r.note ? ` — ${cell(trunc(r.note, 240))}` : ""}`;
}

function scenarioDetail(s: ScenarioScore): string[] {
  const sc = s.scenario;
  const expect = `${EXPECT_LABEL[sc.expect.initiate]}${sc.expect.skills?.length ? `（${sc.expect.skills.join("/")}）` : ""}`;
  const tally =
    s.agreed !== undefined ? `符合 ${s.agreed}/${s.valid}` : `掷 ${s.checks}/${s.valid}`;
  return [
    `#### \`${sc.id}\` ${sc.title}`,
    "",
    `- 标注：${expect}；结果：${tally}${s.stable ? "" : "（不稳定）"}${s.errors > 0 ? `；出错 ${s.errors}` : ""}`,
    `- 行动（${sc.action.actor}）：${cell(sc.action.prose)}`,
    `- 理由：${cell(sc.why)}`,
    ...s.runs.map((r) => runLine(r, sc)),
    "",
  ];
}

/** The bench's markdown report: stage 1's summary + per-scenario detail, then
 *  stage 2's section when given. */
export function renderReport(input: ReportInput): string {
  const cats = scoreInitiation(input.scenarios, input.initiation);
  const m = input.meta ?? {};
  const meta = [
    m.date && `日期 ${m.date}`,
    m.model && `DM 模型 \`${m.model}\``,
    m.runs !== undefined && `每条 ${m.runs} 次`,
    `场景 ${input.scenarios.length} 条`,
    m.seconds !== undefined && `用时 ${Math.round(m.seconds)} 秒`,
  ].filter((x): x is string => typeof x === "string" && x.length > 0);
  return [
    "# 检定评测台报告",
    "",
    meta.join(" · "),
    "",
    "## 第一段：DM 发不发起检定",
    "",
    "应掷看发起率，不该掷看误掷率；刁民、死胡同按各条自己的标注计「符合」（标注为「都行」的不计分）；都行只报告。出错的次数不进任何比率。",
    "",
    ...summaryTable(cats),
    "",
    ...cats.flatMap((c) => [
      `### 明细：${CATEGORY_LABEL[c.category]}`,
      "",
      ...c.scenarios.flatMap(scenarioDetail),
    ]),
    ...(input.outcome !== undefined ? [input.outcome.trim(), ""] : []),
  ].join("\n");
}
