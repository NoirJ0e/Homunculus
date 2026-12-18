import {
  sceneId as brandScene,
  campaignId,
  actorId,
  type ActorId,
  type CampaignId,
  type SceneId,
} from "../domain/ids.js";
import type { Speaker } from "../domain/post.js";
import type { CheckCall } from "../domain/agent.js";
import type { SubstratePort } from "../ports/substrate.js";
import type { TimeoutRetryOptions } from "../adapters/agent-sdk/timeout-npc.js";
import type { Dreamer, RecollectionStore } from "../ports/dreamer.js";
import type { DreamOutcome, Dreams } from "../runtime/dreaming.js";
import type { Referee } from "../engine/referee.js";
import { dmQueryStream } from "../adapters/agent-sdk/sdk-runner.js";
import type { CampaignScenarioStore } from "../ports/scenario-store.js";
import { buildWriterPrompt } from "../adapters/agent-sdk/writer-prompt.js";
import { createWriterMcpServer, WRITER_TOOLS } from "../adapters/agent-sdk/writer-mcp.js";
import type { BookSeed } from "../ports/writing-job-store.js";
import type { HouseRules } from "../runtime/house-rules.js";
import {
  chargenToolNames,
  chargenTools,
  createChargenMcpServer,
} from "../adapters/agent-sdk/chargen-mcp.js";
import type { CampaignSetup, RuleSystem } from "../domain/campaign.js";
import { assembleTable, type PendingChoice } from "./table-assembly.js";
import type { ResourceStore } from "../ports/resource-store.js";
import { withHouseRules } from "../adapters/agent-sdk/house-rule-prompt.js";
import type { CampaignStore } from "../ports/campaign-store.js";
import type { CardStore } from "../ports/card-store.js";
import type { SoulStore } from "../ports/soul-store.js";
import type { RosterStore } from "../ports/roster-store.js";
import { runDmDriver } from "../runtime/dm-driver.js";
import { openConversation, type ConversationOptions } from "../adapters/agent-sdk/stream-input.js";
import {
  CARD_ASSISTANT_PERSONA,
  type CardCreationSession,
  type StartCardAssistant,
} from "../runtime/card-creation-session.js";
import { CheckSessionTable } from "../runtime/check-session.js";
import type {
  QueryHandle,
  QueryRunner,
  QueryRunnerContext,
  RoomMessage,
} from "../runtime/dispatcher.js";
import type { DicePort } from "../ports/dice.js";
import type { SkillResolverPort } from "../ports/skill-resolver.js";
import type { TraceSink } from "../ports/trace-sink.js";
import { DEFAULT_SYSTEM, ruleSystem } from "../rules/index.js";

/**
 * runners.ts — the per-role QueryRunners the dispatcher spins up (ADR-0011
 * Phase 5). FACTORY: `makeRunners(deps)` closes over the substrate seams and the
 * stores, and returns the runners + `deleteSession`.
 *
 * This is GLUE — type-checked, NOT unit-tested (the irreducible HITL boundary,
 * exactly like `sdk-runner.ts` / `create-gateway-source.ts`): it makes the real
 * `query()` / `dmQueryStream()` calls. The genuinely-testable cores it composes
 * (PushInbox, StreamInputChannel, the dm-driver loop, the prompts) ARE unit-
 * tested. The live acceptance is the user's HITL run (issue #28).
 */

/** ADR-0020 #137 — the lobby's agent: chats out a book for the player's shelf. */
export const WRITER: Speaker = { actorId: "writer" as ActorId, name: "写本助手", kind: "system" };
export const CARD_ASSISTANT: Speaker = {
  actorId: "card-assistant" as ActorId,
  name: CARD_ASSISTANT_PERSONA,
  kind: "system",
};

/** Post one line into a room as a speaker (the substrate's out-of-engine voice). */
export type Say = (room: string, speaker: Speaker, text: string) => void;

export interface RunnerDeps {
  /** Conversational agents (writing assistant, card assistant) reply through this. */
  readonly say: Say;
  /** A table's substrate for its campaign, given who can speak (ADR-0014). */
  readonly makeSubstrate: (campaign: CampaignId, speakers: readonly Speaker[]) => SubstratePort;
  /** The table's "waiting on X / no longer" signal, per room, with X's pending
   *  check and the campaign's rule system (whose words the check card uses, #133). */
  readonly onAwaiting?: (
    room: string,
    actor: ActorId | undefined,
    check?: CheckCall,
    system?: RuleSystem,
    /** ADR-0022 #140 — the choice X's roll waits on (「用掉它」 / 「不用」). */
    choice?: PendingChoice,
  ) => void;
  /** #149 — whether a player rolls their checks automatically. */
  readonly autoRoll?: (actor: ActorId) => boolean;
  /** ADR-0022 #140 — what each character holds under a campaign's 机制村规
   *  (absent: the 机制村规 do nothing beyond their text). */
  readonly resources?: ResourceStore;
  /** The local human's seat (single-user v1): id + display name. */
  readonly humanSeat?: { readonly id?: ActorId; readonly username?: string };
  /**
   * Persistent campaign registry (#32, ADR-0012): each campaign's setup (its
   * book's rule system and setting, ADR-0020), keyed by campaign id. The AIDM
   * runner reads the rule system from it.
   */
  readonly campaignStore: CampaignStore;
  /** Each campaign's scenario + ledger (ADR-0017 #94): the DM runs it. */
  readonly scenarios: CampaignScenarioStore;
  /** ADR-0020 #137 — start writing a book for `owner`'s shelf; returns what
   *  to tell the writing assistant. */
  readonly writeBook?: (owner: string, seed: BookSeed, mode: "quick" | "full") => string;
  /** ADR-0022 #148 — the 村规, for the books the writing assistant recommends them in. */
  readonly houseRules?: Pick<HouseRules, "list" | "enable">;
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
  /** ADR-0023 #152 — where each character's recollection is kept, and who
   *  dreams them. Both present → every table's characters remember. */
  readonly recollections?: RecollectionStore;
  readonly dreamer?: Dreamer;
  /** #159 — a campaign reached its ending and its characters dreamt it over. */
  readonly afterEnding?: (campaign: CampaignId) => void;
  /** #157/#159 — someone at a campaign's table died (the engine's call). */
  readonly onDeath?: (campaign: CampaignId, actor: ActorId) => void;
  /** #153 — too little new → no dream; quiet this long → dream; this many
   *  undreamt posts → dream at once. */
  readonly dreaming?: {
    readonly minNew: number;
    readonly idleMs: number;
    readonly hardCap: number;
  };
}

export interface Runners {
  readonly runWriterQuery: QueryRunner;
  readonly runAidmQuery: QueryRunner;
  readonly deleteSession: (room: string) => void;
  /** ADR-0023 #152 — the room's characters dream, in the background (no
   *  table up, or no dreamer: nothing happens). */
  readonly dream: (room: string) => void;
}

/**
 * Drain a streaming conversational query, handing each assistant TEXT block to
 * `post`. Without this the writing / card-creation assistants run INVISIBLY — they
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
  // ADR-0023 #152 — each live table's dreams, by room.
  const dreamsByRoom = new Map<string, Dreams>();
  const logDreams = (room: string, outcomes: readonly DreamOutcome[]): void => {
    for (const o of outcomes)
      if (o.kind === "failed") onError(`dream:${room}:${o.actor}`, new Error(o.why));
      else if (o.kind === "dreamt")
        console.log(`[dream] ${room} ${o.actor} 留 ${o.kept} 条，拒 ${o.rejected} 条`);
  };

  /**
   * AIDM runner. Assembles the room's table (the campaign's VERIFIED, BOUND AI
   * teammates + the human seat + dice/cards + the scenario; see
   * `assembleTable`), binds the room for the check handler, then drives a
   * long-lived dm-driver. If no bound teammate exists the cast DEGRADES
   * (flagged): the AIDM opens solo. Without a scenario there is nothing to run
   * (ADR-0020) — the start gate keeps such a table shut, so this only reports.
   */
  const runAidmQuery = (ctx: QueryRunnerContext): QueryHandle => {
    const scene = brandScene(ctx.routing.scene ?? ctx.routing.campaign);
    const campaign = campaignId(ctx.routing.campaign);

    // Observability: one trace per session, recording every agent's stream.
    const runId = `${ctx.routing.campaign}-${Date.now()}`;
    const sink = deps.makeTraceSink?.(campaign, runId);

    const dice = deps.makeDice?.(campaign);
    const cards = deps.makeCards?.(campaign);
    const setup = campaignStore.get(campaign);
    const system = setup?.system ?? DEFAULT_SYSTEM;
    // ADR-0017 #94 — the campaign's scenario: the DM reads it through its tools.
    const scenario = deps.scenarios.scenario(campaign);
    if (scenario === undefined) {
      onError(`aidm:${ctx.room}`, new Error("这一团没有团本，DM 没有可主持的局面。"));
      return { deliver: () => {} };
    }

    const table = assembleTable({
      scene,
      campaign,
      rosterStore: deps.rosterStore,
      soulStore: deps.soulStoreFor(campaign),
      makeSubstrate: (speakers) => deps.makeSubstrate(campaign, speakers),
      ...(deps.onAwaiting && {
        // The signal lands in the scene the engine is waiting in (#68).
        onAwaiting: (
          a: ActorId | undefined,
          scene: SceneId,
          check?: CheckCall,
          choice?: PendingChoice,
        ) => deps.onAwaiting?.(`${campaign}/${scene}`, a, check, system, choice),
      }),
      ...(deps.resources && { resources: deps.resources }),
      ...(deps.autoRoll && { autoRoll: deps.autoRoll }),
      ...(deps.humanSeat !== undefined && { humanSeat: deps.humanSeat }),
      ...(dice !== undefined && { dice }),
      ...(cards !== undefined && { cards }),
      system,
      // ADR-0022 #147 — the table's 村规, as enabled.
      ...(setup?.houseRules && { houseRules: setup.houseRules }),
      scenario,
      scenarioStore: deps.scenarios,
      ...(deps.npcTimeout !== undefined && { npcTimeout: deps.npcTimeout }),
      ...(deps.recollections && { recollections: deps.recollections }),
      ...(deps.dreamer && { dreamer: deps.dreamer }),
      ...(deps.dreaming && {
        dreamMinNew: deps.dreaming.minNew,
        autoDream: { idleMs: deps.dreaming.idleMs, hardCap: deps.dreaming.hardCap },
        onDreams: (outcomes: readonly DreamOutcome[]) => logDreams(ctx.room, outcomes),
      }),
      ...(deps.afterEnding && { afterEnding: () => deps.afterEnding!(campaign) }),
      ...(deps.onDeath && { onDeath: (a: ActorId) => deps.onDeath!(campaign, a) }),
      ...(sink !== undefined && { traceSink: sink, runId }),
      onError,
    });
    const { referee, inbox, systemPrompt, observe } = table;
    // With a scenario and its store, the table always builds the scenario tools.
    const tools = table.scenario!;
    deps.onTable?.(campaign, referee);

    // #44 — register this room's live AIDM session so the check handler can
    // resolve the invoker's pending check by injecting a roll turn into the inbox.
    deps.checkSessions?.bind(ctx.room, {
      hasPending: (actor) => referee.pendingCheckFor(actor) !== undefined,
      // #140 — their roll waits on their choice (a 机制村规's).
      hasChoice: (actor) => referee.pendingChoiceFor(actor) !== undefined,
      deliverTurn: (turn, actor) => inbox.deliverTurn(turn, actor),
      // #54 — a player's hard check request → engine intent, forced to the DM.
      requestCheck: (actor, skill) => referee.requestCheck(actor, skill),
    });
    if (table.dreams) dreamsByRoom.set(ctx.room, table.dreams);
    teardowns.set(ctx.room, () => {
      deps.checkSessions?.delete(ctx.room);
      dreamsByRoom.delete(ctx.room);
      table.stopDreaming();
    });

    if (ctx.firstMessage)
      inbox.deliverTurn(ctx.firstMessage.turn, actorId(ctx.firstMessage.userId));

    void runDmDriver({
      runQuery: (resume) =>
        dmQueryStream({
          referee,
          systemPrompt,
          system,
          ...(deps.skillResolver && { skills: { system, resolver: deps.skillResolver } }),
          scenario: tools,
          houseTools: table.houseTools,
          ...(resume !== undefined && { resume }),
        }),
      // #55 — the session stops when globally inactive OR this room is paused.
      isSessionActive: () => deps.isSessionActive() && !(deps.isPaused?.(ctx.room) ?? false),
      onError: (e) => onError(`aidm:${ctx.room}`, e),
      ...(observe && { onMessage: observe("aidm") }),
    }).catch((e) => onError(`aidm-driver:${ctx.room}`, e));

    // #115 — a turn answers only its sender's wait.
    return { deliver: (m) => inbox.deliverTurn(m.turn, actorId(m.userId)) };
  };

  /** A streaming conversational agent bound to one room. */
  const runConversation = (
    ctx: QueryRunnerContext,
    speaker: Speaker,
    options: ConversationOptions,
  ): QueryHandle => {
    const channel = openConversation(options);
    void postAssistantText(channel.messages, (text) => deps.say(ctx.room, speaker, text)).catch(
      (e) => onError(`${speaker.name}:${ctx.room}`, e),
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
   * Writing-assistant runner (ADR-0020 #137): chat out a book with the player.
   * The lobby room is the player's own (its scene is their id): what it
   * writes goes on their shelf.
   */
  const runWriterQuery = (ctx: QueryRunnerContext): QueryHandle => {
    const owner = ctx.room.slice(ctx.room.indexOf("/") + 1);
    const rules = deps.houseRules;
    return runConversation(ctx, WRITER, {
      systemPrompt: buildWriterPrompt(),
      mcpServers: {
        writer: createWriterMcpServer(
          (seed, mode) => (deps.writeBook ? deps.writeBook(owner, seed, mode) : "现在写不了本。"),
          rules && {
            list: () => rules.list(owner),
            check: (system, ids) => rules.enable(owner, system, ids),
          },
        ),
      },
      allowedTools: [...WRITER_TOOLS],
      permissionMode: "bypassPermissions",
    });
  };

  const deleteSession = (room: string): void => {
    const teardown = teardowns.get(room);
    if (teardown) {
      teardowns.delete(room);
      teardown();
    }
  };

  const dream = (room: string): void => {
    const dreams = dreamsByRoom.get(room);
    if (!dreams) return;
    void dreams
      .dreamAll()
      .then((outcomes) => logDreams(room, outcomes))
      .catch((e) => onError(`dream:${room}`, e));
  };

  return { runWriterQuery, runAidmQuery, deleteSession, dream };
}

/**
 * Build the `startAssistant` seam the card-room handlers inject (#34). Each
 * call spins up a streaming-input `query()` bound to ONE card room, posts the
 * assistant's replies back as 开卡向导, and returns the room's push input. The
 * assistant works from its system's card prompt and carries the builder's own
 * tools (#132: the rule system declares them; the agentOnly dice are the
 * player's buttons, not the assistant's). Each step re-publishes the room's
 * draft — the session is looked up lazily, because it is bound AFTER this
 * factory runs. HITL GLUE — type-checked, not unit-tested.
 */
export function makeCardCreationAssistant(deps: {
  readonly say: Say;
  /** The card room's session (bound after the assistant starts). */
  readonly sessionFor: (room: string) => CardCreationSession | undefined;
  /** The campaign's setup — its framing feeds the assistant's prompt (#46
   *  live fix). Undefined → no campaign framing. */
  readonly setupFor?: (campaign: CampaignId) => CampaignSetup | undefined;
  readonly onError?: (where: string, error: unknown) => void;
}): {
  start: StartCardAssistant;
  /** Stop a room's assistant (the card panel closed). No-op when none. */
  close: (room: string) => void;
} {
  const onError = deps.onError ?? (() => {});
  const channels = new Map<string, ReturnType<typeof openConversation>>();
  const close = (room: string) => {
    channels.get(room)?.close();
    channels.delete(room);
  };
  const start: StartCardAssistant = (room, { system, chargen, campaign }) => {
    close(room); // re-opening a card room replaces its assistant
    const setup = campaign !== undefined ? deps.setupFor?.(campaign) : undefined;
    const module = ruleSystem(system).chargen;
    if (!module) throw new Error(`${system} has no card creation`);
    const tools = chargenTools(chargen, {
      mode: "player",
      // The room's own builder, still open: a closed room refuses, never writes.
      live: () => deps.sessionFor(room)?.chargen === chargen,
      onChange: () => deps.sessionFor(room)?.changed(),
    });
    const channel = openConversation({
      // ADR-0022 #147 — the campaign's 村规 (their chargen text); a vault
      // card room has no campaign, so none.
      systemPrompt: withHouseRules(
        module.prompt({
          mode: "player",
          vault: campaign === undefined,
          ...(setup?.tone !== undefined && { tone: setup.tone }),
          ...(setup?.era !== undefined && { era: setup.era }),
          ...(setup?.levelBand !== undefined && { levelBand: setup.levelBand }),
        }),
        setup?.houseRules,
        "chargen",
      ),
      mcpServers: { chargen: createChargenMcpServer(tools) },
      allowedTools: chargenToolNames(tools),
      permissionMode: "bypassPermissions",
    });
    channels.set(room, channel);
    void postAssistantText(channel.messages, (text) => deps.say(room, CARD_ASSISTANT, text)).catch(
      (e) => onError(`cardcreation-assistant:${room}`, e),
    );
    return (text: string) => channel.push(text);
  };
  return { start, close };
}
