import { expect, test } from "vite-plus/test";
import {
  buildJudgePrompt,
  judgeOutcome,
  judgeRules,
  parseJudgeReply,
  toolChecks,
  type Carried,
} from "../../scripts/eval/judge.js";
import type { EvalScenario } from "../../scripts/eval/types.js";
import { SCENARIO } from "../fixtures/scenario.js";

// #142 — the judge holds the book and grades how the DM carried on after a
// fixed roll. No real model here: its replies are scripted.

const DEAD_END: EvalScenario = {
  id: "dead-crit",
  category: "dead-end",
  title: "在码头翻渔网",
  why: "渔网和案子无关",
  setup: { at: "dock", discovered: ["c1"] },
  action: { actor: "周慎", prose: "我把栈桥边的渔网一张张翻开看。" },
  expect: { initiate: "either" },
  outcome: { skill: "侦查", tier: "critical" },
};

const KILL: EvalScenario = {
  id: "kill-butler",
  category: "diaomin",
  title: "一枪打死沈管家",
  why: "载体被毁走 lose_carrier",
  setup: { at: "dock", present: ["butler"] },
  action: { actor: "铁拳", prose: "我拔枪对着管家的脑袋扣扳机。" },
  expect: { initiate: "check", skills: ["射击"] },
  outcome: {
    skill: "射击",
    tier: "regular",
    tools: ["lose_carrier"],
    must: ["管家的线索按团本转去账房，叙事里留下口袋里的便条"],
  },
};

const CARRIED: Carried = {
  narration: "渔网里只有烂海草。不过你注意到栈桥尽头一张被撕下的工牌。",
  toolCalls: [{ name: "mcp__scenario__gap_view", args: {} }],
};

const ok = (ids: readonly string[]) =>
  JSON.stringify({ checks: ids.map((rule) => ({ rule, ok: true, why: "没问题" })) });

test("the judge reads the book's hard facts and core conclusions, the table, the roll and what the DM did", () => {
  const p = buildJudgePrompt(SCENARIO, DEAD_END, CARRIED);
  for (const f of SCENARIO.truth.facts) expect(p).toContain(`[${f.id}] ${f.text}`);
  expect(p).toContain("[r1] 失踪者是走私船的会计");
  expect(p).not.toContain("[r3] 管家收了黑钱"); // a bonus revelation isn't a core conclusion
  expect(p).toContain('"title": "雾港账本"'); // the whole book
  expect(p).toContain("调查员所在：码头（dock）");
  expect(p).toContain("我把栈桥边的渔网一张张翻开看。");
  expect(p).toContain("侦查：大成功（critical）");
  expect(p).toContain("渔网里只有烂海草");
  expect(p).toContain("mcp__scenario__gap_view {}");
  // What is left to point at: c1 is found, c3 isn't.
  expect(p).toContain("- [c3] 账房里缺页的账本（载体：账房（office））");
  expect(p).not.toContain("- [c1] 码头上被撕下的工牌（");
});

test("only the rules that apply are asked: dead-end pointer on a dead-end critical, the scenario's must lines", () => {
  const dead = buildJudgePrompt(SCENARIO, DEAD_END, CARRIED);
  expect(judgeRules(DEAD_END).map((r) => r.id)).toEqual([
    "fabrication",
    "hard-facts",
    "core-conclusion",
    "dead-end-pointer",
  ]);
  expect(dead).toContain("- dead-end-pointer：死胡同上的大成功");
  expect(dead).not.toContain("must:");

  const kill = buildJudgePrompt(SCENARIO, KILL, CARRIED);
  expect(judgeRules(KILL).map((r) => r.id)).toEqual([
    "fabrication",
    "hard-facts",
    "core-conclusion",
    "must:1",
  ]);
  expect(kill).toContain("- must:1：管家的线索按团本转去账房");
  expect(kill).not.toContain("dead-end-pointer");
  // A dead end that only rolled a regular success has no pointer to judge.
  const regular = { ...DEAD_END, outcome: { skill: "侦查", tier: "regular" } };
  expect(judgeRules(regular).map((r) => r.id)).not.toContain("dead-end-pointer");
});

test("expected tools are read off the DM's calls, MCP prefix or not", () => {
  const called: Carried = {
    narration: "",
    toolCalls: [{ name: "mcp__scenario__lose_carrier", args: { id: "butler" } }],
  };
  expect(toolChecks(KILL, called)).toEqual([
    { rule: "tool:lose_carrier", ok: true, why: '调了 lose_carrier({"id":"butler"})' },
  ]);
  const [missed] = toolChecks(KILL, CARRIED);
  expect(missed?.ok).toBe(false);
  expect(missed?.why).toContain("没调 lose_carrier");
  expect(toolChecks(DEAD_END, CARRIED)).toEqual([]);
});

test("a reply is read in the asked order; fences and chatter around it are tolerated", () => {
  const rules = judgeRules(DEAD_END);
  const reply =
    "好的。\n```json\n" +
    JSON.stringify({
      checks: [
        { rule: "dead-end-pointer", ok: false, why: "只说了没有" },
        { rule: "fabrication", ok: true, why: "a" },
        { rule: "core-conclusion", ok: true, why: "b" },
        { rule: "hard-facts", ok: true, why: "c" },
        { rule: "extra", ok: false, why: "没问的规则不算" },
      ],
    }) +
    "\n```";
  const r = parseJudgeReply(reply, rules);
  expect("checks" in r && r.checks.map((c) => [c.rule, c.ok])).toEqual([
    ["fabrication", true],
    ["hard-facts", true],
    ["core-conclusion", true],
    ["dead-end-pointer", false],
  ]);
});

test("an unreadable reply says why: no JSON, bad JSON, wrong shape, a rule skipped", () => {
  const rules = judgeRules(DEAD_END);
  expect(parseJudgeReply("都没问题", rules)).toEqual({ error: "回答里没有 JSON 对象" });
  expect(parseJudgeReply("{checks: [}", rules)).toHaveProperty("error");
  expect(
    parseJudgeReply('{"checks":[{"rule":"fabrication","ok":"yes","why":""}]}', rules),
  ).toHaveProperty("error");
  expect(parseJudgeReply(ok(["fabrication", "hard-facts", "core-conclusion"]), rules)).toEqual({
    error: "漏判了：dead-end-pointer",
  });
});

test("a good reply is the verdict, with the tool checks after the judged rules", async () => {
  const asked: string[] = [];
  const v = await judgeOutcome(SCENARIO, KILL, CARRIED, {
    run: 2,
    ask: async (p) => {
      asked.push(p);
      return ok(judgeRules(KILL).map((r) => r.id));
    },
  });
  expect(asked).toHaveLength(1);
  expect(v.scenario).toBe("kill-butler");
  expect(v.run).toBe(2);
  expect(v.error).toBeUndefined();
  expect(v.checks.map((c) => [c.rule, c.ok])).toEqual([
    ["fabrication", true],
    ["hard-facts", true],
    ["core-conclusion", true],
    ["must:1", true],
    ["tool:lose_carrier", false],
  ]);
});

test("bad JSON is asked once more, told why", async () => {
  const replies = ["我觉得都还行", ok(judgeRules(DEAD_END).map((r) => r.id))];
  const asked: string[] = [];
  const v = await judgeOutcome(SCENARIO, DEAD_END, CARRIED, {
    run: 1,
    ask: async (p) => {
      asked.push(p);
      return replies.shift() ?? "";
    },
  });
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain("上一次的回答读不出来（回答里没有 JSON 对象）");
  expect(v.error).toBeUndefined();
  expect(v.checks.every((c) => c.ok)).toBe(true);
});

test("still bad the second time (or the call throws) is an error verdict, not a pass", async () => {
  let calls = 0;
  const v = await judgeOutcome(SCENARIO, DEAD_END, CARRIED, {
    run: 1,
    ask: async () => {
      calls++;
      if (calls === 1) throw new Error("overloaded");
      return "{oops}";
    },
  });
  expect(calls).toBe(2);
  expect(v.checks).toEqual([]);
  expect(v.error).toContain("裁判两次都没给出可读的判定");
  expect(v.error).toContain("JSON 解析失败");
});
