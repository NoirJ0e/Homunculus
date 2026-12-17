import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
 *   → makeRunners(...) (concierge / AIDM / card-creation query runners)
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
import { FileCampaignStore } from "./adapters/store/file-campaign-store.js";
import { FileRosterStore } from "./adapters/store/file-roster-store.js";
import { FileSoulStore } from "./adapters/store/file-soul-store.js";
import { FileCampaignMetaStore } from "./adapters/store/file-campaign-meta-store.js";
import { FileCardWriter, FileCardStore } from "./adapters/store/file-card-store.js";
import { FileExceptionStore } from "./adapters/store/file-exception-store.js";
import { FileTraceSink } from "./adapters/trace/file-trace-sink.js";
import { SceneHub, WebSubstrate, roomOf } from "./adapters/web/scene-hub.js";
import {
  LOBBY,
  VAULT,
  type ShelfBookView,
  type VaultCardView,
  type WritingJobView,
} from "./adapters/web/protocol.js";
import { genesisCampaign } from "./genesis/campaign-genesis.js";
import type { LibraryEntry } from "./ports/scenario-store.js";
import { FileCardVault } from "./adapters/store/file-card-vault.js";
import { FilePlayerStore } from "./adapters/store/file-player-store.js";
import { createIdentity } from "./runtime/identity.js";
import type { CardVault } from "./ports/card-vault.js";
import {
  FileCampaignScenarioStore,
  FileScenarioLibrary,
  migrateShelf,
  FileWritingJobStore,
} from "./adapters/store/file-scenario-store.js";
import { createReplyScope } from "./runtime/reply-scope.js";
import { createRePrepHandler } from "./runtime/commands/re-prep-handler.js";
import { createOpenCampaignHandler } from "./runtime/commands/open-campaign-handler.js";
import { createBookWriter } from "./runtime/book-writer.js";
import {
  createPrepCoordinator,
  partyKey,
  prepBlocksStart,
  type AdaptMember,
} from "./runtime/prep-coordinator.js";
import { EMPTY_LEDGER } from "./domain/scenario-ledger.js";
import { createQuickPrep } from "./adapters/agent-sdk/prep-agent.js";
import { createAdapt } from "./adapters/agent-sdk/adapt-agent.js";
import { createFullPrep } from "./adapters/agent-sdk/full-prep-agent.js";
import { createSeatCardHandler } from "./runtime/commands/seat-card-handler.js";
import {
  createNewCardHandler,
  createSaveCardHandler,
  createVaultOnPass,
} from "./runtime/commands/vault-card-handlers.js";
import type { Referee } from "./engine/referee.js";
import { startWebServer } from "./adapters/web/server.js";
import { Dispatcher, type Routing } from "./runtime/dispatcher.js";
import { CardCreationSessionTable } from "./runtime/card-creation-session.js";
import { CardVerifySessionTable } from "./runtime/card-verify-session.js";
import { buildLegality, type CampaignLegality } from "./runtime/card-verifier.js";
import { readCardUnderReview } from "./runtime/read-card-under-review.js";
import {
  defaultArchetypeFor,
  defaultSheetFor,
  sheetForArchetype,
} from "./runtime/card-creation.js";
import { campaignId, actorId, sceneId, type ActorId, type CampaignId } from "./domain/ids.js";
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
import { Coc7Chargen } from "./runtime/coc7-chargen.js";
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

// ── the local player + the table's own voices ──────────────────────────────
// ADR-0018 — players: a device holds a token (cookie), a new device joins by
// a pairing code. The local player from before identities (HUMAN_ID) is
// claimed with a code printed at startup while no device holds it.
const players = new FilePlayerStore(dataDir);
const identity = createIdentity(players);
if (!players.player(cfg.humanId)) players.savePlayer({ id: cfg.humanId, name: cfg.humanName });
// The claim code is kept on disk until used, so a restart doesn't change it.
const claimFile = join(dataDir, "players", cfg.humanId, "claim-code");
if (players.deviceCount(cfg.humanId) === 0) {
  const kept = existsSync(claimFile) ? readFileSync(claimFile, "utf8").trim() : undefined;
  const code = identity.pairCode(cfg.humanId, 30 * 24 * 3600_000, kept || undefined);
  writeFileSync(claimFile, code);
  console.log(
    `[identity] 原有身份「${players.player(cfg.humanId)!.name}」还没有设备——在第一次打开的页面上输入配对码 ${code} 认领（重启不变，用过即失效）。`,
  );
} else if (existsSync(claimFile)) rmSync(claimFile);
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
const hub = new SceneHub();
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
/** Each campaign's live referee — the scene list reads its membership (ADR-0005). */
const referees = new Map<string, Referee>();
/** The campaign's scenes that have a record, minus any the local player is
 *  not a member of (a scene with no declared members is the open table). */
const scenesFor = (campaign: CampaignId, player: string): string[] => {
  const members = referees.get(campaign)?.snapshot().sceneMembership ?? {};
  const prefix = `${campaign}/`;
  const seen = hub
    .rooms()
    .filter((r) => r.startsWith(prefix))
    .map((r) => r.slice(prefix.length))
    .filter((s) => !s.startsWith("card-") && s !== "main")
    .filter((s) => {
      const m = members[sceneId(s)];
      return m === undefined || m.length === 0 || m.includes(actorId(player));
    });
  return ["main", ...seen];
};
/** #116 — may this player follow this room? */
const canSee = (campaign: CampaignId, scene: string, player: string): boolean => {
  if (campaign === LOBBY.campaign) return scene === player;
  if (scene.startsWith("card-")) {
    if (campaign === VAULT.campaign) {
      const owner = cardSessions.get(roomOf(campaign, scene))?.actorId;
      return owner === undefined || owner === player;
    }
    return scene === `card-${player}`;
  }
  if (scene === "main") return true;
  const members = referees.get(campaign)?.snapshot().sceneMembership[sceneId(scene)];
  return members === undefined || members.length === 0 || members.includes(actorId(player));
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

// ── stores (file-backed: survive restart) ──────────────────────────────────
const campaignStore = new FileCampaignStore(dataDir);
const rosterStore = new FileRosterStore(dataDir);
// Souls are per campaign (ADR-0012): one player's 艾琳 here must not overwrite
// their character in another campaign (a single global store did, #66 live).
const soulStoreFor = (campaign: CampaignId) => new FileSoulStore(dataDir, campaign);
const cardWriter = new FileCardWriter(dataDir);
// ADR-0016 — the player's own cards, outside any campaign.
// #114 — each player's own vault; a command acts on its invoker's.
const vaultOf = (player: string) => new FileCardVault(dataDir, player);
// ADR-0017 — 母本 library + each campaign's own scenario copy and prep status.
// ADR-0020 #135 — books written before versioning become the local player's.
migrateShelf(dataDir, cfg.humanId);
const library = new FileScenarioLibrary(dataDir);
const scenarios = new FileCampaignScenarioStore(dataDir);
const exceptionStore = new FileExceptionStore(dataDir);
const metaStore = new FileCampaignMetaStore(dataDir);

/** #114 — who a player is at a table: their seated card's name, else a default. */
const speakerFor = (campaign: CampaignId, player: string): Speaker => ({
  actorId: actorId(player),
  name: soulStoreFor(campaign).load(actorId(player))?.personaCore.name ?? playerName(player),
  kind: "human",
});

// #44 — the live check loop: BCDice over the campaign's READ-ONLY card store.
const bcdiceEvaluator = new LibBcdiceEvaluator();
const checkSessions = new CheckSessionTable();
const makeDice = (campaign: CampaignId) =>
  new BcdiceDice(new FileCardStore(dataDir, campaign), bcdiceEvaluator);
const makeCards = (campaign: CampaignId) => new FileCardStore(dataDir, campaign);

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

/** #95 — the table as the adaptation reads it: every approved seat's card. */
const partyOf = (campaign: CampaignId): AdaptMember[] => {
  const souls = soulStoreFor(campaign);
  const cards = makeCards(campaign);
  return (rosterStore.get(campaign) ?? [])
    .filter((e) => e.approved)
    .flatMap((e) => {
      const soul = souls.load(e.actorId);
      if (!soul) return [];
      const sheet = cards.read(e.actorId);
      const p = soul.personaCore;
      return [
        {
          actorId: e.actorId,
          name: p.name,
          human: e.kind === "human",
          ...(sheet?.occupation && { occupation: sheet.occupation }),
          ...(p.background && { background: p.background }),
          temperament: p.temperament,
          goals: p.goals,
          skills: Object.fromEntries(
            Object.entries(sheet?.skills ?? {}).filter(([, v]) => v >= 50),
          ),
        },
      ];
    });
};

// ADR-0017 / #93 — gets each new campaign its scenario (library copy, or a
// quick prep in the background); the table hears when it lands.
const quickPrep = createQuickPrep({ model: cfg.prepModel });
// #105 — rehearsed characters play on the table's model: what play will meet.
const fullPrep = createFullPrep({ model: cfg.prepModel, rehearsalModel: cfg.agentModel });
const prep = createPrepCoordinator({
  library,
  store: scenarios,
  quickPrep,
  fullPrep,
  adapt: createAdapt({ model: cfg.prepModel }),
  announce: (campaign, text) => say(roomOf(campaign, "main"), SYSTEM, text),
  ownerOf: (campaign) => metaStore.get(campaign)?.ownerId ?? cfg.humanId,
  newId: () => randomUUID().slice(0, 8),
  now: () => new Date(),
  onError: (campaign, error) => reportError("prep-error", campaign, error),
});

// ADR-0020 #137 — books written for a player's shelf, in the background.
const writingJobs = new FileWritingJobStore(dataDir);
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

const runners = makeRunners({
  writeBook: (owner, seed, mode) => {
    bookWriter.start(owner, seed, mode);
    return mode === "full"
      ? "已开始完整写本，大约半小时到一小时。"
      : "已开始快速写本，几分钟就好。";
  },
  skillResolver,
  onTable: (campaign, referee) => void referees.set(campaign, referee),
  say,
  makeSubstrate: (campaign, speakers) => new WebSubstrate(hub, campaign, speakers),
  onAwaiting: (room, a: ActorId | undefined, check) => {
    hub.publish(room, {
      kind: "waiting",
      actors: a === undefined ? [] : [a],
      // Skill + mode only: the difficulty stays the DM's (players don't see DCs).
      ...(check && { check: { skill: check.skill, ...(check.mode && { mode: check.mode }) } }),
    });
  },
  humanSeat: { id: actorId(cfg.humanId), username: cfg.humanName },
  campaignStore,
  // The local player opened it → they own it (the owner capture ADR-0012 left
  // for provisioning); then send the lobby page to the new campaign.
  onCampaignCreated: (campaign, seed, choice, spoiler, room) => {
    // The lobby room's scene is the opener's player id.
    const opener = room.slice(room.indexOf("/") + 1);
    metaStore.set(campaign, {
      ownerId: opener,
      title: seed.premise,
      ...(spoiler && { spoiler: true }),
    });
    // The opener is seated (to 开卡, a player must be on the roster).
    rosterStore.set(campaign, [{ actorId: actorId(opener), kind: "human", approved: false }]);
    hub.publish(lobbyOf(opener), { kind: "goto", campaign, scene: "main" });
    // ADR-0017 — the campaign's scenario: a library 母本, or written now in the
    // background — if its system preps; otherwise the template spine (#130).
    if (ruleSystem(campaignStore.get(campaign)?.system).capabilities.prep)
      void prep.start(campaign, "libraryId" in choice ? choice : { seed, mode: choice.mode });
  },
  scenarios,
  // #130 — only a system that preps has a library, and only its own 母本.
  listLibrary: (system) =>
    ruleSystem(system).capabilities.prep
      ? library
          .list()
          .filter((e) => e.system === system)
          .map((e) => ({ id: e.id, title: e.title, premise: e.premise }))
      : [],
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
  resolveDraftTarget: (room) => {
    const session = cardSessions.get(room);
    if (!session) return undefined;
    const system =
      session.system ??
      (session.campaignId && campaignStore.get(session.campaignId)?.system) ??
      DEFAULT_SYSTEM;
    return { session, system };
  },
  bibleFor: (campaign) => campaignStore.get(campaign),
  onError: (where, error) => reportError("card-assistant-error", where, error),
});

const dispatcher = new Dispatcher({
  runConciergeQuery: runners.runConciergeQuery,
  runAidmQuery: runners.runAidmQuery,
  deleteSession: runners.deleteSession,
  cardSessionFor: (room) => cardSessions.get(room),
});

// ── control actions (ADR-0012 command lifecycle, Web controls per ADR-0014) ─
const resolveCampaign = (event: CommandEvent): CampaignId => campaignOf(event.channelId);
const systemFor = (event: CommandEvent) =>
  campaignStore.get(resolveCampaign(event))?.system ?? DEFAULT_SYSTEM;
const authority = createCampaignAuthority({ metaStore, rosterStore, resolveCampaign });

// The authoritative legality the verifier adjudicates against (#35): the bible's
// non-secret legality fields (NEVER secretTruth — ADR-0007) + owner exceptions.
const readLegality = (event: CommandEvent): CampaignLegality => {
  const campaign = resolveCampaign(event);
  const exceptions = exceptionStore.list(campaign);
  const bible = campaignStore.get(campaign);
  return bible === undefined ? { bespokeRules: {}, exceptions } : buildLegality(bible, exceptions);
};

// #107 — each command replies in its own room, however long it runs.
const replyScope = createReplyScope();
// #114 — the vault a command reads and writes is its invoker's.
const vault: CardVault = {
  list: () => vaultOf(replyScope.player()).list(),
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

/**
 * ADR-0020 #136 — a campaign opened from a book: the book's system and
 * setting, the opener owns it and is seated, and the chosen version is copied
 * in (the campaign keeps it). The bible stays until #138 retires it: the
 * table still reads its rule system and legality from there.
 */
const openFromBook = (owner: string, book: LibraryEntry): CampaignId => {
  const campaign = campaignId(randomUUID().slice(0, 8));
  campaignStore.set(
    campaign,
    genesisCampaign({
      premise: book.premise,
      tone: book.scenario.tone,
      desiredClimax: "按团本的结局",
      system: book.system,
      ...(book.setting.era !== undefined && { era: book.setting.era }),
      ...(book.setting.levelBand !== undefined && { levelBand: book.setting.levelBand }),
    }),
  );
  metaStore.set(campaign, { ownerId: owner, title: book.title });
  rosterStore.set(campaign, [{ actorId: actorId(owner), kind: "human", approved: false }]);
  void prep.start(campaign, { libraryId: book.id, version: book.version });
  return campaign;
};

const commandSet = createCommandSet({
  // #34 — open the player's card room, start the assistant, bind room→session.
  createCharacterCard: createCreateCharacterCardHandler({
    sessionTable: cardSessions,
    createThread: openCardRoom,
    resolveActor: (invokerId) => actorId(invokerId),
    resolveCampaign,
    startAssistant: cardAssistant.start,
    postOnboarding: sayAsync(CARD_ASSISTANT),
    // #84 — a CoC7 card is built in stages; the player rolls their own dice.
    chargenFor: (event) =>
      ruleSystem(systemFor(event)).capabilities.stagedChargen
        ? new Coc7Chargen(Math.random, "player")
        : undefined,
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
    readCard: (event) =>
      readCardUnderReview(event.threadId ?? event.channelId, {
        sessionFor: (room) => cardSessions.get(room),
        actorId: actorId(event.invokerId),
        fallbackArchetype: defaultArchetypeFor(systemFor(event)),
        fallbackSheet: defaultSheetFor(systemFor(event)),
      }),
    readLegality,
    soulStoreFor,
    cardWriter,
    rosterStore,
    notReady: (event) => {
      const missing = cardSessions
        .get(event.threadId ?? event.channelId)
        ?.chargen?.snapshot().missing;
      return missing?.length ? `还不能审卡：还差${missing.join("、")}。` : undefined;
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
    chargen: () => new Coc7Chargen(Math.random, "player"),
    startAssistant: (room) => cardAssistant.start(room),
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
    sheetFor: (event, archetype) => sheetForArchetype(systemFor(event), archetype),
    defaultArchetype: (event) => defaultArchetypeFor(systemFor(event)),
    verifierLlm: () => verifierLlm,
    reviser: aiReviser,
    // #82 — CoC7 seats are created by the staged LLM chargen; other systems
    // keep the preset + standard sheet.
    chargen: (event, actor, request) =>
      ruleSystem(systemFor(event)).capabilities.stagedChargen
        ? aiChargen({
            actorId: actor,
            legality: readLegality(event),
            ...(request !== undefined && { request }),
          })
        : undefined,
    soulStoreFor,
    cardWriter,
    rosterStore,
    reply,
  }),
  // #44 — inject the invoker's roll turn into the room's live AIDM inbox.
  check: createCheckHandler({
    sessionFor: (room) => checkSessions.get(room),
    resolveActor: (invokerId) => actorId(invokerId),
    reply,
    resolveSkill: async (event, text) => {
      const system = systemFor(event);
      const res = await skillResolver.resolve(system, text);
      return toSkillAnswer(res, () => refusalText(system, text, res));
    },
  }),
  roll: createRollHandler({ evaluator: bcdiceEvaluator, systemFor, post: sayAsync(DICE), reply }),
  // The table stops for everyone: the notice is the table's, not a private reply.
  pause: createPauseHandler({
    pause: (room) => pauseRegistry.pause(room),
    reply: (text) => sayAsync(SYSTEM)(replyScope.room(), text),
  }),
  setRoster: createSetRosterHandler({
    rosterStore,
    metaStore,
    resolveCampaign,
    resolveActor: (id) => actorId(id),
    reply,
  }),
  // #33 OPEN GATE — the only way an AIDM room starts.
  // #119 — try a failed prep again.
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
    open: openFromBook,
    goto: (campaign) => hub.publish(replyScope.room(), { kind: "goto", campaign, scene: "main" }),
    reply,
  }),
  rePrep: createRePrepHandler({
    resolveCampaign,
    isStarted: (event) => dispatcher.isActive(event.channelId),
    retry: (campaign, change) => prep.retry(campaign, change),
    reply,
  }),
  startGame: createStartGameHandler({
    rosterStore,
    resolveCampaign,
    spawnAidm: (room) => dispatcher.startAidm(room, aidmRouting(room)),
    reply,
    isStarted: (event) => dispatcher.isActive(event.channelId),
    scenarioNotReady: (event) => {
      const campaign = resolveCampaign(event);
      const st = scenarios.status(campaign);
      const blocked = prepBlocksStart(st);
      if (blocked !== undefined || st?.state !== "ready") return blocked;
      // #95 — tailor it to THIS table first (again if the table changed).
      const party = partyOf(campaign);
      if (st.adaptedFor?.join() === partyKey(party).join()) return undefined;
      void prep.adapt(campaign, party);
      return "开场前先按这桌的卡改编团本（几分钟），好了会在牌桌上说一声，再点开场。";
    },
  }),
});
const commandRouter = createCommandRouter(commandSet, authority);
// #119 — nothing survives a restart mid-prep: settle what was in flight.
prep.recover(campaignStore.list());

// ── serve ──────────────────────────────────────────────────────────────────
const server = await startWebServer(
  {
    hub,
    identity,
    humanFor: (campaign, player) => speakerFor(campaign, player),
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
          ? { campaign: route.campaign, role: "concierge", scene: route.scene }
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
    campaignState: (campaign, player) => {
      const bible = campaignStore.get(campaign);
      if (bible === undefined) return undefined;
      const meta = metaStore.get(campaign);
      const souls = soulStoreFor(campaign);
      return {
        id: campaign,
        title: meta?.title ?? campaign,
        system: bible.system,
        ...(scenarios.status(campaign) && { prep: scenarios.status(campaign)! }),
        spoiler: meta?.spoiler === true,
        me: player,
        isOwner: meta?.ownerId === player,
        seated: (rosterStore.get(campaign) ?? []).some((e) => e.actorId === player),
        started: dispatcher.isActive(roomOf(campaign, "main")),
        paused: pauseRegistry.isHeld(roomOf(campaign, "main")),
        scenes: scenesFor(campaign, player),
        roster: (rosterStore.get(campaign) ?? []).map((e) => ({
          actorId: e.actorId,
          name:
            souls.load(e.actorId)?.personaCore.name ??
            (e.kind === "human" ? playerName(e.actorId) : e.actorId),
          kind: e.kind === "ai" ? "ai" : "human",
          approved: e.approved,
        })),
        exceptions: exceptionStore.list(campaign),
      };
    },
    // #100 — blindbox by default: only an owner who chose spoilers sees it.
    scenarioView: (campaign, player) => {
      const scenario = scenarios.scenario(campaign);
      if (!scenario) return undefined;
      const meta = metaStore.get(campaign);
      if (meta?.ownerId !== player || !meta.spoiler) return "blind";
      const st = scenarios.status(campaign);
      const report = st?.state === "ready" ? library.get(st.from, st.version)?.report : undefined;
      return {
        scenario,
        ledger: scenarios.ledger(campaign) ?? EMPTY_LEDGER,
        ...(report && { report }),
      };
    },
    listCards: (player) =>
      vaultOf(player)
        .list()
        .map((c): VaultCardView => ({
          id: c.id,
          system: c.system,
          createdAt: c.createdAt,
          ...(c.origin !== undefined && { origin: c.origin }),
          persona: c.soul.personaCore,
          sheet: c.sheet,
        })),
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
      campaignStore
        .list()
        .filter(
          (id) =>
            metaStore.get(id)?.ownerId === player ||
            (rosterStore.get(id) ?? []).some((e) => e.actorId === actorId(player)),
        )
        .map((id) => ({ id, title: metaStore.get(id)?.title ?? id })),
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
    listShelf: (player) =>
      library.list(player).map((b): ShelfBookView => ({
        id: b.id,
        title: b.title,
        premise: b.premise,
        system: b.system,
        systemLabel: ruleSystem(b.system).shortLabel,
        version: b.version,
        updatedAt: b.updatedAt,
        visibility: b.visibility,
        mine: b.ownerId === player,
      })),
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
