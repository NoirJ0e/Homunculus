import type { TurnContext } from "../../domain/agent.js";
import type { NpcPort, NpcTurn } from "../../ports/npc.js";
import { buildNpcPrompt } from "./npc-prompt.js";

/**
 * AgentNpc — the production NpcPort (ADR-0009/0010). When the engine pulls this
 * NPC up in a combat round, it runs one LLM turn and speaks.
 *
 * `generate` is the DI seam: production passes a thunk that runs a single
 * Agent-SDK `query()` and returns its text; tests pass a stub. v1 keeps it to
 * speak/pass only — `roll` arrives with dice, and the wake-gate (`shouldSpeak`)
 * is deferred (always speaks), per ADR-0010's first-slice scope.
 */
export interface AgentNpcDeps {
  /** The NPC's resident persona core. */
  readonly persona: string;
  /** Run one NPC turn from a prompt, returning its prose (empty = nothing to add). */
  readonly generate: (prompt: string) => Promise<string>;
}

export class AgentNpc implements NpcPort {
  constructor(private readonly deps: AgentNpcDeps) {}

  async shouldSpeak(_ctx: TurnContext): Promise<boolean> {
    return true; // wake-gate deferred (ADR-0010)
  }

  async takeTurn(ctx: TurnContext): Promise<NpcTurn> {
    const prompt = buildNpcPrompt({
      persona: this.deps.persona,
      transcript: ctx.transcript,
      ...(ctx.extraInstructions !== undefined && { extraInstructions: ctx.extraInstructions }),
    });
    const prose = dropNoteToSelf((await this.deps.generate(prompt)).trim());
    // The prompt says 「回复空（什么都不输出）」— models sometimes answer the
    // literal 「空」 (live, 2026-12-02); that is a pass, not a line.
    if (prose.length === 0 || /^[（(]?空[）)]?$/.test(prose)) return { kind: "pass" };
    return { kind: "speak", prose };
  }
}

/**
 * A model reply that opens with an English note-to-self before the line
 * ("I need to stay in character…" — seen in a #105 rehearsal) shows the table
 * the agent's reasoning. Drop leading lines without CJK when CJK follows; a
 * reply with no CJK at all is kept as is (a character may well speak English).
 */
export function dropNoteToSelf(reply: string): string {
  const lines = reply.split("\n");
  const first = lines.findIndex((l) => /[\u3400-\u9fff]/.test(l));
  return first <= 0 ? reply : lines.slice(first).join("\n").trim();
}
