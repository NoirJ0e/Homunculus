import { expect, test } from "vite-plus/test";
import { createReplyScope } from "../../src/runtime/reply-scope.js";

// #107 — a long command's replies stay in its own room while another runs.

test("interleaved commands reply to their own rooms", async () => {
  const scope = createReplyScope();
  const said: Array<[string, string]> = [];
  const reply = (text: string) => said.push([scope.room(), text]);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));

  const long = scope.run("a/main", async () => {
    reply("开始加队友");
    await held; // a minutes-long LLM step
    reply("队友已加入");
  });
  await scope.run("b/main", async () => reply("已暂停"));
  release();
  await long;

  expect(said).toEqual([
    ["a/main", "开始加队友"],
    ["b/main", "已暂停"],
    ["a/main", "队友已加入"],
  ]);
});

test("no reply room outside a command", () => {
  expect(() => createReplyScope().room()).toThrow("reply outside a command");
});

test("#114 the command also knows who asked", async () => {
  const scope = createReplyScope();
  await scope.run("a/main", async () => expect(scope.player()).toBe("p-1"), "p-1");
  await scope.run("a/main", async () => expect(() => scope.player()).toThrow());
});
