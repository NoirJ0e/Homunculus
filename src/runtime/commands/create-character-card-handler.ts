import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import type { Coc7Chargen } from "../coc7-chargen.js";
import {
  CardCreationSession,
  type CardCreationSessionTable,
} from "../../runtime/card-creation-session.js";

/**
 * create-character-card-handler.ts — the `/create-character-card` handler
 * (ADR-0012 Phase 5, #34), wired into #31's router as the player-scoped
 * `create-character-card` registration. The router already gates it to roster
 * members; this handler runs only the per-player open-card launch:
 *
 *   1. launch the player's PRIVATE thread (admin port `createThread` — the live
 *      thread create is HITL glue, injected here as a seam);
 *   2. start the open-card assistant for that thread, getting its streaming
 *      `deliver` (the live `query()` is HITL glue, also injected);
 *   3. BIND `threadId → session` in the table so the dispatcher routes the
 *      thread's free text to this session (not topic routing);
 *   4. post the onboarding message ("chat here, then /verify-card").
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
  /**
   * Start the open-card assistant for the thread, returning its streaming
   * `deliver`. The campaign rides along so the assistant's prompt carries the
   * table's non-secret framing (#46 live fix). Live impl spins up a `query()`;
   * tests return a recording stub.
   */
  readonly startAssistant: (threadId: string, campaign?: CampaignId) => (text: string) => void;
  /** Post the onboarding message into the new thread. */
  readonly postOnboarding: (threadId: string, text: string) => Promise<void>;
  /** The staged builder for this campaign's card (#84: CoC7), or undefined
   *  when the assistant holds whole drafts (D&D5e). */
  readonly chargenFor?: (event: CommandEvent) => Coc7Chargen | undefined;
}

/** The onboarding message every open-card thread opens with (ADR-0012). */
export const ONBOARDING_MESSAGE =
  "在这聊你的角色——把概念、性格、背景说清楚，开卡向导会帮你落成一张卡。写好了点「提交审卡」。";

/** The CoC7 room's onboarding (#84): the dice are the player's own button. */
export const STAGED_ONBOARDING_MESSAGE =
  "在这和开卡向导聊你的调查员。属性可以自己点上面的「掷属性」（最多 3 次，选一版），也可以让向导帮你手动分配；人设和技能和向导商量着定。人设、属性、技能都齐了就点「提交审卡」。";

export function createCreateCharacterCardHandler(deps: CreateCharacterCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const actor = deps.resolveActor(event.invokerId);
    const campaign = deps.resolveCampaign(event);

    const threadName = `开卡-${event.invokerId}`;
    const threadId = await deps.createThread(event.channelId, threadName);

    const deliver = deps.startAssistant(threadId, campaign);
    const chargen = deps.chargenFor?.(event);
    const session = new CardCreationSession({
      threadId,
      actorId: actor,
      campaignId: campaign,
      deliver,
      ...(chargen && { chargen }),
    });
    deps.sessionTable.bind(session);
    // Publish the empty card so the panel shows the dice from the start.
    if (chargen) session.changed();

    await deps.postOnboarding(threadId, chargen ? STAGED_ONBOARDING_MESSAGE : ONBOARDING_MESSAGE);
  };
}
