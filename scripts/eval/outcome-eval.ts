/**
 * outcome-eval.ts — stage 2 of the check-eval bench (#142): for every
 * scenario with an `outcome`, hand the DM that roll result, let it carry on,
 * and have the judge grade it; N runs each, then the markdown section.
 *
 * The DM side (`carryOn`) is stage 1's harness (#141) and the judge holds the
 * book; both are passed in, so the loop runs on fakes in tests and on the
 * real DM by hand (never in CI):
 *
 *   node --env-file=.env --import vite-plus/register scripts/eval/outcome-eval.ts [--runs 3]
 */
import { pathToFileURL } from "node:url";
import type { Carried } from "./judge.js";
import { renderOutcomeSection, type JudgedRun } from "./score-outcome.js";
import type { EvalScenario } from "./types.js";

/** The DM carrying on from a forced roll result (#141's harness). */
export type CarryOn = (
  scenario: EvalScenario,
  roll: { readonly skill: string; readonly tier: string },
) => Promise<Carried>;

/** Grades one run (the real one: `judgeOutcome` with the book). */
export type Judge = (scenario: EvalScenario, carried: Carried, run: number) => Promise<JudgedRun>;

export interface OutcomeRun {
  readonly scenario: string;
  readonly run: number;
  /** What the DM did; absent when carrying on failed. */
  readonly carried?: Carried;
  readonly verdict: JudgedRun;
}

export interface OutcomeStage {
  readonly runs: readonly OutcomeRun[];
  readonly verdicts: readonly JudgedRun[];
  /** The report section, for stage 1's markdown to end with. */
  readonly markdown: string;
}

/**
 * Runs stage 2: scenarios without an `outcome` are skipped; runs are 1-based
 * and sequential (each is a real DM and a real judge). A DM that throws gets
 * an error verdict, not a pass, and the stage goes on.
 */
export async function runOutcomeStage(o: {
  readonly scenarios: readonly EvalScenario[];
  readonly runs: number;
  readonly carryOn: CarryOn;
  readonly judge: Judge;
  /** Each run as it lands (progress). */
  readonly onRun?: (r: OutcomeRun) => void;
}): Promise<OutcomeStage> {
  const runs: OutcomeRun[] = [];
  for (const scenario of o.scenarios) {
    const outcome = scenario.outcome;
    if (outcome === undefined) continue;
    for (let run = 1; run <= o.runs; run++) {
      let r: OutcomeRun;
      try {
        const carried = await o.carryOn(scenario, { skill: outcome.skill, tier: outcome.tier });
        r = { scenario: scenario.id, run, carried, verdict: await o.judge(scenario, carried, run) };
      } catch (e) {
        const error = `DM 没接下去：${(e as Error).message}`;
        r = {
          scenario: scenario.id,
          run,
          verdict: { scenario: scenario.id, run, checks: [], error },
        };
      }
      runs.push(r);
      o.onRun?.(r);
    }
  }
  const verdicts = runs.map((r) => r.verdict);
  return { runs, verdicts, markdown: renderOutcomeSection(verdicts, o.scenarios) };
}

/**
 * The manual run. TODO(#141 merge): `carryOn` lives in #141's
 * scripts/eval/harness.ts and the scenario set beside it; until both land the
 * imports are dynamic (this file must typecheck without them) — once merged,
 * import them statically and drop the guards. The names assumed here
 * (`carryOn`, `SCENARIOS` in ./scenarios.js) are to be checked then.
 */
async function main(): Promise<void> {
  const runs = Number(process.argv[process.argv.indexOf("--runs") + 1]) || 3;
  const load = async (path: string) =>
    (await import(path).catch(() => ({}))) as Record<string, unknown>;
  const { carryOn } = await load("./harness.js");
  const { SCENARIOS } = await load("./scenarios.js");
  if (typeof carryOn !== "function" || !Array.isArray(SCENARIOS)) {
    console.error("第二段需要 #141 的 scripts/eval/harness.ts（carryOn）和场景集（SCENARIOS）。");
    process.exit(1);
  }
  const { judgeOutcome } = await import("./judge.js");
  const { SCENARIO: book } = await import("../../test/fixtures/scenario.js");
  const stage = await runOutcomeStage({
    scenarios: SCENARIOS as EvalScenario[],
    runs,
    carryOn: carryOn as CarryOn,
    judge: (scenario, carried, run) => judgeOutcome(book, scenario, carried, { run }),
    onRun: (r) =>
      console.error(
        `${r.scenario}#${r.run} ${r.verdict.error ?? (r.verdict.checks.every((c) => c.ok) ? "ok" : "违规")}`,
      ),
  });
  console.log(stage.markdown);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
