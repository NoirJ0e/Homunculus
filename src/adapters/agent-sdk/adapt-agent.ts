import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../../domain/scenario.js";
import { checkAdaptation, pickHooked } from "../../domain/scenario-check.js";
import { scenarioTerms } from "../../rules/index.js";
import { ScenarioPrep } from "../../runtime/scenario-prep.js";
import { buildAdaptPrompt, type AdaptInvestigator } from "./adapt-prompt.js";
import { createPrepMcpServer, prepToolNames } from "./prep-mcp.js";
import { ISOLATED } from "./sdk-runner.js";

/**
 * adapt-agent.ts — the LIVE adaptation agent (ADR-0017, #95): one query()
 * that starts from the campaign's copy of a 母本 and tailors it to the table,
 * finishing only when `checkAdaptation` passes. HITL glue, like
 * `prep-agent.ts`. Resolves `undefined` if it never got there.
 */
export type Adapt = (
  master: Scenario,
  party: readonly AdaptInvestigator[],
) => Promise<Scenario | undefined>;

export function createAdapt(
  opts: { readonly model?: string; readonly onMessage?: (m: unknown) => void } = {},
): Adapt {
  return async (master, party) => {
    const hooked = pickHooked(party).map((m) => m.actorId);
    const prep = new ScenarioPrep(master.system, {
      from: master,
      check: (s) =>
        checkAdaptation(
          master,
          s,
          party.map((m) => ({ actorId: m.actorId, name: m.name })),
          scenarioTerms(master.system),
        ),
    });
    let done: Scenario | undefined;
    const stream = query({
      prompt: "开始改编。",
      options: {
        ...ISOLATED,
        systemPrompt: buildAdaptPrompt(master.system, party, hooked),
        mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s), { hooks: true }) },
        allowedTools: prepToolNames(master.system, true),
        permissionMode: "bypassPermissions",
        maxTurns: 60,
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
