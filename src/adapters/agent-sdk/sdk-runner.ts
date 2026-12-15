import {
  query,
  type McpSdkServerConfigWithInstance,
  type Options,
} from "@anthropic-ai/claude-agent-sdk";
import type { Referee } from "../../engine/referee.js";
import { createDmMcpServer, type DmSkillOptions } from "./engine-mcp.js";
import { SCENARIO_TOOLS } from "./scenario-mcp.js";

/**
 * sdk-runner.ts — the live Agent-SDK glue (ADR-0010). NOT unit-tested: it is the
 * irreducible HITL boundary (real query(), real auth via CLAUDE_CODE_OAUTH_TOKEN
 * / ANTHROPIC_API_KEY in env). The testable cores are the drivers/prompts that
 * consume these via DI seams. Validated by the Phase-0 spike + the Phase-5 run.
 */

/**
 * Every query() runs isolated from the host machine: no filesystem settings (the
 * SDK otherwise loads ~/.claude — CLAUDE.md, hooks, memory, skills — which leaked
 * into an NPC's lines in the #64 live run) and no built-in tools (bypassPermissions
 * would let any agent run Bash; allowedTools does NOT restrict under bypass). Only
 * the MCP servers a call passes are reachable.
 */
export const ISOLATED: Pick<Options, "settingSources" | "tools" | "model"> = {
  settingSources: [],
  tools: [],
};

/**
 * The model every agent runs on (set once at startup from config). Unset, the
 * SDK picks its own default — claude-sonnet-4-6, an older model that wrote
 * look-alike-character typos into long Chinese text (ADR-0017 prep runs). A
 * call that passes its own `model` after spreading ISOLATED still wins.
 */
export function useAgentModel(model: string): void {
  ISOLATED.model = model;
}

/** Collect the assistant text from a finished one-shot query stream. `onMessage`
 *  (optional) taps each raw message for the trace before text extraction. */
async function collectText(
  stream: AsyncIterable<unknown>,
  onMessage?: (message: unknown) => void,
): Promise<string> {
  let out = "";
  for await (const raw of stream) {
    onMessage?.(raw);
    const msg = raw as {
      type: string;
      error?: string;
      message?: { content?: Array<{ type: string; text?: string }> };
    };
    if (msg.type === "assistant") {
      if (msg.error) throw new Error(`NPC query error: ${msg.error}`);
      for (const block of msg.message?.content ?? []) {
        if (block.type === "text" && block.text) out += block.text;
      }
    }
  }
  return out;
}

/** The NPC's `generate` seam: one self-contained query turn → its prose.
 *  `onMessage` (optional) taps the stream for the trace. */
export async function npcGenerate(
  prompt: string,
  onMessage?: (message: unknown) => void,
): Promise<string> {
  return collectText(
    query({
      prompt,
      options: {
        ...ISOLATED,
        permissionMode: "bypassPermissions",
        maxTurns: 1,
        thinking: { type: "enabled" },
      },
    }),
    onMessage,
  );
}

/**
 * The DM's `runQuery` seam: a long-lived self-driving query() wired to the
 * engine's MCP tools. allowedTools is a strict allowlist of the two engine
 * tools, so the DM cannot reach the SDK's built-in Bash/file tools.
 */
export function dmQueryStream(
  referee: Referee,
  systemPrompt: string,
  skills?: DmSkillOptions,
  /** ADR-0017 #94 — the campaign has a scenario: the DM reads it through the
   *  scenario tools and records clues by id; the template spine tools
   *  (advance_milestone, free-text discover_lead) are off. */
  scenario?: {
    readonly server: McpSdkServerConfigWithInstance;
    /** #96 — counts beats; returns the engine's stall nudge. */
    readonly onNarrate: () => string | undefined;
  },
  /** The previous turn's session: carry on from it instead of opening again. */
  resume?: string,
): AsyncIterable<unknown> {
  const spine = scenario
    ? "按团本推进：玩家接触人物或地点前先用 npc_card / place_card 查；玩家拿到线索就用 discover_clue 记下 id；觉得卡住时 gap_view 看局势。玩家拖延/原地打转时 advance_clock 让世界时钟走（它会给你写好的后果），或者 trigger_proactive 让世界找上门来。"
    : "循着剧情脊柱推进：抵达一个里程碑就 advance_milestone，撒线索时 discover_lead；玩家拖延/原地打转时 advance_clock 让世界时钟走，并用越来越明显的软引力（线索→NPC→世界自走）隐形把大方向拽回。";
  const opening =
    "【准备】如果 narrate / nominate / call_check / advance_milestone 等 engine 工具没有直接列在你的可用工具里（它们可能是延迟加载的），先调用一次 ToolSearch 用 `select:mcp__engine__narrate,mcp__engine__nominate,mcp__engine__call_check,mcp__engine__advance_milestone,mcp__engine__discover_lead,mcp__engine__advance_clock` 把它们加载进来，再开始。" +
    "开始主持这场牌局：先用 narrate 发一段开场叙事，再用 nominate 逐个点名在场角色（一次只点一个，写一句 in-fiction 的点名 cue）；" +
    "每点一个就看它返回的「这一拍做了什么 + 还剩谁没点」，据此推进；把本轮在场的人都点完后再 narrate 收尾、进下一轮。" +
    "当你从 nominate 的返回里看见某个角色的行动需要机械结算（检定/攻击）时，用 call_check 对该角色喊检定（声明技能、难度=DC、mode），" +
    "然后再 nominate 那个角色——由它自己掷骰（真人在页面的检定卡片上掷），你不要替它掷。" +
    spine;
  return query({
    prompt: resume
      ? "继续主持这场牌局：从上一拍接着来，不要重新开场、不要重复已经叙述过的场景。" +
        (scenario ? "先用 gap_view 看一眼局势，" : "") +
        "然后接着点名、推进。"
      : opening,
    options: {
      ...ISOLATED,
      systemPrompt,
      mcpServers: {
        engine: createDmMcpServer(referee, skills, scenario?.onNarrate),
        ...(scenario && { scenario: scenario.server }),
      },
      allowedTools: [
        "mcp__engine__narrate",
        "mcp__engine__nominate",
        // #44 — the AIDM 喊检定 (declares WHAT to roll); the player pulls the
        // trigger via `/check`, the NPC via its own `roll`. The AIDM never
        // auto-rolls (ADR-0013); a silent human holds the barrier (ADR-0003).
        "mcp__engine__call_check",
        // #45 — the plot spine (ADR-0007). The AIDM steers toward the next
        // milestone, drops leads, and on player delay advances the hidden world
        // clock (soft gravity) — all in-fiction; players never see clock digits.
        // A scenario's clocks have written consequences: its own advance_clock
        // replaces the engine's bare tick.
        ...(scenario
          ? SCENARIO_TOOLS
          : [
              "mcp__engine__advance_milestone",
              "mcp__engine__discover_lead",
              "mcp__engine__advance_clock",
            ]),
      ],
      ...(resume !== undefined && { resume }),
      permissionMode: "bypassPermissions",
      // Extended thinking on, so the trace captures the AIDM's methodology and —
      // crucially — WHY it does or does not call a tool (e.g. skips call_check).
      thinking: { type: "enabled" },
    },
  });
}
