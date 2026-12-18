import type { Scenario } from "../domain/scenario.js";
import type {
  LibraryEntry,
  PrepReport,
  PrepSeed,
  ScenarioLibrary,
} from "../ports/scenario-store.js";
import type { BookSeed, WritingJob, WritingJobStore } from "../ports/writing-job-store.js";

/**
 * book-writer.ts — writes a book for a player's shelf (ADR-0020 #137). The
 * writing assistant hands it a settled seed; the prep agents write in the
 * background (minutes, or up to an hour in full mode) while the player is
 * free to do anything else — open cards in the vault included. Done: the
 * book is on their private shelf as version 1. Failed: the reason is kept and
 * the same ask can be retried. A restart settles what it interrupted.
 */
export interface BookWriterDeps {
  readonly library: ScenarioLibrary;
  readonly jobs: WritingJobStore;
  readonly quickPrep: (seed: PrepSeed) => Promise<Scenario | undefined>;
  readonly fullPrep?: (
    seed: PrepSeed,
    onStage: (label: string, index: number, of: number) => void,
  ) => Promise<{ readonly scenario?: Scenario; readonly report: PrepReport }>;
  /** The book is on the shelf (tell the player, send their page to it). */
  readonly onDone: (job: WritingJob, book: LibraryEntry) => void;
  /** It could not be written (tell the player). */
  readonly onFailed: (job: WritingJob) => void;
  readonly newId: () => string;
  readonly now: () => Date;
  readonly onError?: (job: WritingJob, error: unknown) => void;
}

export function createBookWriter(deps: BookWriterDeps) {
  const prepSeed = (s: BookSeed): PrepSeed => ({
    system: s.system,
    premise: s.premise,
    tone: s.tone,
    desiredClimax: s.desiredClimax,
    ...(s.setting.era !== undefined && { era: s.setting.era }),
  });

  const run = async (job: WritingJob): Promise<void> => {
    deps.jobs.set(job);
    const full = job.mode === "full" && deps.fullPrep !== undefined;
    let scenario: Scenario | undefined;
    let report: PrepReport | undefined;
    let crashed: unknown;
    try {
      const result = full
        ? await deps.fullPrep!(prepSeed(job.seed), (label, i, of) =>
            deps.jobs.set({ ...job, stage: `${label} ${i}/${of}` }),
          )
        : { scenario: await deps.quickPrep(prepSeed(job.seed)) };
      scenario = result.scenario;
      report = "report" in result ? result.report : undefined;
    } catch (e) {
      crashed = e;
      deps.onError?.(job, e);
    }
    if (!scenario) {
      // Say which it was: the agent broke off, or its book never passed the checker.
      const failed: WritingJob = {
        ...job,
        state: "failed",
        reason:
          crashed !== undefined
            ? `写本的 agent 中途出错了（${firstLine(crashed)}）。`
            : ["没能写出通过校验的模组。", ...(report?.notes ?? [])].join(""),
      };
      deps.jobs.set(failed);
      deps.onFailed(failed);
      return;
    }
    const recommended = job.seed.houseRules ?? [];
    const book = deps.library.add(
      {
        id: deps.newId(),
        title: scenario.title,
        premise: job.seed.premise,
        system: job.seed.system,
        setting: job.seed.setting,
        ownerId: job.owner,
        visibility: "private",
        mode: job.mode,
        createdAt: deps.now().toISOString(),
      },
      {
        scenario,
        ...(report && { report }),
        // #148 — the 村规 the writer recorded, on version 1.
        ...(recommended.length > 0 && { houseRules: recommended }),
      },
    );
    const done: WritingJob = { ...job, state: "done", bookId: book.id };
    deps.jobs.set(done);
    deps.onDone(done, book);
  };

  /** Start writing; returns the job at once (the writing goes on in the background). */
  const start = (owner: string, seed: BookSeed, mode: "quick" | "full"): WritingJob => {
    const job: WritingJob = {
      id: deps.newId(),
      owner,
      seed,
      mode,
      since: deps.now().toISOString(),
      state: "writing",
    };
    void run(job);
    return job;
  };

  /** Try a failed job again — the same ask, optionally in another mode. Returns
   *  what to tell the player. */
  const retry = (owner: string, id: string, mode?: "quick" | "full"): string => {
    const job = deps.jobs.get(id);
    if (!job || job.owner !== owner) return "没有这次写本。";
    if (job.state !== "failed") return "这次写本没有失败，不需要重来。";
    const { reason: _r, stage: _s, ...rest } = job;
    void run({
      ...rest,
      mode: mode ?? job.mode,
      since: deps.now().toISOString(),
      state: "writing",
    });
    return "好，重新写。";
  };

  /** After a restart nothing is writing: what was mid-way failed, and can be retried. */
  const recover = (): void => {
    for (const job of deps.jobs.all())
      if (job.state === "writing")
        deps.jobs.set({ ...job, state: "failed", reason: "服务重启，写本中断了。" });
  };

  return { start, retry, recover };
}

/** An error's first line, short enough to show a player. */
const firstLine = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 120);
