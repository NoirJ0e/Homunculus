/**
 * check-eval.ts — the check-eval bench, stage 1 (#141, PRD #58): does the
 * DM call a check? Each scenario (scripts/eval/check-scenarios.ts) is run N
 * times through the real DM (harness.ts → `firstDecision`); the runs are saved
 * as JSON and scored into a markdown report (score.ts). Manual, never in CI —
 * it bills the real model.
 *
 *   node --env-file=.env --import vite-plus/register scripts/eval/check-eval.ts \
 *     [--runs 3] [--only id1,id2] [--category should-roll] [--parallel 3] \
 *     [--out docs/evals/check-eval-<date>.md] [--timeout 300] [--verbose]
 *   # re-render a report from saved runs, no model calls (and, for #142, with
 *   # stage 2's rendered section):
 *   node --import vite-plus/register scripts/eval/check-eval.ts \
 *     --from docs/evals/check-eval-<date>.runs.json [--outcome stage2.md] [--out …]
 *   --stage2 also runs stage 2 (#142) on the scenarios with an outcome.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { CHECK_SCENARIOS } from "./check-scenarios.js";
import { carryOn } from "./harness.js";
import { renderReport } from "./score.js";
import { judgeOutcome } from "./judge.js";
import { runOutcomeStage } from "./outcome-eval.js";
import { BOOK } from "./table-state.js";
import type { EvalScenario, InitiationRun } from "./types.js";

const { values: arg } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    only: { type: "string", multiple: true },
    category: { type: "string", multiple: true },
    parallel: { type: "string", default: "3" },
    out: { type: "string" },
    timeout: { type: "string", default: "300" },
    from: { type: "string" },
    verbose: { type: "boolean", default: false },
    outcome: { type: "string" },
    /** #142 — also run stage 2 (the DM carries on from a forced roll; an LLM
     *  judge holding the book grades it) and append it to the report. */
    stage2: { type: "boolean", default: false },
  },
});

const date = new Date().toISOString().slice(0, 10);
const out = arg.out ?? `docs/evals/check-eval-${date}.md`;
const runsPath = out.replace(/\.md$/, "") + ".runs.json";

const only = new Set((arg.only ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()));
const cats = new Set((arg.category ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()));
const scenarios: readonly EvalScenario[] = CHECK_SCENARIOS.filter(
  (s) => (only.size === 0 || only.has(s.id)) && (cats.size === 0 || cats.has(s.category)),
);
for (const id of only)
  if (!CHECK_SCENARIOS.some((s) => s.id === id)) throw new Error(`没有场景「${id}」`);
if (scenarios.length === 0) throw new Error("没有选中任何场景");

function write(
  initiation: readonly InitiationRun[],
  meta: Parameters<typeof renderReport>[0]["meta"],
  stage2?: string,
) {
  mkdirSync(dirname(out), { recursive: true });
  const outcome =
    stage2 ?? (arg.outcome !== undefined ? readFileSync(arg.outcome, "utf8") : undefined);
  writeFileSync(
    out,
    renderReport({ scenarios, initiation, ...(outcome !== undefined && { outcome }), meta }),
    "utf8",
  );
  console.log(`\n报告：${out}`);
}

/** --verbose: the DM's tool calls as they happen. */
function logTools(tag: string, m: unknown): void {
  const msg = m as {
    type?: string;
    message?: { content?: { type?: string; name?: string; input?: unknown }[] };
  };
  if (msg.type !== "assistant") return;
  for (const b of msg.message?.content ?? [])
    if (b.type === "tool_use")
      console.log(
        `  ${tag} 🔧 ${b.name?.replace(/^mcp__\w+?__/, "")} ${JSON.stringify(b.input).slice(0, 160)}`,
      );
}

async function main(): Promise<void> {
  if (arg.from !== undefined) {
    const saved = JSON.parse(readFileSync(arg.from, "utf8")) as {
      meta?: Parameters<typeof renderReport>[0]["meta"];
      runs: InitiationRun[];
    };
    const ids = new Set(scenarios.map((s) => s.id));
    write(
      saved.runs.filter((r) => ids.has(r.scenario)),
      saved.meta ?? {},
    );
    return;
  }

  // Loaded only for a real run: it sets the agent model at import.
  const { firstDecision, DM_MODEL } = await import("./harness.js");
  const runs = Math.max(1, Number(arg.runs) || 3);
  const parallel = Math.max(1, Number(arg.parallel) || 3);
  const timeoutMs = Math.max(30, Number(arg.timeout) || 300) * 1000;
  const jobs = scenarios.flatMap((s) =>
    Array.from({ length: runs }, (_, i) => ({ s, run: i + 1 })),
  );
  console.log(
    `检定评测台·第一段：${scenarios.length} 条 × ${runs} 次 = ${jobs.length} 次，并发 ${parallel}，DM ${DM_MODEL}`,
  );

  const started = Date.now();
  const results: InitiationRun[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { s, run } = jobs[next++]!;
      const t0 = Date.now();
      let r: InitiationRun;
      try {
        const d = await firstDecision(s, {
          timeoutMs,
          ...(arg.verbose && { onMessage: (m: unknown) => logTools(`${s.id}#${run}`, m) }),
        });
        r = {
          scenario: s.id,
          run,
          decision: d.decision,
          ...(d.skill !== undefined && { skill: d.skill }),
          ...(d.note !== undefined && { note: d.note }),
        };
      } catch (e) {
        r = { scenario: s.id, run, decision: "error", note: String((e as Error)?.message ?? e) };
      }
      results.push(r);
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      console.log(
        `[${results.length}/${jobs.length}] ${s.id} #${run} → ${r.decision}${r.skill ? `（${r.skill}）` : ""} ${secs}s${r.decision === "error" ? ` — ${r.note}` : ""}`,
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));

  const order = new Map(scenarios.map((s, i) => [s.id, i]));
  results.sort((a, b) => order.get(a.scenario)! - order.get(b.scenario)! || a.run - b.run);
  const meta = { date, model: DM_MODEL, runs, seconds: (Date.now() - started) / 1000 };
  mkdirSync(dirname(runsPath), { recursive: true });
  writeFileSync(runsPath, JSON.stringify({ meta, runs: results }, null, 2), "utf8");
  console.log(`记录：${runsPath}`);

  // #142 — stage 2 on the scenarios that carry an outcome.
  let stage2: string | undefined;
  if (arg.stage2) {
    const stage = await runOutcomeStage({
      scenarios,
      runs,
      carryOn: (s, roll) => carryOn(s, roll, { timeoutMs }),
      judge: (s, carried, run) => judgeOutcome(BOOK, s, carried, { run }),
      onRun: (r) =>
        console.log(
          `第二段 ${r.scenario} #${r.run} → ${r.verdict.error ?? (r.verdict.checks.every((c) => c.ok) ? "通过" : "违规")}`,
        ),
    });
    stage2 = stage.markdown;
    const stage2Path = out.replace(/\.md$/, "") + ".stage2.json";
    writeFileSync(stage2Path, JSON.stringify(stage.runs, null, 2), "utf8");
    console.log(`第二段记录：${stage2Path}`);
  }
  write(results, meta, stage2);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
