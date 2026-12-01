/**
 * main.ts — the application composition root (ADR-0011 Phase 5 rewrite).
 *
 * One bot, one process, zero hand-copied ids. Wires the dispatcher to the real
 * world and starts it; everything campaign-specific is provisioned at runtime by
 * the concierge and routed by channel topic.
 *
 *   resolveAuth (Agent-SDK credential)
 *   → real Discord: webhook-posting client (out) + dispatcher gateway source (in)
 *     + Discord-admin port (concierge provisioning)
 *   → makeRunners(...) (concierge / AIDM / card-creation query runners)
 *   → new Dispatcher({...}).start()
 *
 * HITL — run with auth + Discord env set (see .env.example):
 *
 *   npm start          # node --env-file=.env --import vite-plus/register src/main.ts
 *
 * This file is the irreducible composition glue: type-checked, not unit-tested.
 * Ctrl-C stops the process (the in-flight await IS the pause).
 */
import { resolveAuth } from "./runtime/auth.js";
import { buildRuntimeConfig } from "./runtime/config.js";
import { createWebhookPostingClient } from "./adapters/discord/create-real-discord.js";
import { createBotPool } from "./adapters/discord/bot-pool.js";
import { createDispatcherGatewaySource } from "./adapters/discord/create-gateway-source.js";
import { createRealDiscordAdmin } from "./adapters/discord/real-discord-admin.js";
import { makeRunners, makeCardCreationAssistant } from "./runtime/runners.js";
import { FileCampaignStore } from "./adapters/store/file-campaign-store.js";
import { FileRosterStore } from "./adapters/store/file-roster-store.js";
import { FileSoulStore } from "./adapters/store/file-soul-store.js";
import { FileCampaignMetaStore } from "./adapters/store/file-campaign-meta-store.js";
import { FileCardWriter, FileCardStore } from "./adapters/store/file-card-store.js";
import { FileExceptionStore } from "./adapters/store/file-exception-store.js";
import { FileTraceSink } from "./adapters/trace/file-trace-sink.js";
import { Dispatcher } from "./runtime/dispatcher.js";
import { CardCreationSessionTable } from "./runtime/card-creation-session.js";
import { CardVerifySessionTable } from "./runtime/card-verify-session.js";
import { buildLegality, type CampaignLegality } from "./runtime/card-verifier.js";
import { readCardUnderReview } from "./runtime/read-card-under-review.js";
import {
  defaultArchetypeFor,
  defaultSheetFor,
  sheetForArchetype,
} from "./runtime/card-creation.js";
import { campaignId, actorId, type CampaignId } from "./domain/ids.js";
import {
  createCommandSource,
  registerGuildCommands,
  describeCommands,
} from "./adapters/discord/command-interaction.js";
import { createCommandRouter, type CommandEvent } from "./runtime/commands/command-router.js";
import {
  createCommandSet,
  COMMAND_DESCRIPTIONS,
  COMMAND_OPTIONS,
} from "./runtime/commands/command-set.js";
import { createCampaignAuthority } from "./runtime/commands/campaign-authority.js";
import { createSetRosterHandler } from "./runtime/commands/set-roster-handler.js";
import { createStartGameHandler } from "./runtime/commands/start-game-handler.js";
import { createCreateCharacterCardHandler } from "./runtime/commands/create-character-card-handler.js";
import { createVerifyCardHandler } from "./runtime/commands/verify-card-handler.js";
import { createApproveHandler } from "./runtime/commands/approve-handler.js";
import { createAddAiSeatHandler } from "./runtime/commands/add-ai-seat-handler.js";
import { createCheckHandler } from "./runtime/commands/check-handler.js";
import { createRollHandler } from "./runtime/commands/roll-handler.js";
import { createPauseHandler } from "./runtime/commands/pause-handler.js";
import { PauseRegistry } from "./runtime/pause-registry.js";
import { CheckSessionTable } from "./runtime/check-session.js";
import { BcdiceDice } from "./adapters/dice/bcdice-dice.js";
import { LibBcdiceEvaluator } from "./adapters/dice/bcdice-evaluator.js";
import { createCardVerifierLlm, createAiReviser } from "./adapters/agent-sdk/card-llm-seams.js";

const auth = resolveAuth(process.env);
console.log(`[auth] ${auth.kind}`);

const cfg = buildRuntimeConfig(process.env);

// Discord I/O: persona webhooks out (per-channel), gateway messages + thread
// lifecycle in, admin provisioning for the concierge.
const discordClient = await createWebhookPostingClient(cfg.botToken);
const { eventSource, resolveRouting } = await createDispatcherGatewaySource(
  cfg.botToken,
  cfg.lobbyCampaign,
);
const adminPort = await createRealDiscordAdmin({ botToken: cfg.botToken, guildId: cfg.guildId });

// #56 — the NPC bot pool: log in one bot per BOT_TOKEN_n so each AI teammate is
// its own @-mentionable identity. Empty (no tokens) → NPCs use webhook personas.
const botPool = await createBotPool(cfg.botPoolTokens);
console.log(`[ready] NPC bot pool: ${botPool.length} bot(s) logged in.`);

let active = true;

// #55 — held-session registry: `/pause` marks a channel held; the AIDM driver's
// restart gate consults it so a paused table winds down cleanly.
const pauseRegistry = new PauseRegistry();

// Persistent campaign bibles (#32, ADR-0012): survives restart so the AIDM still
// knows which campaign it's running after a process bounce.
const dataDir = process.env.DATA_DIR ?? "data";
const campaignStore = new FileCampaignStore(dataDir);

// Persisted roster + souls (#30). The AIDM runner reads its VERIFIED, BOUND AI
// teammates back from these (replacing ADR-0011's inlined genesisFullAuto bypass,
// #37). v1 single-session: souls are scoped to the lobby campaign (see the
// runtime-config hardcoded-debt note — multi-campaign soul-store wiring later).
const rosterStore = new FileRosterStore(dataDir);
const soulStore = new FileSoulStore(dataDir, campaignId(cfg.lobbyCampaign));

// #35/#37 card-lifecycle stores: sheets writer (the non-AIDM write seam,
// never handed to the AIDM — ADR-0002), and the owner-sanctioned exception
// list `/approve` appends to (the SOLE exception authority the verifier reads).
const cardWriter = new FileCardWriter(dataDir);
const exceptionStore = new FileExceptionStore(dataDir);

// #44 — the live check loop. The BCDice evaluator is shared (lazy system cache);
// `makeDice` wraps it over the campaign's READ-ONLY card store so the AIDM Referee
// has a real DicePort. The CheckSessionTable lets the `/check` handler reach the
// channel's live AIDM session inbox.
const bcdiceEvaluator = new LibBcdiceEvaluator();
const checkSessions = new CheckSessionTable();
const makeDice = (campaign: CampaignId) =>
  new BcdiceDice(new FileCardStore(dataDir, campaign), bcdiceEvaluator);
// Same backing sheets, handed to the DM's read_card tool (arch-C1 — production
// read_card used to come back empty; only the scripts wired a card store).
const makeCards = (campaign: CampaignId) => new FileCardStore(dataDir, campaign);

// Observability (调优基建): every AIDM session records its agents' streams to
// `data/traces/<campaign>/<runId>.{jsonl,md}` for eyeball debugging + the
// check-initiation eval. Disable by setting TRACE=0.
const tracingOn = process.env.TRACE !== "0";
const makeTraceSink = tracingOn
  ? (campaign: CampaignId, runId: string) => new FileTraceSink(dataDir, campaign, runId)
  : undefined;

const runners = makeRunners({
  discordClient,
  adminPort,
  campaignStore,
  soulStore,
  rosterStore,
  defaultArchetype: cfg.defaultArchetype,
  isSessionActive: () => active,
  isPaused: (channelId) => pauseRegistry.isHeld(channelId),
  // #56 — NPC bot pool + guild for per-NPC nicknames.
  botPool,
  guildId: cfg.guildId,
  onError: (where, error) => console.error(`[runner-error] ${where}`, error),
  makeDice,
  makeCards,
  checkSessions,
  ...(makeTraceSink && { makeTraceSink }),
  // #53 — agent-slot timeout/retry knobs (.env NPC_GEN_*); a stuck teammate
  // agent is abandoned + retried, then passes, so it never freezes the table.
  npcTimeout: {
    timeoutMs: cfg.npcGenTimeoutMs,
    maxAttempts: cfg.npcGenMaxAttempts,
    totalBudgetMs: cfg.npcGenTotalBudgetMs,
  },
});

// #34 — open-card sessions are command-bound (threadId → session) by the
// `/create-character-card` handler, NOT topic-routed. The dispatcher checks this
// table first and short-circuits a bound thread's text to its session. The
// slash-command source that fills this table is wired in the all-chain (#36).
const cardSessions = new CardCreationSessionTable();

// #35 — the STATEFUL per-thread 审卡反馈环 table (threadId → verify session).
// One session per player thread; re-running `/verify-card` continues the SAME
// session (re-verify after an in-thread revise).
const verifySessions = new CardVerifySessionTable();

// The live LLM seams (#36, sdk-runner.ts style — real query(), HITL-unverified):
// ONE provenance-agnostic verifier shared by BOTH the human `/verify-card` loop
// and the AI-seat loop, plus the AI-seat auto-reviser.
const verifierLlm = createCardVerifierLlm();
const aiReviser = createAiReviser();

// The open-card assistant seam the `/create-character-card` handler injects —
// each call spins up a streaming-input query() bound to one thread. The
// assistant's `hold_card` tool lands drafts on the thread's session (arch-C2);
// the campaign's rule system rides along so the baseline sheet matches.
const startCardAssistant = makeCardCreationAssistant({
  discordClient,
  resolveDraftTarget: (threadId) => {
    const session = cardSessions.get(threadId);
    if (!session) return undefined;
    return { session, system: campaignStore.get(session.campaignId)?.system ?? "coc7" };
  },
  // #46 live fix — the assistant's prompt carries the campaign's non-secret
  // framing (system/tone/levelBand) so it stops inventing off-table personas.
  bibleFor: (campaign) => campaignStore.get(campaign),
  onError: (where, error) => console.error(`[card-assistant-error] ${where}`, error),
});

const dispatcher = new Dispatcher({
  eventSource,
  resolveRouting,
  runConciergeQuery: runners.runConciergeQuery,
  runAidmQuery: runners.runAidmQuery,
  runCardCreationQuery: runners.runCardCreationQuery,
  deleteSession: runners.deleteSession,
  cardSessionFor: (threadId) => cardSessions.get(threadId),
});

// #33 — explicit roster + OPEN GATE. The owner declares the party (`/set-roster`)
// and starts the AIDM (`/start-game`) — the main `role=aidm` channel no longer
// auto-starts on a plain message. Slash commands are the deterministic control
// surface (ADR-0012). Per-campaign stores are file-backed (survive restart).
const metaStore = new FileCampaignMetaStore(dataDir);

// Per-event campaign resolution: a command targets the campaign its channel is
// routed to. Routing resolution is async (live topic fetch); the command source
// pre-resolves it before dispatch and stashes it here so the (sync) handlers /
// authority can read it. v1 single-session shortcut — see runtime-config debt.
const channelCampaign = new Map<string, CampaignId>();
const resolveCampaign = (event: CommandEvent): CampaignId =>
  channelCampaign.get(event.channelId) ?? campaignId(cfg.lobbyCampaign);

// The campaign's rule system (coc7/dnd5e) — drives the v1 placeholder sheet so a
// card's system MATCHES its campaign (else the verifier's system-fit check would
// reject every card whose fallback sheet didn't match). Defaults to coc7 when no
// bible is registered yet.
const systemFor = (event: CommandEvent) =>
  campaignStore.get(resolveCampaign(event))?.system ?? "coc7";

const authority = createCampaignAuthority({ metaStore, rosterStore, resolveCampaign });

// The authoritative legality the verifier adjudicates against (#35): the
// campaign bible's non-secret legality fields (NEVER secretTruth — blindbox,
// ADR-0007) + the owner-sanctioned exception list. Re-read per verify round so a
// freshly `/approve`'d exception is picked up on re-verify.
const readLegality = (event: CommandEvent): CampaignLegality => {
  const campaign = resolveCampaign(event);
  const exceptions = exceptionStore.list(campaign);
  const bible = campaignStore.get(campaign);
  if (bible === undefined) {
    // No registered bible yet (v1 lobby campaign): only owner exceptions apply.
    return { bespokeRules: {}, exceptions };
  }
  return buildLegality(bible, exceptions);
};

// The channel a command reply should be posted to — set per-dispatch by the
// command source below (v1 single-session glue; commands are not concurrent).
let replyChannel = cfg.lobbyCampaign;
const reply = async (text: string): Promise<void> => {
  await discordClient.sendWebhookMessage(replyChannel, { content: text, username: "系统" });
};

const commandSet = createCommandSet({
  // #34 — launch the player's private thread, start the open-card assistant,
  // bind threadId→session so the dispatcher routes the thread's text to it.
  createCharacterCard: createCreateCharacterCardHandler({
    sessionTable: cardSessions,
    createThread: (channelId, name) => adminPort.createThread(channelId, name),
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    startAssistant: startCardAssistant,
    postOnboarding: (threadId, text) =>
      discordClient.sendWebhookMessage(threadId, { content: text, username: "开卡向导" }),
  }),
  // #35 — the stateful 审卡反馈环: adjudicate via the provenance-agnostic core
  // (authoritative legality only), post feedback, BIND on pass. readCard bridges
  // the open-card session's drafts (genesis fallback) → a complete card.
  verifyCard: createVerifyCardHandler({
    sessionTable: verifySessions,
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    startVerifierLlm: () => verifierLlm,
    readCard: (event) =>
      readCardUnderReview(event.threadId ?? event.channelId, {
        sessionFor: (threadId) => cardSessions.get(threadId),
        actorId: actorId(event.invokerId),
        fallbackArchetype: defaultArchetypeFor(systemFor(event)),
        fallbackSheet: defaultSheetFor(systemFor(event)),
      }),
    readLegality,
    soulStore,
    cardWriter,
    rosterStore,
    postFeedback: (threadId, text) =>
      discordClient.sendWebhookMessage(threadId, { content: text, username: "审卡官" }),
  }),
  // #35 — owner writes a sanctioned exception (the SOLE exception authority).
  approve: createApproveHandler({ exceptionStore, resolveCampaign }),
  // #37 — the AI seat runs genesis → SAME verifier → capped auto-revise → bind;
  // on cap-exhaustion the owner is notified and the seat is NOT bound.
  addAiSeat: createAddAiSeatHandler({
    resolveCampaign,
    resolveActor: (event) =>
      actorId(
        event.options["name"] ??
          `ai:${event.options["archetype"] ?? defaultArchetypeFor(systemFor(event))}`,
      ),
    legality: readLegality,
    sheetFor: (event, archetype) => sheetForArchetype(systemFor(event), archetype),
    defaultArchetype: (event) => defaultArchetypeFor(systemFor(event)),
    verifierLlm: () => verifierLlm,
    reviser: aiReviser,
    soulStore,
    cardWriter,
    rosterStore,
    reply,
  }),
  // #44 — `/check`: inject the invoker's roll turn into the channel's live AIDM
  // session inbox (the engine resolves it via BCDice; the AIDM narrates). No live
  // session / no pending → a friendly reply. Own-check is enforced by the engine.
  check: createCheckHandler({
    sessionFor: (channelId) => checkSessions.get(channelId),
    resolveActor: (invokerId) => actorId(invokerId),
    reply,
  }),
  // #44 — `/roll`: a free BCDice roll for the campaign's system, posted back to
  // the channel (not tied to any pending check).
  roll: createRollHandler({
    evaluator: bcdiceEvaluator,
    systemFor: (event) => campaignStore.get(resolveCampaign(event))?.system ?? "coc7",
    post: (channelId, text) =>
      discordClient.sendWebhookMessage(channelId, { content: text, username: "骰子" }),
    reply,
  }),
  // #55 — `/pause`: any seated player marks the channel held; the AIDM driver
  // winds down. Cross-process serialized resume is deferred (ADR-0010).
  pause: createPauseHandler({
    pause: (channelId) => pauseRegistry.pause(channelId),
    reply,
  }),
  setRoster: createSetRosterHandler({
    rosterStore,
    metaStore,
    resolveCampaign,
    resolveActor: (discordUserId) => actorId(discordUserId),
    reply,
  }),
  startGame: createStartGameHandler({
    rosterStore,
    resolveCampaign,
    // spawn = resolve the channel's routing then start the AIDM (idempotent).
    spawnAidm: (channelId) => {
      void resolveRouting(channelId).then((routing) => {
        if (routing !== null) dispatcher.startAidm(channelId, routing);
      });
    },
    reply,
  }),
});

const commandRouter = createCommandRouter(commandSet, authority);

// #31 — PUBLISH the command set as guild application commands so they appear in
// the Discord client (the bot can never invoke them; only humans). Needs the
// application (client) id — read from env. Idempotent: re-registering replaces.
const appId = process.env.DISCORD_APP_ID;
if (appId === undefined || appId === "") {
  console.warn(
    "[commands] DISCORD_APP_ID not set — skipping slash-command registration. " +
      "The commands will NOT appear in Discord until you set it and restart.",
  );
} else {
  await registerGuildCommands(
    cfg.botToken,
    appId,
    cfg.guildId,
    describeCommands(commandSet, COMMAND_DESCRIPTIONS, COMMAND_OPTIONS),
  );
  console.log(`[commands] registered ${commandSet.length} guild slash commands.`);
}

// HITL glue — the bot cannot invoke slash commands; only humans do. Pre-resolve
// the channel's campaign so the sync authority/handlers see it, then dispatch.
const commandSource = await createCommandSource(cfg.botToken);
commandSource.onCommand((event) => {
  console.log(
    `[cmd] recv "${event.name}" invoker=${event.invokerId} channel=${event.channelId}` +
      `${event.threadId ? ` thread=${event.threadId}` : ""} opts=${JSON.stringify(event.options)}`,
  );
  replyChannel = event.channelId;
  void resolveRouting(event.channelId)
    .then(async (routing) => {
      if (routing !== null) {
        channelCampaign.set(event.channelId, campaignId(routing.campaign));
        console.log(
          `[cmd] "${event.name}" routing: campaign=${routing.campaign} role=${routing.role}`,
        );
      } else {
        console.log(`[cmd] "${event.name}" routing: none for channel ${event.channelId}`);
      }
      const result = await commandRouter.dispatch(event);
      switch (result.kind) {
        case "dispatched":
          console.log(`[cmd] "${event.name}" dispatched OK`);
          break;
        case "denied":
          console.warn(
            `[cmd] "${event.name}" DENIED (scope=${result.scope}, invoker=${event.invokerId})`,
          );
          await reply(
            result.scope === "owner"
              ? `「/${event.name}」只有 owner 能用。`
              : `「/${event.name}」需要你在名单里——请让 owner 先用 /set-roster 把你加进来（owner 可 @ 自己）。`,
          ).catch(() => {});
          break;
        case "unknown-command":
          console.warn(`[cmd] "${event.name}" UNKNOWN command`);
          await reply(`未知命令「/${event.name}」。`).catch(() => {});
          break;
      }
    })
    .catch(async (e) => {
      console.error(`[command-error] ${event.name}`, e);
      await reply(
        `「/${event.name}」处理出错：${e instanceof Error ? e.message : String(e)}`,
      ).catch(() => {});
    });
});

process.on("SIGINT", () => {
  active = false;
  console.log("\n[stop] dispatcher stopped (in-flight awaits are the pause).");
  process.exit(0);
});

dispatcher.start();
console.log(
  `[ready] dispatcher live on guild ${cfg.guildId}. ` +
    `Say "我想跑《…》" in any topicless channel to start; Ctrl-C to stop.`,
);
