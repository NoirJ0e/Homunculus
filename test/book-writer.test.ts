import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryScenarioLibrary, MemoryWritingJobStore } from "../src/adapters/store/memory.js";
import { openDb } from "../src/adapters/store/sqlite/db.js";
import { SqliteWritingJobStore } from "../src/adapters/store/sqlite/player-stores.js";
import type { BookSeed, WritingJob } from "../src/ports/writing-job-store.js";
import { createBookWriter } from "../src/runtime/book-writer.js";
import { writerTools, WRITABLE } from "../src/adapters/agent-sdk/writer-mcp.js";
import { buildWriterPrompt } from "../src/adapters/agent-sdk/writer-prompt.js";
import { SCENARIO } from "./fixtures/scenario.js";

// ADR-0020 #137 — a book chatted out with the writing assistant is written in
// the background and lands on the player's private shelf; no campaign.

const seed: BookSeed = {
  premise: "钢琴师失踪",
  tone: "上海克系",
  desiredClimax: "废船召唤",
  system: "coc7",
  setting: { era: "1920 年代上海" },
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function writer(results: Array<typeof SCENARIO | undefined>) {
  const library = new MemoryScenarioLibrary();
  const jobs = new MemoryWritingJobStore();
  const done: string[] = [];
  const failed: WritingJob[] = [];
  const asked: unknown[] = [];
  let n = 0;
  let ids = 0;
  const w = createBookWriter({
    library,
    jobs,
    quickPrep: async (s) => (asked.push(["quick", s]), results[n++]),
    fullPrep: async (s, onStage) => {
      asked.push(["full", s]);
      onStage("线索设计", 4, 8);
      const scenario = results[n++];
      return { ...(scenario && { scenario }), report: { stages: [], notes: [] } };
    },
    onDone: (job, book) => void done.push(`${job.owner}:${book.id}:${book.title}`),
    onFailed: (job) => void failed.push(job),
    newId: () => `id${++ids}`,
    now: () => new Date("2026-12-17T00:00:00.000Z"),
  });
  return { w, library, jobs, done, failed, asked };
}

describe("the book writer", () => {
  test("writes in the background; the book goes on the owner's private shelf as v1", async () => {
    const h = writer([SCENARIO]);
    const job = h.w.start("player", seed, "quick");
    expect(h.jobs.get(job.id)?.state).toBe("writing");
    await tick();
    expect(h.asked).toEqual([
      [
        "quick",
        {
          system: "coc7",
          premise: "钢琴师失踪",
          tone: "上海克系",
          desiredClimax: "废船召唤",
          era: "1920 年代上海",
        },
      ],
    ]);
    const bookId = h.jobs.get(job.id)?.bookId;
    expect(h.jobs.get(job.id)).toMatchObject({ state: "done", bookId });
    expect(h.library.get(bookId!)).toMatchObject({
      version: 1,
      ownerId: "player",
      visibility: "private",
      system: "coc7",
      setting: { era: "1920 年代上海" },
      premise: "钢琴师失踪",
      title: SCENARIO.title,
    });
    expect(h.done).toEqual([`player:${bookId}:${SCENARIO.title}`]);
    expect(h.library.list("someone-else")).toEqual([]);
  });

  test("full mode shows its stage on the job", async () => {
    const h = writer([undefined]);
    const job = h.w.start("player", seed, "full");
    expect(h.jobs.get(job.id)).toMatchObject({ state: "writing", stage: "线索设计 4/8" });
    await tick();
    expect(h.jobs.get(job.id)?.state).toBe("failed");
  });

  test("a failure says why, and the same ask can be retried — same mode or quick", async () => {
    const h = writer([undefined, undefined, SCENARIO]);
    const job = h.w.start("player", seed, "full");
    await tick();
    expect(h.failed.map((j) => j.state)).toEqual(["failed"]);
    expect(h.jobs.get(job.id)?.reason).toContain("没能写出");

    expect(h.w.retry("player", job.id)).toBe("好，重新写。");
    await tick();
    expect(h.w.retry("player", job.id, "quick")).toBe("好，重新写。");
    await tick();
    expect(h.asked.map((a) => (a as [string])[0])).toEqual(["full", "full", "quick"]);
    expect(h.jobs.get(job.id)).toMatchObject({ state: "done", mode: "quick" });
    expect(h.jobs.get(job.id)?.reason).toBeUndefined();
  });

  test("an agent that broke off says so — not that the checker refused it", async () => {
    const library = new MemoryScenarioLibrary();
    const jobs = new MemoryWritingJobStore();
    const w = createBookWriter({
      library,
      jobs,
      quickPrep: async () => {
        throw new Error("API Error: flagged\nmore detail");
      },
      onDone: () => {},
      onFailed: () => {},
      newId: () => "j",
      now: () => new Date(0),
    });
    w.start("player", seed, "quick");
    await tick();
    expect(jobs.get("j")?.reason).toBe("写本的 agent 中途出错了（API Error: flagged）。");
  });

  test("only your own failed job can be retried", async () => {
    const h = writer([SCENARIO]);
    const job = h.w.start("player", seed, "quick");
    await tick();
    expect(h.w.retry("player", job.id)).toContain("没有失败");
    expect(h.w.retry("p2", job.id)).toBe("没有这次写本。");
    expect(h.w.retry("player", "nope")).toBe("没有这次写本。");
  });

  test("a restart turns what was mid-way into a retryable failure", () => {
    const h = writer([]);
    h.jobs.set({ id: "j", owner: "player", seed, mode: "quick", since: "t", state: "writing" });
    h.w.recover();
    expect(h.jobs.get("j")).toMatchObject({ state: "failed", reason: "服务重启，写本中断了。" });
  });
});

describe("writing jobs in the library", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "homunculus-writing-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const reopen = () => new SqliteWritingJobStore(openDb(join(dir, "homunculus.db")));

  test("survive a restart, per owner", () => {
    const a: WritingJob = {
      id: "a",
      owner: "p1",
      seed,
      mode: "quick",
      since: "1",
      state: "writing",
    };
    const b: WritingJob = { ...a, id: "b", owner: "p2", since: "2" };
    expect(reopen().all()).toEqual([]);
    reopen().set(a);
    reopen().set(b);
    const again = reopen();
    expect(again.list("p1")).toEqual([a]);
    expect(again.all().map((j) => j.id)).toEqual(["b", "a"]);
    expect(again.get("b")).toEqual(b);
  });
});

describe("the writing assistant", () => {
  test("write_book hands the settled seed to the writer — a book, not a campaign", async () => {
    const got: unknown[] = [];
    const tools = writerTools((s, mode) => (got.push([s, mode]), "已开始快速写本"));
    expect(tools.map((t) => t.name)).toEqual(["write_book", "list_house_rules"]);
    const r = await tools[0]!.handler(
      {
        system: "coc7",
        premise: "钢琴师失踪",
        tone: "上海克系",
        desiredClimax: "废船召唤",
        era: " 1920 年代上海 ",
        mode: "quick",
      } as never,
      undefined as never,
    );
    expect(JSON.stringify(r)).toContain("已开始快速写本");
    expect(got).toEqual([[seed, "quick"]]);
  });

  test("offers only the systems a book can be written for, and says cards can be made meanwhile", () => {
    expect(WRITABLE.map((r) => r.id)).toEqual(["coc7"]);
    const p = buildWriterPrompt();
    expect(p).toContain("write_book");
    expect(p).toContain("开一张卡");
  });
});
