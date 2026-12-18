import { query } from "@anthropic-ai/claude-agent-sdk";
import type { CampaignHouseRule } from "../../domain/campaign.js";
import type { ActorId } from "../../domain/ids.js";
import { createSoul } from "../../domain/soul.js";
import { ruleSystem, type ChargenFinish } from "../../rules/index.js";
import type { CampaignLegality, VerifiableCard } from "../../runtime/card-verifier.js";
import { chargenToolNames, chargenTools, createChargenMcpServer } from "./chargen-mcp.js";
import { ISOLATED } from "./sdk-runner.js";
import { withHouseRules } from "./house-rule-prompt.js";

/**
 * chargen-agent.ts — the LIVE AI-teammate card-creation agent (#82): one
 * query() that walks the campaign system's stage tools to `finish` (#132: the
 * builder, its tools and its prompt are the rule system's). The irreducible
 * HITL glue (real LLM), like `card-llm-seams.ts`; the state machine, tools and
 * prompt it composes are unit-tested. Resolves `undefined` if the agent never
 * finished, or the system has no card creation — the caller falls back to the
 * deterministic preset.
 */
export type AiChargen = (input: {
  readonly actorId: ActorId;
  readonly legality: CampaignLegality;
  /** The player's free-text wish ("我想要个多金的侦探", #83). Absent → the
   *  agent decides everything itself. */
  readonly request?: string;
  /** ADR-0022 #147 — the campaign's enabled 村规 (their chargen text). */
  readonly houseRules?: readonly CampaignHouseRule[];
}) => Promise<VerifiableCard | undefined>;

export function createAiChargen(
  opts: {
    readonly rng?: () => number;
    readonly onMessage?: (message: unknown) => void;
  } = {},
): AiChargen {
  return async ({ actorId, legality, request, houseRules }) => {
    const module = ruleSystem(legality.system).chargen;
    if (!module) return undefined;
    const chargen = module.create(opts.rng ?? Math.random, "agent");
    let result: Extract<ChargenFinish, { ok: true }> | undefined;
    const tools = chargenTools(chargen, { mode: "agent", onFinish: (r) => (result = r) });
    const stream = query({
      prompt: "开始开卡。",
      options: {
        ...ISOLATED,
        systemPrompt: withHouseRules(
          module.prompt({
            mode: "agent",
            vault: false,
            ...(legality.tone !== undefined && { tone: legality.tone }),
            ...(legality.era !== undefined && { era: legality.era }),
            ...(legality.levelBand !== undefined && { levelBand: legality.levelBand }),
            ...(request !== undefined && { request }),
          }),
          houseRules,
          "chargen",
        ),
        mcpServers: { chargen: createChargenMcpServer(tools) },
        allowedTools: chargenToolNames(tools),
        permissionMode: "bypassPermissions",
        maxTurns: 24,
      },
    });
    for await (const message of stream) {
      opts.onMessage?.(message);
      if (result) break;
    }
    if (!result) return undefined;
    return { soul: createSoul(actorId, result.persona), sheet: result.sheet };
  };
}
