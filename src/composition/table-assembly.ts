import type { ActorId, CampaignId, SceneId } from "../domain/ids.js";
import { actorId } from "../domain/ids.js";
import type { Soul } from "../domain/soul.js";
import type { CampaignHouseRule, RuleSystem } from "../domain/campaign.js";
import type { DicePort } from "../ports/dice.js";
import type { CardStore } from "../ports/card-store.js";
import type { NpcPort } from "../ports/npc.js";
import type { TraceSink } from "../ports/trace-sink.js";
import type { RosterStore } from "../ports/roster-store.js";
import type { SoulStore } from "../ports/soul-store.js";
import type { Speaker } from "../domain/post.js";
import type { CheckCall } from "../domain/agent.js";
import type { SubstratePort } from "../ports/substrate.js";
import { AgentNpc } from "../adapters/agent-sdk/agent-npc.js";
import type { NpcRequest } from "../adapters/agent-sdk/npc-prompt.js";
import { npcGenerate } from "../adapters/agent-sdk/sdk-runner.js";
import { messageToTraceEvents } from "../adapters/agent-sdk/trace-tap.js";
import {
  withTimeoutRetry,
  realClock,
  type Clock,
  type TimeoutRetryOptions,
} from "../adapters/agent-sdk/timeout-npc.js";
import { buildDmSystemPrompt } from "../adapters/agent-sdk/dm-prompt.js";
import { Referee, type RollChoice } from "../engine/referee.js";
import type { ResourceStore } from "../ports/resource-store.js";
import { createHouseMechanics, type BoundHouseTool } from "../runtime/house-mechanics.js";

/** ADR-0022 #140 — the choice a roll waits on, as the page shows it. */
export type PendingChoice = Pick<RollChoice, "rule" | "take" | "decline">;
import { mapRoster } from "../engine/roster.js";
import { assembleAidmCast, buildNpcPersona } from "../runtime/aidm-cast.js";
import { PushInbox } from "../runtime/push-inbox.js";
import { npcTier, type Scenario } from "../domain/scenario.js";
import {
  EMPTY_LEDGER,
  npcActorBrief,
  scenarioBrief,
  type ContestJudge,
} from "../domain/scenario-ledger.js";
import type { CampaignScenarioStore } from "../ports/scenario-store.js";
import {
  createScenarioMcpServer,
  scenarioBeat,
  scenarioContest,
  type ScenarioMcpServer,
} from "../adapters/agent-sdk/scenario-mcp.js";
import { createScenarioCast, type ScenarioCast } from "../runtime/scenario-cast.js";
import { ruleSystem } from "../rules/index.js";
import type { Dreamer, RecollectionStore } from "../ports/dreamer.js";
import {
  autoDream,
  makeDreams,
  type AutoDream,
  type DreamCastMember,
  type DreamOutcome,
  type Dreams,
} from "../runtime/dreaming.js";

/**
 * table-assembly.ts — the ONE recipe for opening a table (arch-C1).
 *
 * 「开一张牌桌」— trace taps, per-teammate NPC agents, bot-pool substrate,
 * Referee, DM prompt — used to be inlined in `runAidmQuery`'s closure and
 * re-copied (with drift) into every live script. Wiring bugs (the whole
 * #50–#57 class) had to be fixed in four places; the assembly itself had no
 * test entry point. This module owns the recipe: callers (the production
 * runner and the live scripts) feed stores + pool + config and get back an
 * assembled table; what remains outside is genuinely caller-specific — the
 * `query()` driver, channel provisioning, step-traces.
 *
 * The assembly is deterministic composition (no `query()` call, no wall
 * clock) — with fake ports it is unit-testable, which is the point: the
 * test surface finally covers the wiring itself.
 *
 * It also ABSORBS the scripts' roll-when-pending wrapper: production
 * `AgentNpc` only speaks/passes, so on the old runner path an NPC facing a
 * `call_check` could never emit its `roll` turn — the check loop worked in
 * diagnostics (each script hand-wrapped the port) and was broken in
 * production. The wrapper now lives HERE, on every assembled table.
 */

/** The human seat at the table, or "none" for an all-AI diagnostic table. */
export type HumanSeat =
  | {
      readonly id?: ActorId;
      readonly username?: string;
    }
  | "none";

export interface TableDeps {
  /** The scene this table plays in. */
  readonly scene: SceneId;
  readonly campaign: CampaignId;

  // ── cast source ──────────────────────────────────────────────────────────
  readonly rosterStore: RosterStore;
  readonly soulStore: SoulStore;
  /** Defaults to the production human seat (`player`). Pass "none" for an
   *  all-AI table (diagnostic scripts). */
  readonly humanSeat?: HumanSeat;

  // ── substrate ────────────────────────────────────────────────────────────
  /** Where the table's posts surface, given who can speak (DM + cast). */
  readonly makeSubstrate: (speakers: readonly Speaker[]) => SubstratePort;
  /** The human inbox's "now waiting on X / no longer" signal (ADR-0014), with
   *  the check X has pending (if any) — the page shows it as a roll card — or
   *  (#140) the choice X's roll waits on. */
  readonly onAwaiting?: (
    actor: ActorId | undefined,
    scene: SceneId,
    check?: CheckCall,
    choice?: PendingChoice,
  ) => void;
  /** #149 — a player who rolls automatically: once the table waits on their
   *  check, it is rolled straight away (no extra dice). A choice their roll
   *  waits on still waits for them. */
  readonly autoRoll?: (actor: ActorId) => boolean;

  // ── mechanics + scenario ─────────────────────────────────────────────────
  /** The campaign's mechanical judge (#44). Absent → rolls stay passes. */
  readonly dice?: DicePort;
  /** Read-only sheets for the DM's `read_card` (ADR-0001/0002). Another line
   *  only the scripts used to wire — production `read_card` always came back
   *  empty. Absent → the tool reports no card. */
  readonly cards?: CardStore;
  /** The campaign's rule system (the DM's dice language; everyone's words,
   *  #134). Absent: the default system. */
  readonly system?: RuleSystem;
  /** ADR-0022 #147 — the campaign's enabled 村规: into the DM's prompt and
   *  every agent-played character's (teammates and key characters). */
  readonly houseRules?: readonly CampaignHouseRule[];
  /** ADR-0022 #140 — where the campaign keeps what each character holds under
   *  its 机制村规. With one enabled, the table gets its DM tools and its
   *  after-roll choice; absent, the 机制村规 do nothing beyond their text. */
  readonly resources?: ResourceStore;
  /** ADR-0017 #94 — the campaign's scenario: the DM's brief. Production
   *  always has one (ADR-0020); a diagnostic engine-only table may not, and
   *  then has no brief and no scenario tools. */
  readonly scenario?: Scenario;
  /** Where the scenario and its ledger live. With a scenario, the table builds
   *  the DM's scenario tools and the key characters' agents (ADR-0018). */
  readonly scenarioStore?: CampaignScenarioStore;

  // ── NPC agents ───────────────────────────────────────────────────────────
  /** One NPC generation turn (DI seam). Defaults to the live Agent-SDK
   *  {@link npcGenerate}; tests/scripts may stub. */
  readonly generate?: (
    req: NpcRequest,
    onMessage?: (message: unknown) => void,
    signal?: AbortSignal,
  ) => Promise<string>;
  /** #53 timeout/retry guard config. Absent → unguarded generate. */
  readonly npcTimeout?: TimeoutRetryOptions;
  /** Injected clock for the guard (tests). Defaults to the wall clock. */
  readonly clock?: Clock;

  // ── memory (ADR-0023) ────────────────────────────────────────────────────
  /** #152 — where each character's recollection is kept. With it, a turn
   *  carries the character's recollection and only the record after it. */
  readonly recollections?: RecollectionStore;
  /** #152 — who digests the record into recollections. With a store, the
   *  table gets `dreams`. */
  readonly dreamer?: Dreamer;
  /** #152 — fewer new witnessed posts than this → no dream (default 1). */
  readonly dreamMinNew?: number;
  /** #153 — dream on their own: when the table is quiet for `idleMs`, or a
   *  character has `hardCap` undreamt posts. Absent → only when asked. */
  readonly autoDream?: { readonly idleMs: number; readonly hardCap: number };
  /** ADR-0023 #157 — someone died, by the engine's judgement of 体力. */
  readonly onDeath?: (actor: ActorId) => void;
  /** #159 — the ending is reached and dreamt over (write the campaign back). */
  readonly afterEnding?: () => void;
  /** #153 — what automatic dreams came to (logging). */
  readonly onDreams?: (outcomes: readonly DreamOutcome[]) => void;

  // ── observability ────────────────────────────────────────────────────────
  /** Trace sink + runId: every agent's stream (DM via `observe`, each NPC by
   *  its real name) records here. Absent → no tracing. */
  readonly traceSink?: TraceSink;
  readonly runId?: string;

  readonly onError?: (where: string, error: unknown) => void;
}

export interface AssembledTable {
  readonly referee: Referee;
  readonly substrate: SubstratePort;
  readonly inbox: PushInbox;
  readonly aidmId: ActorId;
  /** The human seat's actor id; undefined on an all-AI table. */
  readonly humanId: ActorId | undefined;
  /** The bound AI teammate souls (empty → the AIDM opened solo, flagged). */
  readonly teammates: readonly Soul[];
  /** Per-actor NpcPort seam (#51 — one port per teammate, never shared). */
  readonly npcFor: (actor: ActorId) => NpcPort | undefined;
  readonly degraded: boolean;
  /** The DM system prompt for this table (brief + cast names + system). */
  readonly systemPrompt: string;
  /** Trace tap factory (`observe("aidm")` for the DM stream); undefined when
   *  no sink was supplied. */
  readonly observe?: (agent: string) => (message: unknown) => void;
  /** ADR-0022 #140 — the DM tools the enabled 机制村规 add (none: empty). */
  readonly houseTools: readonly BoundHouseTool[];
  /** With a scenario: the DM's scenario tools, its beat counter, and the key
   *  characters on and off stage (ADR-0017/0018). */
  readonly scenario?: {
    readonly server: ScenarioMcpServer;
    readonly onNarrate: () => string | undefined;
    /** #145 — rates a social contest by the evidence found. */
    readonly contest: ContestJudge;
    readonly cast: ScenarioCast;
  };
  /** ADR-0023 #152 — the agent-played characters' dreams (with a store and
   *  a dreamer). */
  readonly dreams?: Dreams;
  /** #153 — the table is gone: stop dreaming on its own. */
  readonly stopDreaming: () => void;
}

export function assembleTable(deps: TableDeps): AssembledTable {
  const onError = deps.onError ?? (() => {});
  // #134 — the campaign's system: its own id, its words.
  const rules = ruleSystem(deps.system);
  const aidm = actorId("aidm");
  const seat = deps.humanSeat ?? {};
  // The human seat's engine id MUST be the roster's actorId — the `/check`
  // handler resolves the invoker to that id, so a made-up "player" id splits
  // the identity and strands the DM's pending check (#46 live bug: 「你当前
  // 没有待掷的检定」while a check sat registered under "player").
  const rosterHumanEntry =
    seat !== "none"
      ? (deps.rosterStore.get(deps.campaign) ?? []).find((e) => e.kind === "human")
      : undefined;
  const humanId =
    seat === "none" ? undefined : (seat.id ?? rosterHumanEntry?.actorId ?? actorId("player"));
  // #115 — every human on the roster sits at the table (the first stays
  // `humanId`, for callers that only know one).
  const humanIds: ActorId[] =
    seat === "none"
      ? []
      : [
          ...new Set([
            ...(humanId !== undefined ? [humanId] : []),
            ...(deps.rosterStore.get(deps.campaign) ?? [])
              .filter((e) => e.kind === "human")
              .map((e) => e.actorId),
          ]),
        ];
  const humanName = (id: ActorId) =>
    deps.soulStore.load(id)?.personaCore.name ??
    (id === humanId ? (seat !== "none" && seat.username) || "玩家" : id);

  // Observability: one tap per agent into the shared sink.
  const sink = deps.traceSink;
  const runId = deps.runId ?? "table";
  const observe = sink
    ? (agent: string) =>
        (message: unknown): void => {
          for (const ev of messageToTraceEvents(agent, runId, message)) sink.record(ev);
        }
    : undefined;

  // One NpcPort per teammate (#51 修共脑), traced under its REAL name, guarded
  // by the #53 timeout decorator, and — the absorbed script wrapper — emitting
  // `roll` whenever the DM has a check pending on it (without this, production
  // NPCs could never resolve a call_check).
  const hold: { ref?: Referee } = {};
  const generate = deps.generate ?? npcGenerate;
  // Who is who, by name — the scene an NPC reads is 「赵铁：……」, not ids.
  // Filled from the speakers below, and as key characters come on stage.
  const names = new Map<string, string>();
  const nameOf = (id: string) => names.get(id) ?? id;
  const guardedFor = (label: string) => {
    const base = (p: NpcRequest, signal?: AbortSignal) =>
      generate(p, observe ? observe(label) : undefined, signal);
    return deps.npcTimeout
      ? withTimeoutRetry(base, deps.npcTimeout, deps.clock ?? realClock)
      : base;
  };
  // ADR-0023 #152 — the teammates who dream (key characters are read from the
  // scenario when a dream starts).
  const dreamingTeammates: DreamCastMember[] = [];
  const makeNpc = ({ soul }: { soul: Soul; persona: string }): NpcPort => {
    // #156 — read fresh every turn: dreams may change who they are mid-campaign.
    const now = () => deps.soulStore.load(soul.id) ?? soul;
    dreamingTeammates.push({
      actor: soul.id,
      name: soul.personaCore.name,
      kind: "investigator",
      persona: () => buildNpcPersona(now()),
      core: {
        get: () => now().personaCore,
        set: (personaCore) => deps.soulStore.save({ ...now(), personaCore }),
      },
    });
    const generate = guardedFor(`npc:${soul.personaCore.name}`);
    const agent = () =>
      new AgentNpc({
        persona: buildNpcPersona(now()),
        kind: "investigator",
        system: rules.id,
        ...(deps.houseRules && { houseRules: deps.houseRules }),
        nameOf,
        generate,
      });
    return {
      takeTurn: async (ctx) =>
        hold.ref?.pendingCheckFor(ctx.actorId) !== undefined
          ? { kind: "roll" }
          : agent().takeTurn(ctx),
      // #140 — what its roll waits on (a 暂存的大成功), the agent decides.
      choose: (ctx, question) => agent().choose(ctx, question),
    };
  };

  const cast = assembleAidmCast({
    rosterStore: deps.rosterStore,
    soulStore: deps.soulStore,
    campaign: deps.campaign,
    humanId: humanId ?? actorId("player"),
    ...(seat !== "none" && seat.username !== undefined && { humanUsername: seat.username }),
    ...(humanIds.length > 0 && {
      humans: humanIds.map((id) => ({ actorId: id, name: humanName(id) })),
    }),
    makeNpc,
  });
  if (cast.degraded) {
    onError(`table:${deps.scene}`, new Error("no bound AI teammate — AIDM opening solo"));
  }

  // On an all-AI table the human speaker is simply unused; what matters is
  // presentActors below (the nominate round never points at an absent human).
  const speakers: Speaker[] = [{ actorId: aidm, name: "地下城主", kind: "dm" }, ...cast.personas];
  for (const sp of speakers) names.set(sp.actorId, sp.name);
  const inner = deps.makeSubstrate(speakers);
  // #153 — set once the dreams exist (below); every post restarts its wait.
  let auto: AutoDream | undefined;
  const substrate: SubstratePort = {
    emit: async (post) => {
      await inner.emit(post);
      auto?.onPost();
    },
    addSpeaker: (sp) => {
      names.set(sp.actorId, sp.name);
      inner.addSpeaker?.(sp);
    },
    ...(inner.presence && { presence: (scene, guests) => inner.presence!(scene, guests) }),
  };

  const onAwaiting = deps.onAwaiting;
  const autoRoll = deps.autoRoll;
  const inbox = new PushInbox(
    (onAwaiting || autoRoll) &&
      ((a, scene) => {
        if (a === undefined) return onAwaiting?.(a, scene);
        const check = hold.ref?.pendingCheckFor(a);
        const choice = hold.ref?.pendingChoiceFor(a);
        onAwaiting?.(a, scene, check, choice);
        // The poll starts waiting right after this signal: roll once it does.
        if (check && !choice && autoRoll?.(a))
          queueMicrotask(() => inbox.deliverTurn({ kind: "roll" }, a));
      }),
  );

  // ADR-0022 #140 — the enabled 机制村规, bound to this table: their tools
  // target the characters at it; offers read the roller's card.
  const seated = new Set<string>([...humanIds, ...cast.teammates.map((t) => t.id)]);
  const mechanics = deps.resources
    ? createHouseMechanics({
        campaign: deps.campaign,
        system: rules.id,
        houseRules: deps.houseRules,
        resources: deps.resources,
        sheetOf: (a) => deps.cards?.read(a),
        nameOf: (a) => (seated.has(a) ? nameOf(a) : undefined),
      })
    : undefined;

  // #57 协商通道内核: a teammate's prose that names another present actor queues
  // a directed instruction for them. Built from the cast's REAL names — another
  // recipe line the production runner never had (only the scripts wired it).
  const nameToId: ReadonlyArray<readonly [string, ActorId]> = cast.teammates.map((t) => [
    t.personaCore.name,
    t.id,
  ]);
  const mentionsOf = (prose: string, speaker: ActorId): ActorId[] => {
    const hits = new Set<ActorId>();
    for (const [name, id] of nameToId) if (id !== speaker && prose.includes(name)) hits.add(id);
    return [...hits];
  };

  // ADR-0018 — the scenario's key characters, each their own agent, made on
  // first use; their persona (the actor's card) is read fresh every turn.
  const store = deps.scenarioStore;
  const scenarioCast =
    deps.scenario && store
      ? createScenarioCast({
          scenario: () => store.scenario(deps.campaign),
          ledger: () => store.ledger(deps.campaign) ?? EMPTY_LEDGER,
          stage: {
            summon: (scene, actor) => hold.ref!.summon(scene, actor),
            dismiss: (actor) => hold.ref!.dismiss(actor),
            guestsIn: (scene) => hold.ref!.guestsIn(scene),
          },
          substrate,
          makeActor: (label, persona) => {
            const g = guardedFor(label);
            return {
              takeTurn: async (ctx) => {
                const p = persona();
                return p === undefined
                  ? { kind: "pass" }
                  : new AgentNpc({
                      persona: p,
                      kind: "character",
                      system: rules.id,
                      ...(deps.houseRules && { houseRules: deps.houseRules }),
                      nameOf,
                      generate: g,
                    }).takeTurn(ctx);
              },
            };
          },
        })
      : undefined;

  const referee = new Referee({
    aidmId: aidm,
    substrate,
    humanInbox: inbox,
    roster: mapRoster(cast.rosterKinds),
    npcFor: (a) => cast.npcFor(a) ?? scenarioCast?.npcFor(a),
    mentionsOf,
    // #52 — the round roster `nominate` covers.
    presentActors: [...humanIds, ...cast.teammates.map((t) => t.id)],
    ...(deps.dice !== undefined && { dice: deps.dice }),
    ...(deps.cards !== undefined && { cards: deps.cards }),
    ...(mechanics && { afterRoll: (a, check, result) => mechanics.afterRoll(a, check, result) }),
    ...(deps.recollections && {
      recollectionOf: (a: ActorId) => deps.recollections!.load(deps.campaign, a),
    }),
    // ADR-0023 #157 — 体力 and death: the engine keeps them by the system's rules.
    ...(rules.vitals && deps.cards && { vitals: rules.vitals }),
    onDeath: (a: ActorId) => {
      // #158 — a teammate who dies: a last dream, then sealed (never deleted).
      if (dreamingTeammates.some((m) => m.actor === a))
        void dreams?.seal(a).catch((e) => onError(`seal:${a}`, e));
      deps.onDeath?.(a);
    },
  });
  hold.ref = referee;

  // ADR-0023 #152 — dreaming: teammates, and the scenario's key characters
  // (a dead one has no card, so does not dream).
  const dreams =
    deps.recollections && deps.dreamer
      ? makeDreams({
          campaign: deps.campaign,
          record: referee,
          store: deps.recollections,
          dreamer: deps.dreamer,
          nameOf,
          ...(deps.dreamMinNew !== undefined && { minNew: deps.dreamMinNew }),
          cast: () => {
            const s = store?.scenario(deps.campaign);
            const keys: DreamCastMember[] = (s?.npcs ?? [])
              .filter((n) => npcTier(s!, n) === "key")
              .map((n) => ({
                actor: actorId(n.id),
                name: n.name,
                kind: "character" as const,
                persona: () => {
                  const now = store?.scenario(deps.campaign);
                  return (
                    now && npcActorBrief(now, n.id, store!.ledger(deps.campaign) ?? EMPTY_LEDGER)
                  );
                },
              }));
            return [...dreamingTeammates, ...keys];
          },
        })
      : undefined;
  if (dreams && deps.autoDream) {
    const clock = deps.clock ?? realClock;
    auto = autoDream(dreams, {
      ...deps.autoDream,
      delay: (ms) => clock.delay(ms),
      ...(deps.onDreams && { onOutcomes: deps.onDreams }),
    });
  }

  // ADR-0017 #94 — the brief is the scenario's.
  const campaignBrief = deps.scenario
    ? scenarioBrief(deps.scenario, rules.vocabulary)
    : `战役 ${deps.campaign}：没有团本。`;
  const teammateNames = cast.teammates.map((t) => t.personaCore.name).join("、");
  const opening =
    cast.teammates.length > 0
      ? humanId !== undefined
        ? `在主线频道开场，承接玩家与队友 ${teammateNames} 的行动。`
        : `在主线频道开场，这桌全员为 AI ${rules.vocabulary.character}（${teammateNames}），逐个点名推进。`
      : "在主线频道开场，承接玩家的行动（暂无 AI 队友，独自开场）。";
  const systemPrompt = buildDmSystemPrompt({
    brief: `${campaignBrief}\n\n${opening}`,
    sceneId: deps.scene,
    cast: [
      ...cast.teammates.map((t) => ({
        actorId: t.id,
        role: "npc" as const,
        name: t.personaCore.name,
      })),
      ...humanIds.map((id) => ({ actorId: id, role: "human" as const, name: humanName(id) })),
    ],
    ...(deps.system && { system: deps.system }),
    ...(deps.houseRules && { houseRules: deps.houseRules }),
  });

  return {
    referee,
    substrate,
    inbox,
    aidmId: aidm,
    humanId,
    teammates: cast.teammates,
    npcFor: cast.npcFor,
    degraded: cast.degraded,
    systemPrompt,
    houseTools: mechanics?.tools ?? [],
    ...(observe && { observe }),
    ...(dreams && { dreams }),
    stopDreaming: () => auto?.stop(),
    ...(scenarioCast &&
      store && {
        scenario: {
          server: createScenarioMcpServer(store, deps.campaign, scenarioCast, {
            // #154 — 结团: everyone dreams the campaign down, in the background.
            // #159 — then what they kept goes back onto their cards.
            onEnding: () =>
              void (dreams ? dreams.dreamAll({ ending: true }) : Promise.resolve([]))
                .then((o) => {
                  if (o.length > 0) deps.onDreams?.(o);
                  deps.afterEnding?.();
                })
                .catch((e) => onError(`dream:${deps.scene}`, e)),
          }),
          onNarrate: scenarioBeat(store, deps.campaign),
          contest: scenarioContest(store, deps.campaign),
          cast: scenarioCast,
        },
      }),
  };
}
