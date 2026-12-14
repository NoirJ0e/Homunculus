import { query } from "@anthropic-ai/claude-agent-sdk";
import type { ActorId } from "../../domain/ids.js";
import { createSoul } from "../../domain/soul.js";
import type { CampaignLegality, VerifiableCard } from "../../runtime/card-verifier.js";
import { Coc7Chargen, type ChargenResult } from "../../runtime/coc7-chargen.js";
import { createChargenMcpServer } from "./chargen-mcp.js";
import { buildChargenPrompt } from "./chargen-prompt.js";
import { ISOLATED } from "./sdk-runner.js";

/**
 * chargen-agent.ts — the LIVE AI-teammate card-creation agent (#82, CoC7): one
 * query() that walks the stage tools to `finish`. The irreducible HITL glue
 * (real LLM), like `card-llm-seams.ts`; the state machine, tools and prompt it
 * composes are unit-tested. Resolves `undefined` if the agent never finished —
 * the caller falls back to the deterministic preset.
 */
export type AiChargen = (input: {
  readonly actorId: ActorId;
  readonly legality: CampaignLegality;
  /** The player's free-text wish ("我想要个多金的侦探", #83). Absent → the
   *  agent decides everything itself. */
  readonly request?: string;
}) => Promise<VerifiableCard | undefined>;

const TOOLS = [
  "draft_persona",
  "roll_characteristics",
  "choose_characteristics",
  "assign_characteristics",
  "allocate_skills",
  "revise_persona",
  "finish",
].map((t) => `mcp__chargen__${t}`);

export function createAiChargen(
  opts: {
    readonly rng?: () => number;
    readonly onMessage?: (message: unknown) => void;
  } = {},
): AiChargen {
  return async ({ actorId, legality, request }) => {
    const chargen = new Coc7Chargen(opts.rng ?? Math.random);
    let result: ChargenResult | undefined;
    const stream = query({
      prompt: "开始开卡。",
      options: {
        ...ISOLATED,
        systemPrompt: buildChargenPrompt({
          legality,
          ...(request !== undefined && { request }),
        }),
        mcpServers: { chargen: createChargenMcpServer(chargen, (r) => (result = r)) },
        allowedTools: TOOLS,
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
