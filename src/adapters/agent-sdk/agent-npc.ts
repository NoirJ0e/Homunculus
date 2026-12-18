import type { TurnContext } from "../../domain/agent.js";
import type { CampaignHouseRule, RuleSystem } from "../../domain/campaign.js";
import type { NpcPort, NpcTurn } from "../../ports/npc.js";
import {
  buildNpcSystemPrompt,
  buildNpcTurnPrompt,
  type NpcKind,
  type NpcRequest,
} from "./npc-prompt.js";
import { dropNoteToSelf } from "./spoken-text.js";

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
  /** Who they are (the persona block / the actor's card) — the end of the
   *  system prompt. */
  readonly persona: string;
  /** An AI teammate (investigator) or a scenario character (ADR-0018). */
  readonly kind?: NpcKind;
  /** The campaign's rule system: the table it sits at, its words (#134). */
  readonly system: RuleSystem;
  /** ADR-0022 #147 — the table's enabled 村规 (their npc text). */
  readonly houseRules?: readonly CampaignHouseRule[];
  /** Who an actor id is, so the scene reads by name. */
  readonly nameOf?: (actorId: string) => string;
  /** Run one turn (system + this turn's prompt), returning its prose
   *  (empty = nothing to add). */
  readonly generate: (req: NpcRequest) => Promise<string>;
}

export class AgentNpc implements NpcPort {
  constructor(private readonly deps: AgentNpcDeps) {}

  async shouldSpeak(_ctx: TurnContext): Promise<boolean> {
    return true; // wake-gate deferred (ADR-0010)
  }

  async takeTurn(ctx: TurnContext): Promise<NpcTurn> {
    const prose = dropNoteToSelf((await this.deps.generate(this.request(ctx))).trim());
    // Models sometimes answer a literal 「空」 for "nothing" (live, 2026-12-02):
    // that is a pass, not a line.
    if (prose.length === 0 || /^[（(]?空[）)]?$/.test(prose)) return { kind: "pass" };
    return { kind: "speak", prose };
  }

  /**
   * ADR-0022 #140 — the character decides (「用掉暂存的大成功吗？」): one turn
   * of the same agent, the scene before it, answering 用 / 不用. Anything
   * that isn't a clear 「用」 is no.
   */
  async choose(ctx: TurnContext, question: string): Promise<boolean> {
    const req = this.request(ctx);
    const answer = await this.deps.generate({
      ...req,
      prompt: `${req.prompt}\n\n## 先做个决定（不是发言）\n${question}\n只回答一个词：用，或不用。`,
    });
    const word = answer.trim().replace(/[。！!.\s「」"“”]/g, "");
    return word === "用" || word.startsWith("用掉") || word === "用它";
  }

  /** This turn's request: the character, then what they see. */
  private request(ctx: TurnContext): NpcRequest {
    return {
      system: buildNpcSystemPrompt(
        this.deps.system,
        this.deps.kind ?? "investigator",
        this.deps.persona,
        this.deps.houseRules,
        ctx.recollection,
      ),
      prompt: buildNpcTurnPrompt({
        transcript: ctx.transcript,
        ...(this.deps.nameOf !== undefined && { nameOf: this.deps.nameOf }),
        ...(ctx.extraInstructions !== undefined && { extraInstructions: ctx.extraInstructions }),
        ...(ctx.direction !== undefined && { direction: ctx.direction }),
      }),
    };
  }
}

export { dropNoteToSelf } from "./spoken-text.js";
