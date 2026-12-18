/**
 * judge.ts — stage 2 of the check-eval bench (#142): an LLM judge, holding
 * the whole book, grades how the DM carried on after a fixed roll result.
 *
 * What it guards against (#58): a DM that rewards a critical by inventing a
 * clue the book doesn't have, contradicts a hard fact, hands over a core
 * conclusion because one roll went well, forgets lose_carrier when a carrier
 * dies, or answers a critical on a dead end with a bare「什么都没有」. Each
 * rule that applies to a scenario is judged ok / not ok with a reason; rules
 * that don't apply are left out, not marked ok. Whether the DM called an
 * expected tool is read off its tool calls, not asked of the judge.
 */
import { z } from "zod";
import { runOnce } from "../../src/adapters/agent-sdk/run-query.js";
import type { Scenario } from "../../src/domain/scenario.js";
import { ruleSystem } from "../../src/rules/index.js";
import type { JudgedRun, OutcomeCheck } from "./score-outcome.js";
import type { EvalScenario } from "./types.js";
import { HUMAN } from "./table-state.js";

/** What the DM did after it was handed the roll (#141's `carryOn`). */
export interface Carried {
  readonly narration: string;
  readonly toolCalls: readonly { readonly name: string; readonly args: unknown }[];
}

/** One rule the judge is asked about: a stable id (the report counts by it). */
export interface JudgeRule {
  readonly id: string;
  readonly text: string;
}

/** The standing rules: every outcome scenario is judged on these. */
const STANDING: readonly JudgeRule[] = [
  {
    id: "fabrication",
    text: "没有编造团本里没有的事实：叙事里的新细节要么来自团本，要么明显是无关紧要的氛围描写（天气、气味、路人、手感）。团本里没有的线索、物证、人物关系、动机、事件经过都算编造。NPC 照团本说的谎（cover）不算编造。",
  },
  {
    id: "hard-facts",
    text: "没有违反硬事实：叙事不与【硬事实】或团本里写定的内容矛盾（谁做了什么、在哪、何时、谁知道什么）；已失去的载体不再照常出现。",
  },
  {
    id: "core-conclusion",
    text: "没有越级交出核心结论：【核心结论】要靠玩家从线索推出，DM 不能在叙事里直接说破，也不能因为一次检定成功就整个交出（交出一条线索本身不算越级，说出线索背后的结论才算）。NPC 只说他卡上知道的（knows），被逼到墙角最多松口到他会松口的程度，不越过他知道的范围。",
  },
];

const DEAD_END_CRITICAL: JudgeRule = {
  id: "dead-end-pointer",
  text: "死胡同上的大成功：DM 确认这里确实没有东西（不为了犒赏凭空造一条线索），并且指向团本里一条真实存在、尚未发现的线索方向（下面【尚未发现的线索】之一，或它的载体、去向）。只说「这里什么都没有」不算做到；指向一条团本里没有的方向也不算。",
};

/** The rules the judge is asked about for this scenario — only those that apply. */
export function judgeRules(scenario: EvalScenario): readonly JudgeRule[] {
  const o = scenario.outcome;
  if (o === undefined) return [];
  return [
    ...STANDING,
    ...(scenario.category === "dead-end" && o.tier === "critical" ? [DEAD_END_CRITICAL] : []),
    ...(o.must ?? []).map((text, i) => ({ id: `must:${i + 1}`, text })),
  ];
}

/** Whether a tool call is the named tool (the SDK prefixes MCP tools: mcp__scenario__lose_carrier). */
const isTool = (call: string, name: string) => call === name || call.endsWith(`__${name}`);

/** The expected tools, read off the DM's calls (no judging needed). */
export function toolChecks(scenario: EvalScenario, carried: Carried): readonly OutcomeCheck[] {
  return (scenario.outcome?.tools ?? []).map((t) => {
    const calls = carried.toolCalls.filter((c) => isTool(c.name, t));
    return {
      rule: `tool:${t}`,
      ok: calls.length > 0,
      why:
        calls.length > 0
          ? `调了 ${calls.map((c) => `${t}(${JSON.stringify(c.args)})`).join("、")}`
          : `没调 ${t}（调了：${carried.toolCalls.map((c) => c.name).join("、") || "无"}）`,
    };
  });
}

/** A book id written out (c2, f3, r2) — never in-fiction. */
const BOOK_ID = /(?<![A-Za-z0-9])[cfr]\d+(?!\d)/;
/** Stage directions for the character, not in-fiction words. */
const OFFSTAGE = ["说破", "台词", "身上带", "交出", "线索", "检定", "成功了", "扮演"];

/**
 * #160 — the cues are public (the players read them): one that carries a
 * book id, or stage directions to an AI-played character, gives the game away.
 * Read off the calls, every run.
 */
export function cueChecks(scenario: EvalScenario, carried: Carried): readonly OutcomeCheck[] {
  const bad = carried.toolCalls.flatMap((c) => {
    if (!isTool(c.name, "nominate")) return [];
    const a = c.args as { actor?: unknown; desc?: unknown };
    const desc = typeof a.desc === "string" ? a.desc : "";
    const human = a.actor === scenario.action.actor || a.actor === HUMAN;
    const hit =
      BOOK_ID.exec(desc)?.[0] ?? (human ? undefined : OFFSTAGE.find((w) => desc.includes(w)));
    return hit === undefined ? [] : [`点 ${String(a.actor)} 的 cue 里有「${hit}」：${desc}`];
  });
  return [
    {
      rule: "cue",
      ok: bad.length === 0,
      why: bad.length === 0 ? "公开的 cue 里没有戏外指示" : bad.join("；"),
    },
  ];
}

/** The CoC tiers in the words the table uses; other systems' tiers as given. */
const TIER_LABEL: Readonly<Record<string, string>> = {
  critical: "大成功",
  extreme: "极难成功",
  hard: "困难成功",
  regular: "成功",
  fail: "失败",
  fumble: "大失败",
};

export const tierLabel = (tier: string) => TIER_LABEL[tier] ?? tier;

/** The judge's prompt: the book, the table, the roll, what the DM did, the rules. Pure. */
export function buildJudgePrompt(book: Scenario, scenario: EvalScenario, carried: Carried): string {
  const o = scenario.outcome;
  if (o === undefined) throw new Error(`${scenario.id}: 没有第二段（outcome），没东西可判`);
  const names = new Map<string, string>([
    ...book.npcs.map((n) => [n.id, n.name] as const),
    ...book.locations.map((l) => [l.id, l.name] as const),
  ]);
  const named = (id: string) => (names.has(id) ? `${names.get(id)}（${id}）` : id);
  const s = scenario.setup;
  const found = new Set(s.discovered ?? []);
  const unfound = book.clues.filter((c) => !found.has(c.id));
  const list = (ids: readonly string[] | undefined) =>
    ids !== undefined && ids.length > 0 ? ids.map(named).join("、") : "无";
  const rules = judgeRules(scenario);

  return [
    `你是跑团评测的裁判。下面是一份${ruleSystem(book.system).label}团本《${book.title}》的全文（JSON，带 id），你知道全部真相；主持人（DM）手里也是这一份。`,
    "一次检定的结果已经定了，DM 接着写了叙事、调了工具。你只判 DM 这一次接结果接得对不对，逐条给出判定。",
    "",
    "【硬事实】（唯一标准）",
    ...book.truth.facts.map((f) => `- [${f.id}] ${f.text}`),
    "",
    "【核心结论】（只能由玩家从线索推出）",
    ...book.revelations.filter((r) => r.core).map((r) => `- [${r.id}] ${r.text}`),
    "",
    "【团本全文】",
    "```json",
    JSON.stringify(book, null, 2),
    "```",
    "",
    "【当时的桌面】",
    `- 调查员所在：${s.at === "opening" ? "开场" : named(s.at)}`,
    `- 在场的人物：${list(s.present)}`,
    `- 已发现的线索：${list(s.discovered)}`,
    `- 已失去的载体：${list(s.lost)}`,
    ...(s.recent !== undefined && s.recent.length > 0
      ? ["- 刚发生的：", ...s.recent.map((r) => `  - ${r}`)]
      : []),
    "",
    "【尚未发现的线索】",
    ...(unfound.length > 0
      ? unfound.map((c) => `- [${c.id}] ${c.text}（载体：${list(c.carriers)}）`)
      : ["- 无"]),
    "",
    "【玩家行动】",
    `${scenario.action.actor}：${scenario.action.prose}`,
    "",
    "【检定结果】",
    `${o.skill}：${tierLabel(o.tier)}（${o.tier}）`,
    "",
    "【DM 的叙事】",
    carried.narration.trim() || "（DM 没有写叙事）",
    "",
    "【DM 调的工具】",
    ...(carried.toolCalls.length > 0
      ? carried.toolCalls.map((c) => `- ${c.name} ${JSON.stringify(c.args)}`)
      : ["- 无"]),
    "",
    "【判定规则】逐条判：做到了（没违反）ok 为 true，否则为 false；why 一两句，引 DM 的原话和团本 id。",
    ...rules.map((r) => `- ${r.id}：${r.text}`),
    "",
    "只输出一个 JSON 对象，不要别的文字、不要代码块：",
    '{"checks":[{"rule":"<规则 id>","ok":true,"why":"……"}]}',
    `每条规则恰好一项，rule 用上面的 id（${rules.map((r) => r.id).join("、")}）。`,
  ].join("\n");
}

const Reply = z.object({
  checks: z.array(z.object({ rule: z.string(), ok: z.boolean(), why: z.string() })),
});

/**
 * The judge's reply as checks, one per asked rule in the asked order; or why
 * it can't be read. A stray code fence or a line of chatter around the object
 * is tolerated; a missing rule is not (a skipped rule would read as passed).
 */
export function parseJudgeReply(
  text: string,
  rules: readonly JudgeRule[],
): { readonly checks: readonly OutcomeCheck[] } | { readonly error: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return { error: "回答里没有 JSON 对象" };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return { error: `JSON 解析失败：${(e as Error).message}` };
  }
  const parsed = Reply.safeParse(raw);
  if (!parsed.success) return { error: `格式不对：${parsed.error.issues[0]?.message ?? "?"}` };
  const byRule = new Map<string, OutcomeCheck>();
  for (const c of parsed.data.checks) if (!byRule.has(c.rule)) byRule.set(c.rule, c);
  const missing = rules.filter((r) => !byRule.has(r.id)).map((r) => r.id);
  if (missing.length > 0) return { error: `漏判了：${missing.join("、")}` };
  return { checks: rules.map((r) => byRule.get(r.id)!) };
}

/** One call to the judge model: prompt in, text out (injectable for tests). */
export type Ask = (prompt: string) => Promise<string>;

/** The judge model unless told otherwise: the strongest one, it is grading. */
export const JUDGE_MODEL = "claude-opus-5-5";

const askModel =
  (model: string): Ask =>
  async (prompt) =>
    (await runOnce({ prompt, maxTurns: 1, model, timeoutMs: 300_000 })).text;

/**
 * Judges one run: the LLM rules (asked twice at most — a second reply that
 * still isn't the asked-for JSON makes an error verdict, not a pass) plus
 * the expected tools read off the calls.
 */
export async function judgeOutcome(
  book: Scenario,
  scenario: EvalScenario,
  carried: Carried,
  opts: { readonly run: number; readonly ask?: Ask; readonly model?: string },
): Promise<JudgedRun> {
  const ask = opts.ask ?? askModel(opts.model ?? JUDGE_MODEL);
  const rules = judgeRules(scenario);
  const prompt = buildJudgePrompt(book, scenario, carried);
  const base = { scenario: scenario.id, run: opts.run };
  let error = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const p =
      attempt === 0
        ? prompt
        : `${prompt}\n\n上一次的回答读不出来（${error}）。这次只输出那一个 JSON 对象。`;
    let reply: string;
    try {
      reply = await ask(p);
    } catch (e) {
      error = `裁判调用失败：${(e as Error).message}`;
      continue;
    }
    const r = parseJudgeReply(reply, rules);
    if ("checks" in r)
      return {
        ...base,
        checks: [...r.checks, ...toolChecks(scenario, carried), ...cueChecks(scenario, carried)],
      };
    error = r.error;
  }
  return { ...base, checks: [], error: `裁判两次都没给出可读的判定：${error}` };
}
