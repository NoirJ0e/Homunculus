import { query, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import type { Referee } from "../../engine/referee.js";
import { createDmMcpServer, type DmSkillOptions } from "./engine-mcp.js";
import type { ContestJudge } from "../../domain/scenario-ledger.js";
import { SCENARIO_TOOLS } from "./scenario-mcp.js";
import { buildDmKickoff } from "./dm-prompt.js";
import type { NpcRequest } from "./npc-prompt.js";
import { ISOLATED, runOnce } from "./run-query.js";
import type { BoundHouseTool } from "../../runtime/house-mechanics.js";

/**
 * sdk-runner.ts — the live Agent-SDK glue (ADR-0010). NOT unit-tested: it is the
 * irreducible HITL boundary (real query(), real auth via CLAUDE_CODE_OAUTH_TOKEN
 * / ANTHROPIC_API_KEY in env). The testable cores are the drivers/prompts that
 * consume these via DI seams. Validated by the Phase-0 spike + the Phase-5 run.
 */

export { ISOLATED, useAgentModel } from "./run-query.js";

/** The NPC's `generate` seam: one self-contained query turn → its prose.
 *  `onMessage` (optional) taps the stream for the trace; `signal` aborts the
 *  call (#108: a timed-out attempt is stopped, not left running). */
export async function npcGenerate(
  req: NpcRequest,
  onMessage?: (message: unknown) => void,
  signal?: AbortSignal,
): Promise<string> {
  const r = await runOnce({
    systemPrompt: req.system,
    prompt: req.prompt,
    maxTurns: 1,
    thinking: true,
    ...(onMessage !== undefined && { onMessage }),
    ...(signal !== undefined && { signal }),
  });
  return r.aborted ? "" : r.text;
}

/**
 * The DM's `runQuery` seam: a long-lived self-driving query() wired to the
 * engine's and the scenario's MCP tools. allowedTools is a strict allowlist of
 * them, so the DM cannot reach the SDK's built-in Bash/file tools.
 */
export interface DmQueryOptions {
  readonly referee: Referee;
  readonly systemPrompt: string;
  readonly skills?: DmSkillOptions;
  /** The table's rule system (the kickoff's dice language). */
  readonly system?: string;
  /** ADR-0017 #94 — the campaign's scenario: the DM reads it through the
   *  scenario tools and records clues by id. Every table has one (ADR-0020). */
  readonly scenario: {
    readonly server: McpSdkServerConfigWithInstance;
    /** #96 — counts beats; returns the engine's stall nudge. */
    readonly onNarrate: () => string | undefined;
    /** #145 — rates a social contest by the evidence found. */
    readonly contest?: ContestJudge;
  };
  /** ADR-0022 #140 — the DM tools the table's 机制村规 add. */
  readonly houseTools?: readonly BoundHouseTool[];
  /** The previous turn's session: carry on from it instead of opening again. */
  readonly resume?: string;
  /** The first user turn, in place of the table's kickoff (the check-eval
   *  bench drops the DM into the middle of a game, #141). */
  readonly kickoff?: string;
  /** Stops the query from outside (the eval bench aborts once it has the
   *  DM's decision). */
  readonly abortController?: AbortController;
}

export function dmQueryStream(o: DmQueryOptions): AsyncIterable<unknown> {
  const { referee, systemPrompt, skills, scenario, resume } = o;
  const houseTools = o.houseTools ?? [];
  return query({
    prompt:
      o.kickoff ??
      buildDmKickoff({
        ...(o.system !== undefined && { system: o.system }),
        resume: resume !== undefined,
      }),
    options: {
      ...ISOLATED,
      ...(o.abortController !== undefined && { abortController: o.abortController }),
      systemPrompt,
      mcpServers: {
        engine: createDmMcpServer(
          referee,
          skills,
          scenario.onNarrate,
          scenario.contest,
          houseTools,
        ),
        scenario: scenario.server,
      },
      allowedTools: [
        "mcp__engine__narrate",
        "mcp__engine__nominate",
        // #44 — the AIDM 喊检定 (declares WHAT to roll); the player pulls the
        // trigger via `/check`, the NPC via its own `roll`. The AIDM never
        // auto-rolls (ADR-0013); a silent human holds the barrier (ADR-0003).
        "mcp__engine__call_check",
        "mcp__engine__call_roll",
        // ADR-0023 #157 — the world's damage, and saving the dying.
        "mcp__engine__deal_damage",
        "mcp__engine__stabilize",
        // ADR-0017 — the scenario: cards, clues, its clocks and proactive nodes.
        ...SCENARIO_TOOLS,
        // ADR-0022 #140 — the table's 机制村规 (「暂存的大成功」 grants one).
        ...houseTools.map((t) => `mcp__engine__${t.name}`),
      ],
      ...(resume !== undefined && { resume }),
      permissionMode: "bypassPermissions",
      // Extended thinking on, so the trace captures the AIDM's methodology and —
      // crucially — WHY it does or does not call a tool (e.g. skips call_check).
      thinking: { type: "enabled" },
    },
  });
}
