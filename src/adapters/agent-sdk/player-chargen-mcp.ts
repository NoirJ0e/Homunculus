import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { CardCreationSession } from "../../runtime/card-creation-session.js";
import type { StageReply } from "../../runtime/coc7-chargen.js";
import { CHAR_KEYS, reply } from "./chargen-mcp.js";

/**
 * player-chargen-mcp.ts — the open-card assistant's tools for a HUMAN CoC7 card
 * (#84). The assistant writes down what the player settled on; the
 * {@link Coc7Chargen} on the room's session decides what is legal. The dice are
 * NOT here: rolling and choosing a version are the player's own buttons, so the
 * assistant can't roll for them (or re-roll a bad set). The session is resolved
 * lazily — it is bound after the assistant starts.
 */
export function playerChargenTools(
  resolveSession: () => CardCreationSession | undefined,
): SdkMcpToolDefinition<any>[] {
  const run = (step: (session: CardCreationSession) => StageReply) => {
    const session = resolveSession();
    if (!session?.chargen)
      return reply({ ok: false, text: "开卡房间已经关了，草稿没处落。请玩家重新点「开卡」。" });
    const r = step(session);
    session.changed();
    return reply(r);
  };
  const pts = z.record(z.string(), z.number().int());
  return [
    tool(
      "draft_persona",
      "写下（或整版覆盖）玩家确认过的人设：名字、背景、性格、长期目标、说话方式。随时可以再调来改，玩家改主意就再写一版。",
      {
        name: z.string(),
        background: z.string(),
        temperament: z.string(),
        goals: z.array(z.string()),
        voice: z.string(),
      },
      async (a) => run((s) => s.chargen!.draftPersona(a)),
    ),
    tool(
      "assign_characteristics",
      "玩家选择手动指定属性（点数购买）时，把玩家确认过的八项属性一次写下：str 力量、con 体质、dex 敏捷、app 外貌、pow 意志、siz 体型、int 智力、edu 教育；总和 460，每项 5 的倍数，力量/体质/敏捷/外貌/意志 15–90，体型/智力/教育 40–90。玩家掷过骰就不能用；写下后锁死。",
      Object.fromEntries(Object.keys(CHAR_KEYS).map((k) => [k, z.number().int()])) as Record<
        keyof typeof CHAR_KEYS,
        z.ZodNumber
      >,
      async (a) =>
        run((s) =>
          s.chargen!.assignCharacteristics(
            Object.fromEntries(
              Object.entries(a).map(([k, v]) => [CHAR_KEYS[k as keyof typeof CHAR_KEYS], v]),
            ),
          ),
        ),
    ),
    tool(
      "allocate_skills",
      "把玩家确认过的技能分配写下（属性定了之后）：occupation=职业名；occupationSkills=职业技能→职业点（最多 8 项 + 信用评级，合计 ≤ 教育×4）；interestSkills=任意技能→兴趣点（合计 ≤ 智力×2）。填的是加点，不是最终值。再调一次就整版替换。",
      { occupation: z.string(), occupationSkills: pts, interestSkills: pts },
      async (a) => run((s) => s.chargen!.allocateSkills(a)),
    ),
  ];
}

export const PLAYER_CHARGEN_TOOLS = [
  "draft_persona",
  "assign_characteristics",
  "allocate_skills",
].map((t) => `mcp__chargen__${t}`);

export function createPlayerChargenMcpServer(
  resolveSession: () => CardCreationSession | undefined,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "chargen",
    version: "0.1.0",
    alwaysLoad: true,
    tools: playerChargenTools(resolveSession),
  });
}
