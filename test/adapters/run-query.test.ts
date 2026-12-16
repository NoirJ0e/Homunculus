import { expect, test } from "vite-plus/test";
import { runOnce, type QueryFn } from "../../src/adapters/agent-sdk/run-query.js";

// #108 — one agent call: text, session, errors throw, deadlines really abort.

const assistant = (text: string) => ({
  type: "assistant",
  message: { content: [{ type: "text", text }] },
});

/** A fake query that yields `messages`, then (if `hang`) waits for its abort. */
const fakeQuery =
  (messages: unknown[], hang = false, seen?: { aborted?: boolean }): QueryFn =>
  ({ options }) =>
    (async function* () {
      for (const m of messages) yield m;
      if (hang) {
        const signal = options!.abortController!.signal;
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
        if (seen) seen.aborted = true;
        throw new Error("aborted");
      }
    })();

test("collects the text and the session", async () => {
  const r = await runOnce(
    { prompt: "x", maxTurns: 1 },
    fakeQuery([
      { type: "system", subtype: "init", session_id: "s-1" },
      assistant("你好，"),
      assistant("调查员。"),
    ]),
  );
  expect(r).toEqual({ text: "你好，调查员。", session: "s-1", aborted: false });
});

test("an assistant error throws", async () => {
  await expect(
    runOnce({ prompt: "x", maxTurns: 1 }, fakeQuery([{ type: "assistant", error: "rate_limit" }])),
  ).rejects.toThrow("rate_limit");
});

test("past the deadline the call is aborted and returns what it had", async () => {
  const seen: { aborted?: boolean } = {};
  const r = await runOnce(
    { prompt: "x", maxTurns: 1, timeoutMs: 20 },
    fakeQuery([assistant("半句")], true, seen),
  );
  expect(seen.aborted).toBe(true);
  expect(r).toMatchObject({ text: "半句", aborted: true });
});

test("the caller's signal aborts it too", async () => {
  const outside = new AbortController();
  const p = runOnce({ prompt: "x", maxTurns: 1, signal: outside.signal }, fakeQuery([], true));
  outside.abort();
  await expect(p).resolves.toMatchObject({ aborted: true });
});

test("until() stops reading once a tool callback has what it needs", async () => {
  let done = false;
  const r = await runOnce({ prompt: "x", maxTurns: 5, until: () => done }, () =>
    (async function* () {
      yield assistant("一");
      done = true;
      yield assistant("二");
      yield assistant("三");
    })(),
  );
  expect(r.text).toBe("一二");
});
