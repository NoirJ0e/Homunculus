import { query } from "@anthropic-ai/claude-agent-sdk";
import {
  sceneId as brandScene,
  campaignId,
  type ActorId,
  type CampaignId,
  type SceneId,
} from "../domain/ids.js";
import type { Speaker } from "../domain/post.js";
import type { CheckCall } from "../domain/agent.js";
import type { SubstratePort } from "../ports/substrate.js";
import type { TimeoutRetryOptions } from "../adapters/agent-sdk/timeout-npc.js";
import type { Referee } from "../engine/referee.js";
import { ISOLATED, dmQueryStream } from "../adapters/agent-sdk/sdk-runner.js";
import { createScenarioMcpServer, scenarioBeat } from "../adapters/agent-sdk/scenario-mcp.js";
import type { CampaignScenarioStore } from "../ports/scenario-store.js";
import { buildConciergePrompt } from "../adapters/agent-sdk/concierge-prompt.js";
import { createCardMcpServer, type CardDraftTarget } from "../adapters/agent-sdk/card-mcp.js";
import {
  buildCardAssistantPrompt,
  buildPlayerChargenPrompt,
} from "../adapters/agent-sdk/card-assistant-prompt.js";
import {
  createPlayerChargenMcpServer,
  PLAYER_CHARGEN_TOOLS,
} from "../adapters/agent-sdk/player-chargen-mcp.js";
import type { CampaignBible } from "../domain/campaign.js";
import { assembleTable } from "./table-assembly.js";
import {
  createGenesisMcpServer,
  type genesisTools,
  type LibraryListing,
} from "../adapters/agent-sdk/genesis-mcp.js";
import type { CampaignStore } from "../ports/campaign-store.js";
import type { CardStore } from "../ports/card-store.js";
import type { SoulStore } from "../ports/soul-store.js";
import type { RosterStore } from "../ports/roster-store.js";
import { runDmDriver } from "./dm-driver.js";
import { StreamInputChannel } from "./stream-input.js";
import { CARD_ASSISTANT_PERSONA } from "./card-creation.js";
import { CheckSessionTable } from "./check-session.js";
import type { QueryHandle, QueryRunner, QueryRunnerContext, RoomMessage } from "./dispatcher.js";
import type { DicePort } from "../ports/dice.js";
import type { SkillResolverPort } from "../ports/skill-resolver.js";
import type { TraceSink } from "../ports/trace-sink.js";

/**
 * runners.ts — the three per-role QueryRunners the dispatcher spins up (ADR-0011
 * Phase 5). FACTORY: `makeRunners(deps)` closes over the substrate seams and the
 * stores, and returns the runners + `deleteSession`.
 *
 * This is GLUE — type-checked, NOT unit-tested (the irreducible HITL boundary,
 * exactly like `sdk-runner.ts` / `create-gateway-source.ts`): it makes the real
 * `query()` / `dmQueryStream()` calls. The genuinely-testable cores it composes
 * (PushInbox, StreamInputChannel, the dm-driver loop, the prompts) ARE unit-
 * tested. The live acceptance is the user's HITL run (issue #28).
 */

/** The concierge's only tool: register the chatted-out campaign (ADR-0014). */
const CONCIERGE_TOOLS = ["mcp__genesis__genesis_campaign", "mcp__genesis__list_scenarios"] as const;

const CONCIERGE: Speaker = { actorId: "concierge" as ActorId, name: "门房", kind: "system" };
export const CARD_ASSISTANT: Speaker = {
  actorId: "card-assistant" as ActorId,
  name: CARD_ASSISTANT_PERSONA,
  kind: "system",
};

// buildCampaignBrief moved to domain/campaign.ts (arch-C1: the table-assembly
// module needs it and importing runners from there would be circular).
export { buildCampaignBrief } from "../domain/campaign.js";

/** Post one line into a room as a speaker (the substrate's out-of-engine voice). */
export type Say = (room: string, speaker: Speaker, text: string) => void;

export interface RunnerDeps {
  /** Conversational agents (concierge, card assistant) reply through this. */
  readonly say: Say;
  /** A table's substrate for its campaign, given who can speak (ADR-0014). */
  readonly makeSubstrate: (campaign: CampaignId, speakers: readonly Speaker[]) => SubstratePort;
  /** The table's "waiting on X / no longer" signal, per room, with X's pending check. */
  readonly onAwaiting?: (room: string, actor: ActorId | undefined, check?: CheckCall) => void;
  /** The local human's seat (single-user v1): id + display name. */
  readonly humanSeat?: { readonly id?: ActorId; readonly username?: string };
  /**
   * Persistent campaign registry (#32, ADR-0012): the concierge's genesis_campaign
   * tool writes the CampaignBible here keyed by campaign id, and the AIDM runner
   * reads it back to build its brief. File-backed in production, so campaign
   * context survives a restart (the in-memory Map of ADR-0011 forgot on restart).
   */
  readonly campaignStore: CampaignStore;
  /** The concierge just registered a campaign (owner/title + navigate the page). */
  readonly onCampaignCreated?: Parameters<typeof genesisTools>[1];
  /** Each campaign's prepared scenario + ledger (ADR-0017 #94). */
  readonly scenarios?: CampaignScenarioStore;
  /** The 母本 library, as the concierge may list it (ADR-0017). */
  readonly listLibrary?: () => readonly LibraryListing[];
  /** A campaign's table came up — its referee (scene membership for the page). */
  readonly onTable?: (campaign: CampaignId, referee: Referee) => void;
  /**
   * Persisted souls (#30, ADR-0004). The AIDM runner reads its VERIFIED, BOUND AI
   * teammates back from here — replacing ADR-0011's inlined `genesisFullAuto`
   * bypass (which dodged 审卡). Souls are saved here at bind time (`addAiSeat`).
   */
  readonly soulStoreFor: (campaign: CampaignId) => SoulStore;
  /**
   * The explicit party list (#30, ADR-0012). The AIDM runner reads it to find
   * which seats are approved AI teammates whose souls to load into the cast.
   */
  readonly rosterStore: RosterStore;
  /** Default archetype for v1 one-click teammate genesis. */
  readonly defaultArchetype?: string;
  /** Whether the AIDM session is still live (drives the dm-driver restart net). */
  readonly isSessionActive: () => boolean;
  /**
   * Whether a channel's session has been `/pause`d (#55). The AIDM driver's
   * restart gate consults this per channel: held → the self-driving loop stops
   * re-launching. Optional + additive (absent → never paused).
   */
  readonly isPaused?: (room: string) => boolean;
  /** Sink for runner-level errors (logging in production). */
  readonly onError?: (where: string, error: unknown) => void;
  /**
   * The campaign's mechanical-judge (#44, ADR-0013): BCDice reading the campaign's
   * read-only CardStore in production. When present, the AIDM Referee gets a
   * DicePort so `/check` resolves real rolls; when undefined the check stays a pass
   * (no dice authority). Per-campaign so sheets are scoped to the right campaign.
   */
  readonly makeDice?: (campaign: CampaignId) => DicePort | undefined;
  /**
   * The campaign's READ-ONLY card store for the DM's `read_card` tool
   * (ADR-0001/0002). Wired alongside `makeDice` (same backing sheets); absent →
   * the tool reports no card (the pre-arch-C1 production behavior).
   */
  readonly makeCards?: (campaign: CampaignId) => CardStore | undefined;
  /**
   * The room → live-AIDM-session registry the `/check` handler reaches
   * through (#44). The AIDM runner binds a handle on spin-up; the handler injects
   * the roll turn into that session's inbox. Optional + additive.
   */
  readonly checkSessions?: CheckSessionTable;
  /**
   * #81 — maps a GM's check name to a standard entry of the campaign's system
   * (exact, then the Jev judge), refusing what it can't place. Absent → the
   * legacy free-string `call_check`.
   */
  readonly skillResolver?: SkillResolverPort;
  /**
   * Observability (v2 调优基建): builds a {@link TraceSink} for one AIDM session
   * so every agent's stream (AIDM + its NPCs) is recorded — context received,
   * thinking, prose, tool calls + results. File-backed in production
   * (`data/traces/`). Optional: undefined → no trace.
   */
  readonly makeTraceSink?: (campaign: CampaignId, runId: string) => TraceSink;
  /**
   * Agent-slot timeout/retry knobs (#53, ADR-0003 — adapter layer, not the engine).
   * When present, each teammate's `generate` is wrapped so a stuck agent is
   * abandoned + retried, then passes — one slow agent never freezes the table.
   * Wired from RuntimeConfig (`npcGen*`) in the composition root; absent → raw.
   */
  readonly npcTimeout?: TimeoutRetryOptions;
}

export interface Runners {
  readonly runConciergeQuery: QueryRunner;
  readonly runAidmQuery: QueryRunner;
  readonly runCardCreationQuery: QueryRunner;
  readonly deleteSession: (room: string) => void;
}

/**
 * Drain a streaming conversational query, handing each assistant TEXT block to
 * `post`. Without this the concierge / card-creation agents run INVISIBLY — they
 * drive their tools fine, but the human sees no reply (the "[ready] 但完全没反应"
 * bug). Tool-use blocks execute silently; only text is posted.
 */
export async function postAssistantText(
  stream: AsyncIterable<unknown>,
  post: (text: string) => void | Promise<void>,
): Promise<void> {
  for await (const msg of stream as AsyncIterable<{
    type: string;
    message?: { content?: Array<{ type: string; text?: string }> };
  }>) {
    if (msg.type !== "assistant") continue;
    for (const block of msg.message?.content ?? []) {
      if (block.type === "text" && block.text && block.text.trim().length > 0) {
        await post(block.text);
      }
    }
  }
}

/** Text of a human turn for a conversational agent (passes say nothing). */
const textOf = (m: RoomMessage | undefined): string | undefined =>
  m?.turn.kind === "prose" ? m.turn.prose : undefined;

export function makeRunners(deps: RunnerDeps): Runners {
  const onError = deps.onError ?? (() => {});
  const campaignStore = deps.campaignStore;

  // Per-room teardown hooks the dispatcher's close invokes.
  const teardowns = new Map<string, () => void>();

  /**
   * AIDM runner. Assembles the room's table (the campaign's VERIFIED, BOUND AI
   * teammates + the human seat + dice/cards/spine; see `assembleTable`), binds
   * the room for the check handler, then drives a long-lived dm-driver. If no
   * bound teammate exists the cast DEGRADES (flagged): the AIDM opens solo.
   */
  const runAidmQuery = (ctx: QueryRunnerContext): QueryHandle => {
    const scene = brandScene(ctx.routing.scene ?? ctx.routing.campaign);
    const campaign = campaignId(ctx.routing.campaign);

    // Observability: one trace per session, recording every agent's stream.
    const runId = `${ctx.routing.campaign}-${Date.now()}`;
    const sink = deps.makeTraceSink?.(campaign, runId);

    const dice = deps.makeDice?.(campaign);
    const cards = deps.makeCards?.(campaign);
    const bible = campaignStore.get(campaign);
    // ADR-0017 #94 — a prepared scenario: the DM reads it through its tools.
    const scenario = deps.scenarios?.scenario(campaign);

    const table = assembleTable({
      scene,
      campaign,
      rosterStore: deps.rosterStore,
      soulStore: deps.soulStoreFor(campaign),
      makeSubstrate: (speakers) => deps.makeSubstrate(campaign, speakers),
      ...(deps.onAwaiting && {
        // The signal lands in the scene the engine is waiting in (#68).
        onAwaiting: (a: ActorId | undefined, scene: SceneId, check?: CheckCall) =>
          deps.onAwaiting?.(`${campaign}/${scene}`, a, check),
      }),
      ...(deps.humanSeat !== undefined && { humanSeat: deps.humanSeat }),
      ...(dice !== undefined && { dice }),
      ...(cards !== undefined && { cards }),
      ...(bible !== undefined && { bible }),
      ...(scenario !== undefined && { scenario }),
      ...(deps.npcTimeout !== undefined && { npcTimeout: deps.npcTimeout }),
      ...(sink !== undefined && { traceSink: sink, runId }),
      onError,
    });
    const { referee, inbox, systemPrompt, observe } = table;
    deps.onTable?.(campaign, referee);

    // #44 — register this room's live AIDM session so the check handler can
    // resolve the invoker's pending check by injecting a roll turn into the inbox.
    deps.checkSessions?.bind(ctx.room, {
      hasPending: (actor) => referee.pendingCheckFor(actor) !== undefined,
      deliverTurn: (turn) => inbox.deliverTurn(turn),
      // #54 — a player's hard check request → engine intent, forced to the DM.
      requestCheck: (actor, skill) => referee.requestCheck(actor, skill),
    });
    teardowns.set(ctx.room, () => deps.checkSessions?.delete(ctx.room));

    if (ctx.firstMessage) inbox.deliverTurn(ctx.firstMessage.turn);

    void runDmDriver({
      runQuery: (resume) =>
        dmQueryStream(
          referee,
          systemPrompt,
          deps.skillResolver && {
            system: bible?.system ?? "coc7",
            resolver: deps.skillResolver,
          },
          scenario && deps.scenarios
            ? {
                server: createScenarioMcpServer(deps.scenarios, campaign),
                onNarrate: scenarioBeat(deps.scenarios, campaign),
              }
            : undefined,
          resume,
        ),
      // #55 — the session stops when globally inactive OR this room is paused.
      isSessionActive: () => deps.isSessionActive() && !(deps.isPaused?.(ctx.room) ?? false),
      onError: (e) => onError(`aidm:${ctx.room}`, e),
      ...(observe && { onMessage: observe("aidm") }),
    }).catch((e) => onError(`aidm-driver:${ctx.room}`, e));

    return { deliver: (m) => inbox.deliverTurn(m.turn) };
  };

  /** A streaming conversational agent bound to one room. */
  const runConversation = (
    ctx: QueryRunnerContext,
    speaker: Speaker,
    options: Parameters<typeof query>[0]["options"],
  ): QueryHandle => {
    const channel = new StreamInputChannel();
    const stream = query({ prompt: channel.iterable, options: { ...ISOLATED, ...options } });
    void postAssistantText(stream, (text) => deps.say(ctx.room, speaker, text)).catch((e) =>
      onError(`${speaker.name}:${ctx.room}`, e),
    );
    teardowns.set(ctx.room, () => channel.close());
    const first = textOf(ctx.firstMessage);
    if (first !== undefined) channel.push(first);
    return {
      deliver: (m) => {
        const text = textOf(m);
        if (text !== undefined) channel.push(text);
      },
    };
  };

  /**
   * Concierge runner (ADR-0011, re-cut by ADR-0014): chat out a CampaignSeed and
   * register it through genesis. No provisioning — the page navigates.
   */
  const runConciergeQuery = (ctx: QueryRunnerContext): QueryHandle =>
    runConversation(ctx, CONCIERGE, {
      systemPrompt: buildConciergePrompt(),
      mcpServers: {
        genesis: createGenesisMcpServer(campaignStore, deps.onCampaignCreated, deps.listLibrary),
      },
      allowedTools: [...CONCIERGE_TOOLS],
      permissionMode: "bypassPermissions",
    });

  /**
   * Card-creation runner: a thin conversational query (v1 SHORTCUT, flagged —
   * no tools; the command-bound assistant below is the real open-card path).
   */
  const runCardCreationQuery = (ctx: QueryRunnerContext): QueryHandle =>
    runConversation(ctx, CARD_ASSISTANT, {
      systemPrompt:
        "你是开卡向导：用轻松对话帮玩家把一个角色的概念落成一句话设定（名字、性格、目标）。" +
        "不要主持游戏、不要叙事。聊清楚后复述确认即可。",
      permissionMode: "bypassPermissions",
    });

  const deleteSession = (room: string): void => {
    const teardown = teardowns.get(room);
    if (teardown) {
      teardowns.delete(room);
      teardown();
    }
  };

  return { runConciergeQuery, runAidmQuery, runCardCreationQuery, deleteSession };
}

/**
 * Build the `startAssistant` seam the create-character-card handler injects
 * (#34). Each call spins up a streaming-input `query()` bound to ONE card room,
 * posts the assistant's replies back as 开卡向导, and returns the room's push
 * input. The assistant carries the `hold_card` MCP tool (arch-C2): what the
 * player settles on lands as PENDING drafts on the room's session — resolved
 * lazily via `resolveDraftTarget`, because the session is bound AFTER this
 * factory runs. HITL GLUE — type-checked, not unit-tested.
 */
export function makeCardCreationAssistant(deps: {
  readonly say: Say;
  /** The room's draft landing target (session + campaign rule system). */
  readonly resolveDraftTarget: (room: string) => CardDraftTarget | undefined;
  /** The campaign's bible — its NON-SECRET framing feeds the assistant's prompt
   *  (#46 live fix). Undefined → generic prompt. */
  readonly bibleFor?: (campaign: CampaignId) => CampaignBible | undefined;
  readonly onError?: (where: string, error: unknown) => void;
}): {
  start: (room: string, campaign?: CampaignId) => (text: string) => void;
  /** Stop a room's assistant (the card panel closed). No-op when none. */
  close: (room: string) => void;
} {
  const onError = deps.onError ?? (() => {});
  const channels = new Map<string, StreamInputChannel>();
  const close = (room: string) => {
    channels.get(room)?.close();
    channels.delete(room);
  };
  const start = (room: string, campaign?: CampaignId) => {
    close(room); // re-opening a card room replaces its assistant
    const channel = new StreamInputChannel();
    channels.set(room, channel);
    const bible = campaign !== undefined ? deps.bibleFor?.(campaign) : undefined;
    // #84 — a CoC7 card is built in stages (the player's dice buttons + these
    // tools on the session's builder); D&D5e still holds whole drafts.
    const staged = (bible?.system ?? "coc7") === "coc7";
    const stream = query({
      prompt: channel.iterable,
      options: {
        ...ISOLATED,
        ...(staged
          ? {
              systemPrompt: buildPlayerChargenPrompt(bible),
              mcpServers: {
                chargen: createPlayerChargenMcpServer(() => deps.resolveDraftTarget(room)?.session),
              },
              allowedTools: PLAYER_CHARGEN_TOOLS,
            }
          : {
              systemPrompt: buildCardAssistantPrompt(bible),
              mcpServers: { card: createCardMcpServer(() => deps.resolveDraftTarget(room)) },
              allowedTools: ["mcp__card__hold_card"],
            }),
        permissionMode: "bypassPermissions",
      },
    });
    void postAssistantText(stream, (text) => deps.say(room, CARD_ASSISTANT, text)).catch((e) =>
      onError(`cardcreation-assistant:${room}`, e),
    );
    return (text: string) => channel.push(text);
  };
  return { start, close };
}
