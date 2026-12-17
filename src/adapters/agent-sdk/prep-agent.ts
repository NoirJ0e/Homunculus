import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../../domain/scenario.js";
import { ScenarioPrep } from "../../runtime/scenario-prep.js";
import { createPrepMcpServer, prepToolNames } from "./prep-mcp.js";
import { buildPrepPrompt, type PrepSeed } from "./prep-prompt.js";
import { ISOLATED } from "./sdk-runner.js";

/**
 * prep-agent.ts — the LIVE quick-prep agent (ADR-0017, #93): one query() that
 * writes a 母本 section by section and fixes it until the engine accepts it.
 * The irreducible HITL glue (real LLM), like `chargen-agent.ts`; the state
 * machine, tools, checker and prompt it composes are unit-tested. Resolves
 * `undefined` if the agent never got a scenario past the checker.
 */
export type QuickPrep = (seed: PrepSeed) => Promise<Scenario | undefined>;

export function createQuickPrep(
  opts: {
    readonly onMessage?: (message: unknown) => void;
    readonly maxTurns?: number;
    /** Override the model (quick prep trades depth for speed). */
    readonly model?: string;
  } = {},
): QuickPrep {
  return async (seed) => {
    const prep = new ScenarioPrep(seed.system);
    let done: Scenario | undefined;
    const stream = query({
      prompt: "开始写这本模组。",
      options: {
        ...ISOLATED,
        systemPrompt: buildPrepPrompt(seed),
        mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s)) },
        allowedTools: prepToolNames(seed.system),
        permissionMode: "bypassPermissions",
        maxTurns: opts.maxTurns ?? 60,
        ...(opts.model !== undefined && { model: opts.model }),
      },
    });
    for await (const message of stream) {
      opts.onMessage?.(message);
      if (done) break;
    }
    return done;
  };
}
