import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { Coc7Chargen, ChargenResult, StageReply } from "../../runtime/coc7-chargen.js";

/**
 * chargen-mcp.ts — the CoC7 card-creation stage tools (#82). Thin: each tool is
 * one stage call on the {@link Coc7Chargen} state machine, which alone decides
 * what is legal (order, the roll-XOR-assign lock, budgets). A refusal comes back
 * as a tool error carrying the reason, so the agent corrects and continues.
 */
/** API property names must be ASCII: the tool takes abbreviations, the state
 *  machine keeps the zh names sheets are keyed by. */
export const CHAR_KEYS = {
  str: "力量",
  con: "体质",
  dex: "敏捷",
  app: "外貌",
  pow: "意志",
  siz: "体型",
  int: "智力",
  edu: "教育",
} as const;

export const reply = (r: StageReply) => ({
  content: [{ type: "text" as const, text: r.text }],
  ...(!r.ok && { isError: true }),
});

export function chargenTools(
  chargen: Coc7Chargen,
  onFinish: (result: ChargenResult) => void,
): SdkMcpToolDefinition<any>[] {
  const pts = z.record(z.string(), z.number().int());
  return [
    tool(
      "draft_persona",
      "第一步·人设初稿：先写出这个人是谁（名字、背景、性格、长期目标、说话方式），之后的加点围绕它来做。与具体剧情无关、贴合年代与题材。只能写一次。",
      {
        name: z.string(),
        background: z.string(),
        temperament: z.string(),
        goals: z.array(z.string()),
        voice: z.string(),
      },
      async (a) => reply(chargen.draftPersona(a)),
    ),
    tool(
      "roll_characteristics",
      "属性阶段·掷骰：按规则掷一版完整属性（最多 3 次）。掷过就不能再手动指定；之后用 choose_characteristics 选定一版。",
      {},
      async () => reply(chargen.rollCharacteristics()),
    ),
    tool(
      "choose_characteristics",
      "属性阶段·选定：从已掷出的版本里选一版（1 起），落定后属性阶段锁死。",
      { version: z.number().int() },
      async (a) => reply(chargen.chooseCharacteristics(a.version)),
    ),
    tool(
      "assign_characteristics",
      "属性阶段·手动指定（点数购买）：八项属性一次给齐——str 力量、con 体质、dex 敏捷、app 外貌、pow 意志、siz 体型、int 智力、edu 教育；总和 460，每项 5 的倍数，力量/体质/敏捷/外貌/意志 15–90，体型/智力/教育 40–90。只能在没掷过骰时使用，落定后锁死。",
      Object.fromEntries(Object.keys(CHAR_KEYS).map((k) => [k, z.number().int()])) as Record<
        keyof typeof CHAR_KEYS,
        z.ZodNumber
      >,
      async (a) =>
        reply(
          chargen.assignCharacteristics(
            Object.fromEntries(
              Object.entries(a).map(([k, v]) => [CHAR_KEYS[k as keyof typeof CHAR_KEYS], v]),
            ),
          ),
        ),
    ),
    tool(
      "allocate_skills",
      "技能阶段（只能调一次）：occupation=职业名；occupationSkills=职业技能→职业点（最多 8 项 + 信用评级，合计 ≤ 教育×4）；interestSkills=任意技能→兴趣点（合计 ≤ 智力×2）。填的是加点，不是最终值。",
      { occupation: z.string(), occupationSkills: pts, interestSkills: pts },
      async (a) => reply(chargen.allocateSkills(a)),
    ),
    tool(
      "revise_persona",
      "数值定完后·修人设（可选，只能一次）：让人设和最终数值对得上。只传要改的字段，没传的保持不变。数值不能再改。",
      {
        name: z.string().optional(),
        background: z.string().optional(),
        temperament: z.string().optional(),
        goals: z.array(z.string()).optional(),
        voice: z.string().optional(),
      },
      async (a) => reply(chargen.revisePersona(a)),
    ),
    tool("finish", "定稿交卡：人设、属性、技能都完成后调用。", {}, async () => {
      const done = chargen.finish();
      if (!done.ok) return reply(done);
      onFinish(done.result);
      return reply({ ok: true, text: "已交卡。" });
    }),
  ];
}

export function createChargenMcpServer(
  chargen: Coc7Chargen,
  onFinish: (result: ChargenResult) => void,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "chargen",
    version: "0.1.0",
    // Always in the prompt: the agent must not need a ToolSearch to start.
    alwaysLoad: true,
    tools: chargenTools(chargen, onFinish),
  });
}
