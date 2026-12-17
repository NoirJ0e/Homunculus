import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { DiceSystem } from "../../ports/card-store.js";
import { ruleSystem } from "../../rules/index.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import {
  CardCreationSession,
  noChargenMessage,
  type CardCreationSessionTable,
  type StartCardAssistant,
} from "../../runtime/card-creation-session.js";

/**
 * create-character-card-handler.ts — the `/create-character-card` handler
 * (ADR-0012 Phase 5, #34), wired into #31's router as the player-scoped
 * `create-character-card` registration. The router already gates it to roster
 * members; this handler runs only the per-player open-card launch:
 *
 *   0. ask the campaign's system for its card builder (#132) — a system
 *      without one can't open a card room, and the player is told so;
 *   1. launch the player's PRIVATE thread (admin port `createThread` — the live
 *      thread create is HITL glue, injected here as a seam);
 *   2. start the open-card assistant for that thread, getting its streaming
 *      `deliver` (the live `query()` is HITL glue, also injected);
 *   3. BIND `threadId → session` in the table so the dispatcher routes the
 *      thread's free text to this session (not topic routing);
 *   4. post the system's onboarding message (the dice are the player's own
 *      buttons, #84).
 *
 * Every collaborator that touches the room / the LLM is an injected seam, so
 * the handler is fully unit-tested with recording stubs.
 */

export interface CreateCharacterCardDeps {
  /** Where `threadId → session` is registered for the dispatcher to read. */
  readonly sessionTable: CardCreationSessionTable;
  /** Launch the player's private thread under the command's channel → threadId. */
  readonly createThread: (channelId: string, name: string) => Promise<string>;
  /** Map the invoking player to the actor id this card will bind to. */
  readonly resolveActor: (invokerId: string) => ActorId;
  /** Resolve the campaign the command targets (channel → campaign). */
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  /** The campaign's rule system — whose builder makes the card (#132). */
  readonly systemFor: (event: CommandEvent) => DiceSystem;
  /**
   * Start the open-card assistant for the thread, returning its streaming
   * `deliver`. The campaign rides along so the assistant's prompt carries the
   * table's non-secret framing (#46 live fix). Live impl spins up a `query()`;
   * tests return a recording stub.
   */
  readonly startAssistant: StartCardAssistant;
  /** Post the onboarding message into the new thread. */
  readonly postOnboarding: (threadId: string, text: string) => Promise<void>;
  /** Answer the player who asked (a system that can't make cards yet). */
  readonly reply: (text: string) => Promise<void>;
  /** The builder's dice (default `Math.random`). */
  readonly rng?: () => number;
}

export function createCreateCharacterCardHandler(deps: CreateCharacterCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const system = deps.systemFor(event);
    const rules = ruleSystem(system);
    const chargen = rules.chargen?.create(deps.rng ?? Math.random, "player");
    if (!rules.chargen || !chargen) {
      await deps.reply(noChargenMessage(rules.shortLabel));
      return;
    }
    const actor = deps.resolveActor(event.invokerId);
    const campaign = deps.resolveCampaign(event);

    const threadName = `开卡-${event.invokerId}`;
    const threadId = await deps.createThread(event.channelId, threadName);

    const deliver = deps.startAssistant(threadId, { system, chargen, campaign });
    const session = new CardCreationSession({
      threadId,
      actorId: actor,
      campaignId: campaign,
      system,
      deliver,
      chargen,
    });
    deps.sessionTable.bind(session);
    // Publish the empty card so the panel shows the dice from the start.
    session.changed();

    await deps.postOnboarding(threadId, rules.chargen.onboarding.campaign);
  };
}
