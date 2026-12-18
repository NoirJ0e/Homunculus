import { join } from "node:path";
/**
 * main.ts — the application composition root (ADR-0014: local Web substrate).
 *
 * One process, one local player. Wires the stores, the per-role runners, the
 * dispatcher and the command router to the Web substrate (SceneHub + HTTP
 * server) and serves the built SPA:
 *
 *   resolveAuth (Agent-SDK credential)
 *   → SceneHub (per-room event log) + WebSubstrate (engine posts → SSE)
 *   → makeRunners(...) (writing-assistant / AIDM / card-creation query runners)
 *   → Dispatcher (room → role → query) + command router (control actions)
 *   → startWebServer (SSE out, POST in, SPA)
 *
 *   vp build && npm start      # node --env-file=.env --import vite-plus/register src/main.ts
 *
 * This file is the irreducible composition glue: type-checked, not unit-tested.
 * Ctrl-C stops the process (the in-flight await IS the pause).
 */
import { fileURLToPath } from "node:url";
import { resolveAuth } from "./runtime/auth.js";
import { buildRuntimeConfig, isLoopbackHost } from "./runtime/config.js";
import { networkInterfaces } from "node:os";
import {
  WRITER,
  makeRunners,
  makeCardCreationAssistant,
  CARD_ASSISTANT,
  type Say,
} from "./composition/runners.js";
import { FileTraceSink } from "./adapters/trace/file-trace-sink.js";
import { SceneHub, WebSubstrate, roomOf } from "./adapters/web/scene-hub.js";
import { LOBBY, VAULT, type WritingJobView } from "./adapters/web/protocol.js";
import { shelfBookView } from "./adapters/web/shelf-view.js";
import { vaultCardView } from "./adapters/web/card-view.js";
import { checkView } from "./adapters/web/check-view.js";
import { createIdentity } from "./runtime/identity.js";
import type { CardVault } from "./ports/card-vault.js";
import { openDb } from "./adapters/store/sqlite/db.js";
import { importLegacy } from "./adapters/store/sqlite/import-legacy.js";
import {
  SqliteCardStore,
  SqliteCardWriter,
  SqliteRecollectionStore,
} from "./adapters/store/sqlite/campaign-stores.js";
import { agentDreamer } from "./adapters/agent-sdk/dream-agent.js";
import { aiTeammates, backfillAiCards, sealCard, writeBackCampaign } from "./runtime/ai-cards.js";
import {
  SqliteCardVault,
  SqlitePlayerStore,
  SqliteWritingJobStore,
} from "./adapters/store/sqlite/player-stores.js";
import { SqliteScenarioLibrary } from "./adapters/store/sqlite/shelf.js";
import { SqliteHouseRuleStore } from "./adapters/store/sqlite/house-rules.js";
import { createHouseRules } from "./runtime/house-rules.js";
import { houseRulesApi } from "./adapters/web/house-rule-view.js";
import { SqliteRoomStore } from "./adapters/store/sqlite/room-store.js";
import { createReplyScope } from "./runtime/reply-scope.js";
import { createOpenCampaignHandler } from "./runtime/commands/open-campaign-handler.js";
import { createSetHouseRulesHandler } from "./runtime/commands/set-house-rules-handler.js";
import { createBookWriter } from "./runtime/book-writer.js";
import { createCampaignInstances } from "./composition/campaign-instance.js";
import { createPrepCoordinator, partyKey, prepBlocksStart } from "./runtime/prep-coordinator.js";
import { createQuickPrep } from "./adapters/agent-sdk/prep-agent.js";
import { createAdapt } from "./adapters/agent-sdk/adapt-agent.js";
import { createFullPrep } from "./adapters/agent-sdk/full-prep-agent.js";
import { createSeatCardHandler } from "./runtime/commands/seat-card-handler.js";
import {
  createNewCardHandler,
  createSaveCardHandler,
  createVaultOnPass,
} from "./runtime/commands/vault-card-handlers.js";
import { startWebServer } from "./adapters/web/server.js";
import { Dispatcher, type Routing } from "./runtime/dispatcher.js";
import { CardCreationSessionTable } from "./runtime/card-creation-session.js";
import { CardVerifySessionTable } from "./runtime/card-verify-session.js";
import type { CampaignLegality } from "./runtime/card-verifier.js";
import { campaignId, actorId, type ActorId, type CampaignId } from "./domain/ids.js";
import type { Speaker } from "./domain/post.js";
import { createCommandRouter, type CommandEvent } from "./runtime/commands/command-router.js";
import { createCommandSet } from "./runtime/commands/command-set.js";
import { createCampaignAuthority } from "./runtime/commands/campaign-authority.js";
import { createSetRosterHandler } from "./runtime/commands/set-roster-handler.js";
import { createStartGameHandler } from "./runtime/commands/start-game-handler.js";
import { createCreateCharacterCardHandler } from "./runtime/commands/create-character-card-handler.js";
import { createVerifyCardHandler } from "./runtime/commands/verify-card-handler.js";
import { createCloseCardHandler } from "./runtime/commands/close-card-handler.js";
import { createChargenDiceHandler } from "./runtime/commands/chargen-dice-handler.js";
import { createApproveHandler } from "./runtime/commands/approve-handler.js";
import { createAddAiSeatHandler } from "./runtime/commands/add-ai-seat-handler.js";
import { createCheckHandler, toSkillAnswer } from "./runtime/commands/check-handler.js";
import {
  ExactSkillResolver,
  JevSkillResolver,
  refusalText,
} from "./adapters/skills/skill-resolvers.js";
import { createRollHandler } from "./runtime/commands/roll-handler.js";
import { createPauseHandler } from "./runtime/commands/pause-handler.js";
import { PauseRegistry } from "./runtime/pause-registry.js";
import { CheckSessionTable } from "./runtime/check-session.js";
import { BcdiceDice } from "./adapters/dice/bcdice-dice.js";
import { LibBcdiceEvaluator } from "./adapters/dice/bcdice-evaluator.js";
import { createCardVerifierLlm, createAiReviser } from "./adapters/agent-sdk/card-llm-seams.js";
import { createAiChargen } from "./adapters/agent-sdk/chargen-agent.js";
import { useAgentModel } from "./adapters/agent-sdk/sdk-runner.js";
import { randomUUID } from "node:crypto";
import { DEFAULT_SYSTEM, RULE_SYSTEMS, ruleSystem } from "./rules/index.js";

const auth = resolveAuth(process.env);
console.log(`[auth] ${auth.kind}`);

const cfg = buildRuntimeConfig(process.env);
// Every agent's model (the SDK default is the older claude-sonnet-4-6).
useAgentModel(cfg.agentModel);
const dataDir = process.env.DATA_DIR ?? "data";
// ADR-0021 — everything persistent is one library file; a data dir from
// before it is imported on the first start (the old JSON moves to .pre-sqlite/).
const db = openDb(join(dataDir, "homunculus.db"));
importLegacy(dataDir, db, cfg.humanId);

// ── the local player + the table's own voices ──────────────────────────────
// ADR-0018 — players: a device holds a token (cookie), a new device joins by
// a pairing code. The local player from before identities (HUMAN_ID) is
// claimed with a code printed at startup while no device holds it.
const players = new SqlitePlayerStore(db);
const identity = createIdentity(players);
if (!players.player(cfg.humanId)) players.savePlayer({ id: cfg.humanId, name: cfg.humanName });
// The claim code is kept until used, so a restart doesn't change it.
if (players.deviceCount(cfg.humanId) === 0) {
  const kept = players.claimCode(cfg.humanId);
  const code = identity.pairCode(cfg.humanId, 30 * 24 * 3600_000, kept);
  players.setClaimCode(cfg.humanId, code);
  console.log(
    `[identity] 原有身份「${players.player(cfg.humanId)!.name}」还没有设备——在第一次打开的页面上输入配对码 ${code} 认领（重启不变，用过即失效）。`,
  );
} else players.setClaimCode(cfg.humanId, undefined);
const playerName = (player: string) => players.player(player)?.name ?? `玩家${player.slice(-4)}`;
const systemVoice = (name: string): Speaker => ({
  actorId: actorId(`system:${name}`),
  name,
  kind: "system",
});
const SYSTEM = systemVoice("系统");
const VERIFIER = systemVoice("审卡官");
const DICE = systemVoice("骰子");

// ── Web substrate ──────────────────────────────────────────────────────────
// Each room's record (posts, errors) is kept under data/rooms, so a page's
// history survives a restart.
const hub = new SceneHub(new SqliteRoomStore(db));
const say: Say = (room, who, text) => {
  hub.publish(room, { kind: "post", speaker: who, prose: text });
};
/** A room is "<campaign>/<scene>" (see roomOf); the server rejects "/" in ids. */
const campaignOf = (room: string): CampaignId => campaignId(room.slice(0, room.indexOf("/")));
/** Each player has their own lobby (its scene is their id). */
const lobbyOf = (player: string) => roomOf(LOBBY.campaign, player);
/**
 * A campaign's table lives in its main room: ONE referee/AIDM serves every scene
 * of the campaign (the DM narrates into scenes by id), so a turn or a table
 * command from any scene page is handed to the main room's session (#68). A card
 * room is not a scene — it keeps its own room.
 */
const tableRoomOf = (route: { campaign: string; scene: string }): string =>
  route.scene.startsWith("card-")
    ? roomOf(route.campaign, route.scene)
    : roomOf(route.campaign, "main");
/** #116 — may this player follow this room? The lobby is theirs, a vault card
 *  room its owner's; a campaign's rooms are the instance's call. */
const canSee = (campaign: CampaignId, scene: string, player: string): boolean => {
  if (campaign === LOBBY.campaign) return scene === player;
  if (scene.startsWith("card-")) {
    if (campaign === VAULT.campaign) {
      const owner = cardSessions.get(roomOf(campaign, scene))?.actorId;
      return owner === undefined || owner === player;
    }
    return scene === `card-${player}`;
  }
  return campaigns.get(campaign)?.canSee(scene, player) ?? true;
};
const aidmRouting = (room: string): Routing => ({
  campaign: campaignOf(room),
  role: "aidm",
  scene: room.slice(room.indexOf("/") + 1),
});

let active = true;

// #55 — held-session registry: pause marks a room held; the AIDM driver's
// restart gate consults it so a paused table winds down cleanly.
const pauseRegistry = new PauseRegistry();

/**
 * A runner failed: log it AND tell the room, so the page shows a readable notice
 * instead of silently stalling (#69). Runner `where` tags are "<who>:<room>".
 */
const reportError = (tag: string, where: string, error: unknown): void => {
  console.error(`[${tag}] ${where}`, error);
  const room = where.slice(where.indexOf(":") + 1);
  if (!room.includes("/")) return;
  const why = error instanceof Error ? error.message : String(error);
  hub.publish(room, { kind: "error", message: `${where.split(":")[0]} 出错：${why}` });
};

// ── stores (the library: survive restart) ─────────────────────────────────
const cardWriter = new SqliteCardWriter(db);
// ADR-0016 — the player's own cards, outside any campaign.
// #114 — each player's own vault; a command acts on its invoker's.
const vaultOf = (player: string) => new SqliteCardVault(db, player);
// ADR-0017 — 母本 library + each campaign's own scenario copy and prep status.
const library = new SqliteScenarioLibrary(db);
// ADR-0022 #146 — the table's own 文字村规, kept like books.
const houseRules = createHouseRules({
  store: new SqliteHouseRuleStore(db),
  newId: () => `hr-${randomUUID().slice(0, 8)}`,
  now: () => new Date(),
});

// ADR-0020 #113 — one campaign, one instance: its stores, its views, its rules.
const campaigns = createCampaignInstances({
  db,
  library,
  copyBook: (campaign, book) => prep.start(campaign, { libraryId: book.id, version: book.version }),
  isStarted: (room) => dispatcher.isActive(room),
  isPaused: (room) => pauseRegistry.isHeld(room),
  rooms: () => hub.rooms(),
  playerName,
  newId: () => randomUUID().slice(0, 8),
});
const {
  setups: campaignStore,
  metas: metaStore,
  rosters: rosterStore,
  exceptions: exceptionStore,
  scenarios,
  // Souls are per campaign (ADR-0012): one player's 艾琳 here must not overwrite
  // their character in another campaign (a single global store did, #66 live).
  souls: soulStoreFor,
  cards: makeCards,
} = campaigns.stores;

// #44 — the live check loop: BCDice over the campaign's READ-ONLY card store.
const bcdiceEvaluator = new LibBcdiceEvaluator();
const checkSessions = new CheckSessionTable();
const makeDice = (campaign: CampaignId) =>
  new BcdiceDice(new SqliteCardStore(db, campaign), bcdiceEvaluator);

// Observability: every AIDM session records its agents' streams to
// `data/traces/<campaign>/<runId>.{jsonl,md}`. Disable with TRACE=0.
const makeTraceSink =
  process.env.TRACE !== "0"
    ? (campaign: CampaignId, runId: string) => new FileTraceSink(dataDir, campaign, runId)
    : undefined;

// #81 — check names → the system's standard entries: exact, then the Jev judge
// (OpenRouter) when a key is set; whatever can't be placed is refused, never 0.
const skillResolver = cfg.openrouterKey
  ? new JevSkillResolver({
      apiKey: cfg.openrouterKey,
      onError: (e) => console.error("[skill-judge]", e),
    })
  : new ExactSkillResolver();
console.log(`[skills] check names: ${cfg.openrouterKey ? "exact + Jev judge" : "exact only"}`);

// ADR-0017 / ADR-0020 — each campaign's copy of its book, tailored to the
// table before it opens; the table hears when it lands.
const prep = createPrepCoordinator({
  library,
  store: scenarios,
  adapt: createAdapt({ model: cfg.prepModel }),
  announce: (campaign, text) => say(roomOf(campaign, "main"), SYSTEM, text),
  onError: (campaign, error) => reportError("prep-error", campaign, error),
});

// ADR-0020 #137 — books written for a player's shelf, in the background.
const quickPrep = createQuickPrep({ model: cfg.prepModel });
// #105 — rehearsed characters play on the table's model: what play will meet.
const fullPrep = createFullPrep({ model: cfg.prepModel, rehearsalModel: cfg.agentModel });
const writingJobs = new SqliteWritingJobStore(db);
const bookWriter = createBookWriter({
  library,
  jobs: writingJobs,
  quickPrep,
  fullPrep,
  onDone: (job, book) => {
    say(lobbyOf(job.owner), WRITER, `📚《${book.title}》写好了，已放进你的书架。`);
    hub.publish(lobbyOf(job.owner), { kind: "open", path: `/written/${book.id}` });
  },
  onFailed: (job) =>
    say(lobbyOf(job.owner), WRITER, `⚠️ 没写成：${job.reason ?? ""}书架页上可以重试。`),
  newId: () => randomUUID().slice(0, 8),
  now: () => new Date(),
  onError: (job, error) => reportError("writer-error", job.id, error),
});
// Nothing survives a restart mid-write: settle it as a retryable failure.
bookWriter.recover();

// ADR-0023 — what each agent-played character remembers, per campaign.
const recollections = new SqliteRecollectionStore(db);

// #159 — AI teammates made before they had cards of their own get one.
{
  const made = backfillAiCards({
    vaultOf,
    campaigns: campaignStore.list().flatMap((c) => {
      const inst = campaigns.get(c);
      const meta = inst?.meta();
      if (!inst || !meta) return [];
      return [
        {
          campaign: c,
          owner: meta.ownerId,
          createdAt: meta.startedAt ?? new Date().toISOString(),
          roster: inst.roster(),
          soulOf: (a: ActorId) => campaigns.stores.souls(c).load(a),
          sheetOf: (a: ActorId) => campaigns.stores.cards(c).read(a),
        },
      ];
    }),
  });
  if (made > 0) console.log(`[ai-cards] 补建了 ${made} 张 AI 队友卡`);
}

const runners = makeRunners({
  houseRules,
  writeBook: (owner, seed, mode) => {
    bookWriter.start(owner, seed, mode);
    return mode === "full"
      ? "已开始完整写本，大约半小时到一小时。"
      : "已开始快速写本，几分钟就好。";
  },
  skillResolver,
  onTable: (campaign, referee) => {
    const c = campaigns.get(campaign);
    if (c) c.referee = referee;
  },
  say,
  makeSubstrate: (campaign, speakers) => new WebSubstrate(hub, campaign, speakers),
  onAwaiting: (room, a: ActorId | undefined, check, system, choice) => {
    hub.publish(room, {
      kind: "waiting",
      actors: a === undefined ? [] : [a],
      // In the system's words; the difficulty stays the DM's (players don't see DCs).
      ...(check && { check: checkView(system, check) }),
      // ADR-0022 #140 — the roll waits on their choice (a 机制村规's).
      ...(choice && { offer: { rule: choice.rule, take: choice.take, decline: choice.decline } }),
    });
  },
  resources: campaigns.stores.resources,
  autoRoll: (a) => players.player(a)?.autoRoll === true,
  humanSeat: { id: actorId(cfg.humanId), username: cfg.humanName },
  campaignStore,
  scenarios,
  soulStoreFor,
  rosterStore,
  isSessionActive: () => active,
  isPaused: (room) => pauseRegistry.isHeld(room),
  onError: (where, error) => reportError("runner-error", where, error),
  makeDice,
  makeCards,
  checkSessions,
  ...(makeTraceSink && { makeTraceSink }),
  // #53 — a stuck teammate agent is abandoned + retried, then passes.
  npcTimeout: {
    timeoutMs: cfg.npcGenTimeoutMs,
    maxAttempts: cfg.npcGenMaxAttempts,
    totalBudgetMs: cfg.npcGenTotalBudgetMs,
  },
  // ADR-0023 #152 — characters remember: dreamt on /pause, kept per campaign.
  recollections,
  dreamer: agentDreamer({ timeoutMs: 5 * 60_000 }),
  // #159 — an ending goes back onto each AI teammate's card; a death seals it.
  afterEnding: (c) => {
    const inst = campaigns.get(c);
    const meta = inst?.meta();
    if (!inst || !meta) return;
    const ledger = campaigns.stores.scenarios.ledger(c);
    const ending = ledger?.ending
      ? campaigns.stores.scenarios.scenario(c)?.endings.find((e) => e.id === ledger.ending)?.text
      : undefined;
    const n = writeBackCampaign({
      vault: vaultOf(meta.ownerId),
      campaign: c,
      title: meta.title ?? c,
      ...(ending !== undefined && { ending }),
      endedAt: new Date().toISOString(),
      roster: inst.roster(),
      soulOf: (a) => campaigns.stores.souls(c).load(a),
      sheetOf: (a) => campaigns.stores.cards(c).read(a),
      recollections,
    });
    console.log(`[ai-cards] ${c} 结团，写回 ${n} 个 AI 队友`);
  },
  onDeath: (c, a) => {
    const owner = campaigns.get(c)?.meta()?.ownerId;
    if (owner !== undefined) sealCard(vaultOf(owner), a, c, new Date().toISOString());
  },
  // #153 — and on their own: when the table goes quiet, or a backlog piles up.
  dreaming: { minNew: cfg.dreamMinNew, idleMs: cfg.dreamIdleMs, hardCap: cfg.dreamHardCap },
});

// #34 — open-card sessions are command-bound (card room → session); the
// dispatcher checks this table first and short-circuits a bound room's text.
const cardSessions = new CardCreationSessionTable((room, drafts) =>
  hub.publish(room, { kind: "draft", drafts }),
);
// #35 — the STATEFUL per-room 审卡反馈环 table.
const verifySessions = new CardVerifySessionTable();
// ONE provenance-agnostic verifier shared by the human and AI-seat loops.
const verifierLlm = createCardVerifierLlm();
const aiReviser = createAiReviser();
const aiChargen = createAiChargen();

const cardAssistant = makeCardCreationAssistant({
  say,
  sessionFor: (room) => cardSessions.get(room),
  setupFor: (campaign) => campaignStore.get(campaign),
  onError: (where, error) => reportError("card-assistant-error", where, error),
});

const dispatcher = new Dispatcher({
  runWriterQuery: runners.runWriterQuery,
  runAidmQuery: runners.runAidmQuery,
  deleteSession: runners.deleteSession,
  cardSessionFor: (room) => cardSessions.get(room),
});

// ── control actions (ADR-0012 command lifecycle, Web controls per ADR-0014) ─
const resolveCampaign = (event: CommandEvent): CampaignId => campaignOf(event.channelId);
const systemFor = (event: CommandEvent) =>
  campaignStore.get(resolveCampaign(event))?.system ?? DEFAULT_SYSTEM;
const authority = createCampaignAuthority({ metaStore, rosterStore, resolveCampaign });

// The authoritative legality the verifier adjudicates against (#35): the
// campaign's setup (its book's system and setting, ADR-0020) + owner exceptions.
const readLegality = (event: CommandEvent): CampaignLegality =>
  campaigns.get(resolveCampaign(event))?.legality() ?? { bespokeRules: {}, exceptions: [] };

// #107 — each command replies in its own room, however long it runs.
const replyScope = createReplyScope();
// #114 — the vault a command reads and writes is its invoker's.
const vault: CardVault = {
  list: () => vaultOf(replyScope.player()).list(),
  listAi: () => vaultOf(replyScope.player()).listAi(),
  get: (id) => vaultOf(replyScope.player()).get(id),
  save: (card) => vaultOf(replyScope.player()).save(card),
};
// #117 — a command's outcome is for whoever ran it, not the whole table.
const reply = (text: string): Promise<void> => {
  hub.publish(replyScope.room(), {
    kind: "post",
    speaker: SYSTEM,
    prose: text,
    to: replyScope.player(),
  });
  return Promise.resolve();
};
const sayAsync = (who: Speaker) => (room: string, text: string) => {
  say(room, who, text);
  return Promise.resolve();
};

// The player's card room in a campaign; the page that asked goes there.
const openCardRoom = (room: string): Promise<string> => {
  const card = `card-${replyScope.player()}`;
  hub.publish(replyScope.room(), { kind: "goto", campaign: campaignOf(room), scene: card });
  return Promise.resolve(roomOf(campaignOf(room), card));
};

const commandSet = createCommandSet({
  // #34 — open the player's card room, start the assistant, bind room→session.
  createCharacterCard: createCreateCharacterCardHandler({
    sessionTable: cardSessions,
    createThread: openCardRoom,
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    // #132 — the campaign system's builder; a system without one can't open a room.
    systemFor,
    startAssistant: cardAssistant.start,
    postOnboarding: sayAsync(CARD_ASSISTANT),
    reply,
  }),
  chargenDice: createChargenDiceHandler({
    sessionTable: cardSessions,
    post: sayAsync(DICE),
    reply,
  }),
  // #35 — the stateful 审卡反馈环; BIND on pass.
  verifyCard: createVerifyCardHandler({
    sessionTable: verifySessions,
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    startVerifierLlm: () => verifierLlm,
    // #132 — what is reviewed is the room's finished card (notReady below
    // answers first while it isn't).
    readCard: (event) => {
      const done = cardSessions.get(event.threadId ?? event.channelId)?.finish();
      if (!done?.ok) throw new Error(done?.reason ?? "这个开卡房间已经关了。");
      return done.card;
    },
    readLegality,
    soulStoreFor,
    cardWriter,
    rosterStore,
    notReady: (event) => {
      const session = cardSessions.get(event.threadId ?? event.channelId);
      if (!session) return "这个开卡房间已经关了，回首页重新开一张吧。";
      const missing = session.chargen.missing();
      return missing.length ? `还不能审卡：还差${missing.join("、")}。` : undefined;
    },
    // #89 — a card made at this campaign is the player's too: on its first
    // pass, a copy goes to the vault. A seated vault card is already there.
    onPassed: createVaultOnPass({
      sessionFor: (room) => cardSessions.get(room),
      vault,
      newId: () => randomUUID().slice(0, 8),
      now: () => new Date(),
      systemFor,
      campaignOf: resolveCampaign,
    }),
    // Shown to the player AND handed to the room's card assistant, so a failed
    // verdict can be fixed in the same chat (re-hold, re-submit).
    postFeedback: (room, text) => {
      say(room, VERIFIER, text);
      cardSessions.get(room)?.deliver(`【审卡官反馈】${text}`);
      return Promise.resolve();
    },
  }),
  closeCard: createCloseCardHandler({
    sessionTable: cardSessions,
    closeAssistant: cardAssistant.close,
    leave: (room) => {
      hub.publish(
        room,
        campaignOf(room) === VAULT.campaign
          ? { kind: "goto", ...LOBBY }
          : { kind: "goto", campaign: campaignOf(room), scene: "main" },
      );
      return Promise.resolve();
    },
  }),
  // #86 — a card made outside any campaign, kept in the player's vault.
  newCard: createNewCardHandler({
    sessionTable: cardSessions,
    newRoom: () => roomOf(VAULT.campaign, `card-${randomUUID().slice(0, 8)}`),
    goto: (room) =>
      hub.publish(replyScope.room(), {
        kind: "goto",
        campaign: VAULT.campaign,
        scene: room.slice(room.indexOf("/") + 1),
      }),
    startAssistant: cardAssistant.start,
    post: sayAsync(CARD_ASSISTANT),
    reply,
  }),
  // #88 — a vault card copied into this campaign's card room, then reviewed.
  seatCard: createSeatCardHandler({
    sessionTable: cardSessions,
    vault,
    createThread: openCardRoom,
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    systemFor,
    startAssistant: cardAssistant.start,
    postOnboarding: sayAsync(CARD_ASSISTANT),
    reply,
  }),
  saveCard: createSaveCardHandler({
    sessionTable: cardSessions,
    vault,
    newId: () => randomUUID().slice(0, 8),
    now: () => new Date(),
    closeAssistant: cardAssistant.close,
    goHome: (room) => hub.publish(room, { kind: "goto", ...LOBBY }),
    reply,
  }),
  approve: createApproveHandler({ exceptionStore, resolveCampaign }),
  // #37 — the AI seat runs genesis → SAME verifier → capped auto-revise → bind.
  addAiSeat: createAddAiSeatHandler({
    resolveCampaign,
    // A fresh id per seat (#82): two seats of the same archetype used to share
    // `ai:<archetype>` and overwrite each other. The roster shows the soul's name.
    resolveActor: (event) => actorId(event.options["name"] ?? `ai-${randomUUID().slice(0, 8)}`),
    legality: readLegality,
    systemFor,
    verifierLlm: () => verifierLlm,
    reviser: aiReviser,
    // #82 — a seat of a system with card creation is built in stages by the
    // LLM chargen (#132); other systems keep the preset + standard sheet.
    chargen: (event, actor, request) =>
      ruleSystem(systemFor(event)).chargen
        ? aiChargen({
            actorId: actor,
            legality: readLegality(event),
            ...(request !== undefined && { request }),
            // ADR-0022 #147 — the campaign's 村规 reach its AI teammates' cards.
            houseRules: campaignStore.get(resolveCampaign(event))?.houseRules ?? [],
          })
        : undefined,
    soulStoreFor,
    cardWriter,
    rosterStore,
    reply,
    // #159 — the adder's own AI teammates: a new one gets a card, an old one
    // comes back with the campaigns it came through.
    aiCards: {
      vaultFor: (event) => vaultOf(event.invokerId),
      now: () => new Date(),
      seedPast: (c, a, past) =>
        recollections.save(c, a, {
          ...(recollections.load(c, a) ?? { entries: [], cursor: 0 }),
          past,
        }),
    },
  }),
  // #44 — inject the invoker's roll turn into the room's live AIDM inbox.
  check: createCheckHandler({
    sessionFor: (room) => checkSessions.get(room),
    resolveActor: (invokerId) => actorId(invokerId),
    reply,
    modifiers: (event) => ruleSystem(systemFor(event)).checks.modifiers,
    resolveSkill: async (event, text) => {
      const system = systemFor(event);
      const res = await skillResolver.resolve(system, text);
      return toSkillAnswer(res, () => refusalText(system, text, res));
    },
  }),
  roll: createRollHandler({
    evaluator: bcdiceEvaluator,
    systemFor,
    post: (room, text, dice) => {
      hub.publish(room, { kind: "post", speaker: DICE, prose: text, ...(dice && { dice }) });
      return Promise.resolve();
    },
    reply,
  }),
  // The table stops for everyone: the notice is the table's, not a private reply.
  pause: createPauseHandler({
    pause: (room) => {
      pauseRegistry.pause(room);
      // ADR-0023 #152 — tonight is digested in the background.
      runners.dream(room);
    },
    reply: (text) => sayAsync(SYSTEM)(replyScope.room(), text),
  }),
  setRoster: createSetRosterHandler({
    rosterStore,
    metaStore,
    resolveCampaign,
    resolveActor: (id) => actorId(id),
    reply,
  }),
  // ADR-0020 #137 — write a failed book again (the same ask; quick if asked).
  retryWriting: async (event) => {
    const mode = event.options["mode"];
    await reply(
      bookWriter.retry(
        event.invokerId,
        event.options["job"] ?? "",
        mode === "quick" || mode === "full" ? mode : undefined,
      ),
    );
  },
  // ADR-0020 #136 — 「用这本开团」 from the shelf.
  openCampaign: createOpenCampaignHandler({
    library,
    open: (owner, book, rules) => campaigns.open(owner, book, rules).id,
    // ADR-0022 #147 — with the 村规 ticked on the shelf, copied in.
    enableHouseRules: (player, system, ids) => houseRules.enable(player, system, ids),
    goto: (campaign) => hub.publish(replyScope.room(), { kind: "goto", campaign, scene: "main" }),
    reply,
  }),
  // ADR-0022 #147 — the owner changes the table's 村规, until it opens.
  setHouseRules: createSetHouseRulesHandler({
    resolveCampaign,
    systemOf: (campaign) => campaignStore.get(campaign)?.system,
    isLocked: (campaign) => campaigns.get(campaign)?.rulesLocked() ?? true,
    enableHouseRules: (player, system, ids) => houseRules.enable(player, system, ids),
    save: (campaign, rules) => campaigns.get(campaign)?.setHouseRules(rules),
    reply,
  }),
  // #33 OPEN GATE — the only way an AIDM room starts.
  startGame: createStartGameHandler({
    rosterStore,
    resolveCampaign,
    spawnAidm: (room) => {
      // #147 — the first 开场 locks the table's 村规 (across restarts too).
      campaigns.get(campaignOf(room))?.markStarted();
      dispatcher.startAidm(room, aidmRouting(room));
    },
    reply,
    isStarted: (event) => dispatcher.isActive(event.channelId),
    scenarioNotReady: (event) => {
      const campaign = resolveCampaign(event);
      const st = scenarios.status(campaign);
      if (st?.state !== "ready") return prepBlocksStart(st);
      // #95 — tailor it to THIS table first (again if the table changed).
      const party = campaigns.get(campaign)?.party() ?? [];
      if (st.adaptedFor?.join() === partyKey(party).join()) return undefined;
      void prep.adapt(campaign, party);
      return "开场前先按这桌的卡改编团本（几分钟），好了会在牌桌上说一声，再点开场。";
    },
  }),
});
const commandRouter = createCommandRouter(commandSet, authority);
// #119 — nothing survives a restart mid-adaptation: settle what was in flight.
prep.recover(campaignStore.list());

// ── serve ──────────────────────────────────────────────────────────────────
const server = await startWebServer(
  {
    hub,
    identity,
    humanFor: (campaign, player) =>
      campaigns.get(campaign)?.speaker(player) ?? {
        actorId: actorId(player),
        name: playerName(player),
        kind: "human",
      },
    onInbound: (route, inbound) => {
      const room =
        route.campaign === LOBBY.campaign
          ? roomOf(route.campaign, route.scene)
          : tableRoomOf(route);
      // A card room whose session is gone (closed, or lost to a restart) must
      // not fall through to the table: there is no one to hand the text to.
      if (route.scene.startsWith("card-") && cardSessions.get(room) === undefined) {
        say(
          roomOf(route.campaign, route.scene),
          SYSTEM,
          "这个开卡房间已经关了，回首页重新开一张吧。",
        );
        return;
      }
      // A paused table takes no more turns tonight: the DM's in-flight query is
      // blocked on this very turn, so delivering it would quietly resume play.
      if (pauseRegistry.isHeld(room)) {
        say(roomOf(route.campaign, route.scene), SYSTEM, "⏸ 本场已暂停，这句没有交给牌桌。");
        return;
      }
      const routing: Routing =
        route.campaign === LOBBY.campaign
          ? { campaign: route.campaign, role: "writer", scene: route.scene }
          : aidmRouting(room);
      dispatcher.deliver(routing, {
        room,
        userId: route.player,
        turn: inbound.kind === "pass" ? inbound : { kind: "prose", prose: inbound.text },
      });
    },
    onCommand: (route, cmd) =>
      replyScope.run(
        roomOf(route.campaign, route.scene),
        async () => {
          const replyRoom = replyScope.room();
          const event: CommandEvent = {
            name: cmd.name,
            invokerId: route.player,
            channelId: tableRoomOf(route),
            // A card room is the card thread the card commands run in (verify-card only runs there).
            ...(route.scene.startsWith("card-") && { threadId: replyRoom }),
            options: cmd.options,
          };
          console.log(`[cmd] ${cmd.name} room=${replyRoom} opts=${JSON.stringify(cmd.options)}`);
          try {
            const result = await commandRouter.dispatch(event);
            if (result.kind === "denied") {
              await reply(
                result.scope === "owner"
                  ? `「${cmd.name}」只有战役主人能用。`
                  : `「${cmd.name}」需要你在名单里——先设置名单把自己加进来。`,
              );
            } else if (result.kind === "unknown-command") {
              await reply(`未知操作「${cmd.name}」。`);
            }
          } catch (e) {
            console.error(`[command-error] ${cmd.name}`, e);
            await reply(`「${cmd.name}」处理出错：${e instanceof Error ? e.message : String(e)}`);
          }
        },
        route.player,
      ),
    campaignState: (campaign, player) => campaigns.get(campaign)?.state(player),
    // #100 — blindbox by default: only an owner who chose spoilers sees it.
    scenarioView: (campaign, player) => campaigns.get(campaign)?.scenarioView(player),
    memoriesView: (campaign, player) => campaigns.get(campaign)?.memoriesView(player),
    // #159 — one's own AI teammates one may bring to this table.
    aiTeammates: (campaign, player) => {
      const inst = campaigns.get(campaign);
      const system = inst?.setup()?.system;
      if (!inst || system === undefined) return undefined;
      return aiTeammates({
        vault: vaultOf(player),
        system,
        seated: new Set(inst.roster().map((e) => e.actorId)),
        titleOf: (c) => campaigns.get(campaignId(c))?.meta()?.title,
      });
    },
    listCards: (player) => vaultOf(player).list().map(vaultCardView),
    // #116 — what a player may follow: their own card rooms, the open table,
    // and the scenes they are a member of (ADR-0005: a scene is who sees it).
    canSee: (route) => canSee(route.campaign, route.scene, route.player),
    listSystems: () =>
      RULE_SYSTEMS.map((s) => ({
        id: s.id,
        label: s.label,
        shortLabel: s.shortLabel,
        vault: s.capabilities.vault,
      })),
    // #136 — 「我在跑的团」: the ones this player owns or sits in.
    listCampaigns: (player) =>
      campaigns.forPlayer(player).map((c) => ({ id: c.id, title: c.meta()?.title ?? c.id })),
    listWriting: (player) =>
      writingJobs
        .list(player)
        .filter((j) => j.state !== "done")
        .map((j): WritingJobView => ({
          id: j.id,
          premise: j.seed.premise,
          systemLabel: ruleSystem(j.seed.system).shortLabel,
          mode: j.mode,
          since: j.since,
          state: j.state as "writing" | "failed",
          ...(j.stage !== undefined && { stage: j.stage }),
          ...(j.reason !== undefined && { reason: j.reason }),
        })),
    listShelf: (player) => library.list(player).map((b) => shelfBookView(b, player, houseRules)),
    houseRules: houseRulesApi(houseRules),
    staticDir: fileURLToPath(new URL("../web/dist", import.meta.url)),
  },
  cfg.port,
  cfg.host,
);
console.log(`[ready] ${server.url}  (local player: ${cfg.humanName} / ${cfg.humanId})`);
if (!isLoopbackHost(cfg.host)) {
  // #73 — reachable from other machines, and there is no auth: say so loudly.
  console.warn(
    `[warn] HOST=${cfg.host}: the table is reachable from other machines and has NO auth. ` +
      `Expose it only on a private network such as Tailscale (bind your 100.x address; ` +
      `0.0.0.0 also opens it to your LAN).`,
  );
  if (cfg.host === "0.0.0.0" || cfg.host === "::") {
    const addrs = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a !== undefined && a.family === "IPv4" && !a.internal)
      .map((a) => `http://${a!.address}:${new URL(server.url).port}`);
    if (addrs.length > 0) console.log(`[ready] reachable at: ${addrs.join("  ")}`);
  }
}

process.on("SIGINT", () => {
  active = false;
  void server.close().then(() => process.exit(0));
});
