import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { ChargenFinish, ChargenMode, StagedChargen, StageReply } from "../../rules/index.js";

/**
 * chargen-mcp.ts — a card builder's tools as Agent-SDK tools (#82 / #84,
 * generic since #132). Thin and system-blind: each tool is one of the
 * builder's own `actions` (the rule system declares them, zod parameters and
 * all), and the builder alone decides what is legal. A refusal comes back as a
 * tool error carrying the reason, so the agent corrects and continues.
 *
 *   agent   an AI teammate's agent: every action, plus `finish` (hand the card in)
 *   player  a human's card assistant: no `agentOnly` actions (the dice are the
 *           player's own buttons), no finish (the player submits)
 */

export interface ChargenToolOptions {
  readonly mode: ChargenMode;
  /** The room is still open (player mode: the card room may close under a
   *  running assistant). Default: always. */
  readonly live?: () => boolean;
  /** After every successful step (player mode: push the panel). */
  readonly onChange?: () => void;
  /** Agent mode: the finished card, when `finish` succeeds. */
  readonly onFinish?: (card: Extract<ChargenFinish, { ok: true }>) => void;
}

const reply = (r: StageReply) => ({
  content: [{ type: "text" as const, text: r.text }],
  ...(!r.ok && { isError: true }),
});

const CLOSED: StageReply = {
  ok: false,
  text: "开卡房间已经关了，草稿没处落。请玩家重新点「开卡」。",
};

export function chargenTools(
  chargen: StagedChargen,
  opts: ChargenToolOptions,
): SdkMcpToolDefinition<any>[] {
  const step = (run: () => StageReply) => {
    if (opts.live && !opts.live()) return reply(CLOSED);
    const r = run();
    if (r.ok) opts.onChange?.();
    return reply(r);
  };
  const actions = chargen.actions.filter((a) => opts.mode === "agent" || !a.agentOnly);
  return [
    ...actions.map((a) =>
      tool(a.name, a.description, a.params, async (args) =>
        step(() => a.run(args as Record<string, unknown>)),
      ),
    ),
    ...(opts.mode === "agent"
      ? [
          tool("finish", "定稿交卡：开卡的每一步都完成后调用。", {}, async () => {
            const done = chargen.finish();
            if (!done.ok) return reply({ ok: false, text: done.reason });
            opts.onFinish?.(done);
            return reply({ ok: true, text: "已交卡。" });
          }),
        ]
      : []),
  ];
}

/** The tools' names as the SDK allows them (`mcp__chargen__…`). */
export const chargenToolNames = (tools: readonly SdkMcpToolDefinition<any>[]): string[] =>
  tools.map((t) => `mcp__chargen__${t.name}`);

export function createChargenMcpServer(
  tools: SdkMcpToolDefinition<any>[],
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "chargen",
    version: "0.1.0",
    // Always in the prompt: the agent must not need a ToolSearch to start.
    alwaysLoad: true,
    tools,
  });
}
