import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { RuleSystem } from "../../domain/campaign.js";
import type { Scenario, SystemSectionName } from "../../domain/scenario.js";
import { ruleSystem, type Vocabulary } from "../../rules/index.js";
import {
  LIST_SECTIONS,
  sectionLabel,
  sectionsOf,
  type ListItem,
  type ListSection,
  type ScenarioPrep,
  type SectionName,
} from "../../runtime/scenario-prep.js";

/**
 * prep-mcp.ts — the prep agent's tools (ADR-0017, #93): one writer per
 * section of the scenario, `check` (the engine's verdict with reasons) and
 * `finish` (only with no violations). Thin — {@link ScenarioPrep} and
 * `scenario-check.ts` decide what is acceptable. The sections and the words
 * are the draft's system's (#134).
 */

const ids = z.array(z.string());
const lie = z.object({
  about: z.string().describe("他在哪件事上撒谎（事实或线索 id）"),
  topic: z.string().describe("这件事用他自己会用的几个字说（「1912 年那份卷宗」「那晚码头的事」）"),
  cover: z.string().describe("他嘴上实际怎么说——要经得起常识追问，只有拿出证据才拆得穿"),
  why: z.string(),
  exposedBy: ids.describe("能拆穿它的线索 id"),
});
const reaction = z.object({
  trigger: z.string(),
  action: z.string(),
  dmOnly: z
    .literal(true)
    .optional()
    .describe(
      "true = 这是世界层面的后果或给主持人的说明（他会死、警方会来、原文建议），不是他自己选择做的事；他的扮演者看不到",
    ),
});
const onLost = z.object({
  remains: z.string().describe("失去它之后留下的痕迹（便条、残页、目击者）"),
  moves: z.record(z.string(), z.string()).describe("线索 id → 接手它的载体 id"),
});

/** Each section's shape; the descriptions speak the system's words (#134). */
const schemas = (v: Vocabulary) =>
  ({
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
        name: z
          .string()
          .describe("简短的显示名（如「诺特先生」），身份写进 persona，不要带括号译名和头衔后缀"),
        persona: z
          .string()
          .describe(
            "他是什么样的人、怎么说话：身份、脾气、口头禅、说话的腔调——给扮演他的 agent 定声音",
          ),
        inMind: z
          .string()
          .describe(
            "他心里知道和以为的事，用他的视角写（「我只知道马卡里奥家住了一年就出事了」），不是给主持人的说明；他不知道的别写",
          ),
        variants: z
          .array(
            z.object({
              id: z.string(),
              when: z
                .string()
                .describe(`什么情况下是这一种（给 DM 看，比如「${v.character}的法律检定失败」）`),
              persona: z.string().optional(),
              motive: z.string().optional(),
              secret: z.string().optional(),
              inMind: z.string().optional(),
              lies: z.array(lie).optional().describe("只有这一种才会撒的谎（替换人物本身的）"),
              reactsTo: z
                .array(reaction)
                .optional()
                .describe("只有这一种才有的反应（替换人物本身的）"),
            }),
          )
          .optional()
          .describe(
            "这个人是哪一种人要看场上情况时才写（原文「若……则……」）：每种写清 when 和它不同的为人/动机/秘密/心里知道的事；人物本身的字段只写两种都成立的部分",
          ),
        tier: z
          .enum(["key", "minor"])
          .describe(
            "key = 重要人物，由独立 agent 扮演（承载核心线索、撒谎、能推动局面的必须是 key）；minor = 次要人物，由 DM 代言",
          ),
        motive: z.string(),
        resources: z.string(),
        secret: z.string(),
        knows: ids.describe("知道的事实或线索 id"),
        lies: z.array(lie),
        reactsTo: z.array(reaction),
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
    hooks: z.array(
      z.object({
        id: z.string(),
        investigator: z.string().describe(`${v.character}的 actorId`),
        name: z.string().describe(`${v.character}的名字`),
        text: z.string().describe(`这个${v.character}和故事的联系，用他卡上已有的背景/职业/目标`),
        ties: ids.describe("牵涉的人物/地点/线索/事实 id"),
      }),
    ),
  }) satisfies Record<SectionName, z.ZodType>;

const hints = (v: Vocabulary): Record<Exclude<SectionName, SystemSectionName>, string> => ({
  title: "模组标题。",
  tone: "基调（年代、类型、氛围）。",
  truth: "真相：摘要 + 硬事实表。跑团中不可改，所有线索都要落在这些事实上。",
  revelations: "结论：玩家必须（core）或可以得出的结论。",
  npcs: "人物：重要还是次要、为人与说话方式、他心里知道和以为的事（他的视角）、动机、资源、秘密、知道什么（id）、撒什么谎（及什么能拆穿）、对什么做出反应（世界后果标 dmOnly）、死后留下什么。",
  locations: "地点：描述，以及被毁后残留什么、线索迁往哪。",
  clues: "线索：指向哪个结论、类型、分级、载体（可多个）、找到后通向哪里、依据哪些事实。",
  clocks: "时钟：没人行动时依次发生的事，每格写具体后果和放出的线索。",
  proactive: "主动节点：卡住、缺口、杀人、闹大、时钟推进时，谁上门、带来哪些线索。",
  endings: "结局：需要哪些结论；坏结局标 bad 并写是哪个时钟走满。",
  public: "公开部分：开场引子和玩家可知的背景，不能泄露真相。",
  opening: "开场节点。",
  hooks: `钩子：把这桌的某位${v.character}和故事连起来（旧交、专业、过去、私人利害）。`,
});

/** A section's hint (a system's own: its books say, #134). */
function hintOf(system: RuleSystem, section: SectionName): string {
  const r = ruleSystem(system);
  const core = hints(r.vocabulary) as Partial<Record<SectionName, string>>;
  const own = r.books?.sections.find((s) => s.key === section);
  return core[section] ?? (own ? `${own.label}：${own.hint}` : sectionLabel(system, section));
}

const text = (t: string, error = false) => ({
  content: [{ type: "text" as const, text: t }],
  ...(error && { isError: true }),
});

/**
 * Items per put call. One-at-a-time was the fix for look-alike-character
 * typos in long batches — on claude-sonnet-4-6. On the 5.x models small
 * batches are clean and save turns (#99: full prep spent 8.5 minutes writing
 * 28 clues one call each).
 */
export const PUT_BATCH = 5;

/** Sections written whole (short); the rest are lists written in small batches. */
const wholeOf = (sections: readonly SectionName[]) =>
  sections.filter(
    (k): k is Exclude<SectionName, ListSection> =>
      !(LIST_SECTIONS as readonly string[]).includes(k),
  );

/** List sections a tool set writes: the book's (#134: a system's own only
 *  when it has them), hooks only when adapting (#95). */
const listsFor = (sections: readonly SectionName[], hooks: boolean) =>
  LIST_SECTIONS.filter((s) => (s === "hooks" ? hooks : sections.includes(s)));

/** Which tools a prep agent gets. Defaults: every section (hooks only when
 *  adapting), check and finish. Full prep's specialists (#99) each get only
 *  their sections — registered, not just allowed: allowedTools doesn't
 *  restrict under bypassPermissions. */
export interface PrepToolOptions {
  readonly hooks?: boolean;
  readonly only?: readonly SectionName[];
  readonly check?: boolean;
  readonly finish?: boolean;
}

export function prepTools(
  prep: ScenarioPrep,
  onFinish: (scenario: Scenario) => void,
  opts: PrepToolOptions = {},
): SdkMcpToolDefinition<any>[] {
  const SCHEMAS = schemas(ruleSystem(prep.system).vocabulary);
  const hint = (s: SectionName) => hintOf(prep.system, s);
  const mine = (s: SectionName) => !opts.only || opts.only.includes(s);
  const writers = wholeOf(prep.sections)
    .filter(mine)
    .map((section) =>
      tool(
        `write_${section}`,
        `写入（或整段改写）${hint(section)}`,
        { value: SCHEMAS[section] },
        async (a: { value: unknown }) =>
          text(prep.write(section, a.value as Scenario[typeof section])),
      ),
    );
  const lists = listsFor(prep.sections, opts.hooks ?? false)
    .filter(mine)
    .flatMap((section) => [
      tool(
        `put_${section}`,
        `加入或替换（同 id 则替换）1–${PUT_BATCH} 条。${hint(section)}`,
        {
          items: z
            .array((SCHEMAS[section] as z.ZodArray<z.ZodType>).element)
            .min(1)
            .max(PUT_BATCH),
        },
        async (a: { items: unknown[] }) =>
          text(
            a.items.map((item) => prep.put(section, item as ListItem<typeof section>)).join("\n"),
          ),
      ),
      tool(
        `remove_${section}`,
        `删除一条${hint(section).split("：")[0]}。`,
        { id: z.string() },
        async (a: { id: string }) => text(prep.remove(section, a.id)),
      ),
    ]);
  return [
    ...writers,
    ...lists,
    tool("read_draft", "读回整本草稿（交稿前通读一遍，找错别字、前后矛盾的地方）。", {}, async () =>
      text(prep.render()),
    ),
    ...(opts.check === false
      ? []
      : [
          tool("check", "让引擎校验整本模组，返回每处违规的原因。", {}, async () => {
            const r = prep.check();
            return text(r.text, !r.ok);
          }),
        ]),
    ...(opts.finish === false
      ? []
      : [
          tool("finish", "交稿：只有校验全部通过才会成功。", {}, async () => {
            const r = prep.finish();
            if (!r.ok) return text(r.text, true);
            onFinish(r.scenario);
            return text("已交稿。");
          }),
        ]),
  ];
}

/** The tool names a prep agent for a book of `system` is allowed. */
export const prepToolNames = (system: RuleSystem, hooks = false) => [
  ...wholeOf(sectionsOf(system)).map((s) => `mcp__prep__write_${s}`),
  ...listsFor(sectionsOf(system), hooks).flatMap((s) => [
    `mcp__prep__put_${s}`,
    `mcp__prep__remove_${s}`,
  ]),
  "mcp__prep__read_draft",
  "mcp__prep__check",
  "mcp__prep__finish",
];

export function createPrepMcpServer(
  prep: ScenarioPrep,
  onFinish: (scenario: Scenario) => void,
  opts: PrepToolOptions = {},
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "prep",
    version: "0.1.0",
    alwaysLoad: true,
    tools: prepTools(prep, onFinish, opts),
  });
}
