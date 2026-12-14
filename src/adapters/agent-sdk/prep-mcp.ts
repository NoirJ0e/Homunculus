import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../../domain/scenario.js";
import type { ScenarioPrep, SectionName } from "../../runtime/scenario-prep.js";

/**
 * prep-mcp.ts — the prep agent's tools (ADR-0017, #93): one writer per
 * section of the scenario, `check` (the engine's verdict with reasons) and
 * `finish` (only with no violations). Thin — {@link ScenarioPrep} and
 * `scenario-check.ts` decide what is acceptable.
 */

const ids = z.array(z.string());
const onLost = z.object({
  remains: z.string().describe("失去它之后留下的痕迹（便条、残页、目击者）"),
  moves: z.record(z.string(), z.string()).describe("线索 id → 接手它的载体 id"),
});

const SCHEMAS = {
  title: z.string(),
  tone: z.string(),
  truth: z.object({
    summary: z.string().describe("800 字以内：发生了什么、谁、为什么"),
    facts: z.array(z.object({ id: z.string(), text: z.string() })).describe("不可违背的硬事实"),
  }),
  revelations: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      core: z.boolean().describe("true = 玩家推进剧情必须得出"),
      facts: ids.describe("它揭示的硬事实 id"),
    }),
  ),
  npcs: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      motive: z.string(),
      resources: z.string(),
      secret: z.string(),
      knows: ids.describe("知道的事实或线索 id"),
      lies: z.array(
        z.object({
          about: z.string(),
          why: z.string(),
          exposedBy: ids.describe("能拆穿它的线索 id"),
        }),
      ),
      reactsTo: z.array(z.object({ trigger: z.string(), action: z.string() })),
      onDeath: onLost,
    }),
  ),
  locations: z.array(
    z.object({ id: z.string(), name: z.string(), description: z.string(), onDestroyed: onLost }),
  ),
  clues: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      revelation: z.string(),
      vector: z.enum(["document", "social", "trace", "proactive"]),
      tier: z.enum(["core", "bonus"]),
      carriers: ids.describe("人物/地点/主动节点/时钟 id，可以多个"),
      leadsTo: ids.describe("找到它之后能去的人物/地点 id"),
      facts: ids,
      check: z.string().optional().describe("只有 bonus 线索可以设检定技能"),
    }),
  ),
  clocks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      segments: z.array(z.object({ text: z.string(), consequence: z.string(), clues: ids })),
    }),
  ),
  proactive: z.array(
    z.object({
      id: z.string(),
      trigger: z.enum(["stall", "gap", "killed", "loud", "clock"]),
      when: z.string(),
      who: z.string(),
      delivers: ids,
    }),
  ),
  horror: z.array(z.object({ id: z.string(), text: z.string(), at: z.string() })),
  endings: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      requires: ids,
      bad: z.boolean(),
      clock: z.string().optional(),
    }),
  ),
  public: z.object({ hook: z.string(), background: z.string() }),
  opening: ids.describe("开场就能接触到的人物/地点 id（至少两个）"),
} satisfies Record<SectionName, z.ZodType>;

const HINT: Record<SectionName, string> = {
  title: "模组标题。",
  tone: "基调（年代、类型、氛围）。",
  truth: "真相：摘要 + 硬事实表。跑团中不可改，所有线索都要落在这些事实上。",
  revelations: "结论：玩家必须（core）或可以得出的结论。",
  npcs: "人物：动机、资源、秘密、知道什么、撒什么谎（及什么能拆穿）、对什么做出反应、死后留下什么。",
  locations: "地点：描述，以及被毁后残留什么、线索迁往哪。",
  clues: "线索：指向哪个结论、类型、分级、载体（可多个）、找到后通向哪里、依据哪些事实。",
  clocks: "时钟：没人行动时依次发生的事，每格写具体后果和放出的线索。",
  proactive: "主动节点：卡住、缺口、杀人、闹大、时钟推进时，谁上门、带来哪些线索。",
  horror: "恐怖时刻：3–4 个预埋的难忘场面，挂在某个节点上。",
  endings: "结局：需要哪些结论；坏结局标 bad 并写是哪个时钟走满。",
  public: "公开部分：开场引子和玩家可知的背景，不能泄露真相。",
  opening: "开场节点。",
};

const text = (t: string, error = false) => ({
  content: [{ type: "text" as const, text: t }],
  ...(error && { isError: true }),
});

export function prepTools(
  prep: ScenarioPrep,
  onFinish: (scenario: Scenario) => void,
): SdkMcpToolDefinition<any>[] {
  const writers = (Object.keys(SCHEMAS) as SectionName[]).map((section) =>
    tool(
      `write_${section}`,
      `写入（或整段改写）${HINT[section]}`,
      { value: SCHEMAS[section] },
      async (a: { value: unknown }) =>
        text(prep.write(section, a.value as Scenario[typeof section])),
    ),
  );
  return [
    ...writers,
    tool("check", "让引擎校验整本模组，返回每处违规的原因。", {}, async () => {
      const r = prep.check();
      return text(r.text, !r.ok);
    }),
    tool("finish", "交稿：只有校验全部通过才会成功。", {}, async () => {
      const r = prep.finish();
      if (!r.ok) return text(r.text, true);
      onFinish(r.scenario);
      return text("已交稿。");
    }),
  ];
}

export const PREP_TOOLS = [
  ...Object.keys(SCHEMAS).map((s) => `mcp__prep__write_${s}`),
  "mcp__prep__check",
  "mcp__prep__finish",
];

export function createPrepMcpServer(
  prep: ScenarioPrep,
  onFinish: (scenario: Scenario) => void,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "prep",
    version: "0.1.0",
    alwaysLoad: true,
    tools: prepTools(prep, onFinish),
  });
}
