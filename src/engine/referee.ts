import { actorId as brandActor, type ActorId, type SceneId } from "../domain/ids.js";
import type { Post, ThrownDice } from "../domain/post.js";
import type { Recollection } from "../domain/recollection.js";
import { STATUS_LABEL, type Vitals } from "../domain/vitals.js";
import type { VitalsModule } from "../rules/types.js";
import type { TurnContext, CheckCall, CheckMode } from "../domain/agent.js";
import type { SubstratePort } from "../ports/substrate.js";
import type { NpcPort } from "../ports/npc.js";
import type { HumanInboxPort } from "../ports/human-inbox.js";
import type { DicePort, RollRequest, RollResult } from "../ports/dice.js";
import type { CardStore, CharacterSheet } from "../ports/card-store.js";
import { SceneBook, type WitnessedEntry } from "./scenes.js";
import type { Roster, ActorKind } from "./roster.js";
import type { ControllerRegistry } from "./controller.js";
import { pauseFrom, type PauseState } from "./pacing.js";

/** True when prose is empty or only whitespace — nothing worth posting (#51). */
function isBlank(prose: string): boolean {
  return prose.trim().length === 0;
}

/** Stable key for a player's check intent (#54): one entry per actor+skill. */
function intentKey(actor: ActorId, skill: string): string {
  return `${actor}::${skill}`;
}

/**
 * Referee — the engine's shared state + the tool handlers the DM/NPC agents
 * call (ADR-0009). The control flow is half-inverted: the DM is a self-driving
 * Agent-SDK loop that calls these tools to push the table; the engine no longer
 * directs a beat, it only referees the invariants (visibility / sole-writer /
 * pacing) and, on `nominate`, pulls up the one actor named — the NPCs are
 * driven by the engine, not by the DM.
 *
 * Purity (checked by test/layering.test.ts): this module lives under the engine and therefore imports
 * only ports + pure kernels — never the Agent SDK or a concrete substrate. The
 * MCP wrapping lives in the agent-sdk adapter layer, one ring out.
 */
export interface RefereeDeps {
  /** The AIDM — the sole narrator and authoritative-state writer (ADR-0002). */
  readonly aidmId: ActorId;
  /** Where narrated/spoken posts surface (the Web substrate; in-memory in tests). */
  readonly substrate: SubstratePort;
  /** Initial scene membership (sceneId → actor ids); the AIDM grows/shrinks it. */
  readonly scenes?: Record<string, readonly string[]>;
  /**
   * Resolves the NpcPort that drives a given actor (#51 修共脑 Bug1). Each AI
   * teammate is its OWN agent — its own persona, its own horizon — so the engine
   * looks the port up per actor instead of holding one shared `npc`. Returns
   * undefined when the actor has no agent backing (→ the slot passes). This seam
   * is what locks "绝不共脑": two teammates can never collapse onto one brain.
   */
  readonly npcFor?: (actor: ActorId) => NpcPort | undefined;
  /** Inbound side for awaited humans; `undefined` poll = silence (ADR-0003). */
  readonly humanInbox?: HumanInboxPort;
  /** Who is human vs AI (ADR-0003). Unknown actors default to AI. */
  readonly roster?: Roster;
  /**
   * The non-DM actors at the table this session (#52). `nominate` resets each
   * round's `remaining` to this set, so the round invariants (only nominate a
   * present actor, full coverage before a new round) have an authoritative roster
   * to check against. When omitted, the round roster falls back to scene
   * membership. The AIDM is never included.
   */
  readonly presentActors?: readonly ActorId[];
  /** Soul→controller bindings (ADR-0006); supersedes `roster` and adds `inert`. */
  readonly controllers?: ControllerRegistry;
  /** The dice/judge authority — resolves called checks (ADR-0001 修订, v1 = NativeDice). */
  readonly dice?: DicePort;
  /**
   * Resolve which present actors a piece of prose @-mentions (#57 协商通道). When
   * an actor's post mentions a teammate, the engine queues that post as a directed
   * `<extraInstruction>` for the teammate (injected when it is next nominated),
   * while the post itself stays in the shared record (方案 R). Returns the
   * mentioned actors (excluding the speaker). Omit → no coordination channel.
   */
  readonly mentionsOf?: (prose: string, speaker: ActorId) => readonly ActorId[];
  /** Read-only mechanical sheets — the DM reads via `read_card` (ADR-0001/0002). */
  readonly cards?: CardStore;
  /**
   * ADR-0022 #140 — the table's 机制村规, after a roll: a choice its roller
   * may make before the DM hears the result (spend a 暂存的大成功 for one step
   * up), or undefined for none. Absent → every roll goes straight to the DM.
   */
  readonly afterRoll?: (
    actor: ActorId,
    check: RollRequest,
    result: RollResult,
  ) => RollChoice | undefined;
  /**
   * ADR-0023 #152 — what a character remembers (dreamt from what it witnessed).
   * When it has a recollection, its turn carries it and the raw record starts
   * at the recollection's cursor — the rest is already digested. Absent → the
   * whole witnessed record, as before.
   */
  readonly recollectionOf?: (actor: ActorId) => Recollection | undefined;
  /**
   * ADR-0023 #157 — the campaign's 体力 rules. With them (and `cards`), the
   * engine keeps each character's HP and judges wounds and death; absent, the
   * DM narrates hurt.
   */
  readonly vitals?: VitalsModule;
  /** #157 — someone died (the engine's judgement): the table hears of it. */
  readonly onDeath?: (actor: ActorId) => void;
}

/**
 * ADR-0022 #140 — a choice put to a roller once their roll is made. The result
 * waits at the roller: a human answers on the page (a `choose` turn), an AI
 * teammate's agent is asked (its port's `choose`); only the result they settle
 * on reaches the DM.
 */
export interface RollChoice {
  /** The 村规 it comes from (「暂存的大成功」). */
  readonly rule: string;
  /** The take button (「用掉它：失败 → 成功」) and the other (「不用」). */
  readonly take: string;
  readonly decline: string;
  /** The question in a sentence, for an agent. */
  readonly question: string;
  /** The roll if taken. */
  readonly result: RollResult;
  /** The line the table sees when it is taken. */
  readonly note: string;
  /** Taking it: pay what it costs (the rule's resources). */
  commit(): void;
}

/** One actor's slot in a beat: they acted, passed, or (a human) went silent. */
type SlotResult =
  | { readonly kind: "acted"; readonly post: Post }
  | { readonly kind: "passed" }
  | { readonly kind: "silent" };

/** Observable authoritative pacing transitions of an awaited round (ADR-0003). */
export type AwaitEvent =
  | { readonly kind: "barrier-opened"; readonly waiting: readonly ActorId[] }
  | { readonly kind: "actor-acted"; readonly actorId: ActorId }
  | { readonly kind: "actor-passed"; readonly actorId: ActorId }
  | { readonly kind: "actor-gated"; readonly actorId: ActorId }
  | { readonly kind: "actor-inert"; readonly actorId: ActorId }
  | { readonly kind: "actor-silent"; readonly actorId: ActorId }
  | { readonly kind: "barrier-released" }
  | { readonly kind: "beat-held" }
  | {
      readonly kind: "check-called";
      readonly actorId: ActorId;
      readonly skill: string;
      readonly difficulty?: string;
    }
  | {
      readonly kind: "check-resolved";
      readonly actorId: ActorId;
      readonly skill: string;
      readonly total: number;
      readonly success: boolean;
      readonly detail: string;
      /** #157 — what it did to them (a dying 体质 check). */
      readonly effect?: string;
    }
  /** #150 — a plain roll the DM asked for (`call_roll`), rolled. */
  | {
      readonly kind: "dice-rolled";
      readonly actorId: ActorId;
      readonly for: string;
      readonly total: number;
      readonly detail: string;
      /** #157 — what it did (damage landed on its target). */
      readonly effect?: string;
    };

/**
 * The result of one `nominate` call (#52, 串行点名). Every variant carries the
 * round's remaining (not-yet-nominated) actors so the DM always knows who is
 * left this round — and, except when held/rejected, the nominated actor's actual
 * this-beat result, so the DM SEES what happened (修 Bug2「失明」) and can decide
 * whether to 喊检定 / how to point next.
 */
export type NominateResult =
  /** Nomination refused by the round invariant (点重复 / 点不在场). State unchanged. */
  | {
      readonly kind: "rejected";
      readonly reason: string;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    }
  /** A silent human (真人无限期等 = 暂停/存档). The slot stays open for resume. */
  | {
      readonly kind: "held";
      readonly actor: ActorId;
      readonly pause: PauseState;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    }
  /** The actor contributed prose. */
  | {
      readonly kind: "acted";
      readonly actor: ActorId;
      readonly prose: string;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    }
  /** The actor passed (explicit pass / wake-gated / blank / agent had nothing). */
  | {
      readonly kind: "passed";
      readonly actor: ActorId;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    }
  /** #150 — the actor rolled the plain dice the AIDM asked for. */
  | {
      readonly kind: "rolled";
      readonly actor: ActorId;
      readonly for: string;
      readonly total: number;
      readonly detail: string;
      readonly effect?: string;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    }
  /** The actor rolled a check the AIDM had called; the dice authority resolved it. */
  | {
      readonly kind: "checked";
      readonly actor: ActorId;
      readonly skill: string;
      readonly total: number;
      readonly success: boolean;
      readonly detail: string;
      readonly effect?: string;
      readonly remaining: readonly ActorId[];
      readonly dmText: string;
    };

/** A {@link NominateResult} variant before the engine renders its `dmText`. */
type NominateOutcome = NominateResult extends infer T
  ? T extends { dmText: string }
    ? Omit<T, "dmText">
    : never
  : never;

/**
 * A fully serializable snapshot of a Referee's playable state at one beat.
 *
 * ADR-0003: an indefinite hold IS the pause/save state. This object captures
 * everything needed to rebuild a Referee that can continue from the same beat
 * after a process restart. It is intentionally a plain record — no methods,
 * JSON-round-trippable, storable as a campaign's pause document (ADR-0021).
 *
 * Fields captured:
 * - `aidmId`         — the configured AIDM actor (informational; restore callers
 *                      pass it back via `RefereeDeps`).
 * - `sceneMembership`— every scene → member list (visibility state).
 * - `sceneLog`       — the full ordered post log (the omniscient record), each
 *                      post with who witnessed it (#151; absent in older
 *                      snapshots → the restored members count as witnesses).
 * - `pendingChecks`  — checks the DM called but no one has rolled yet.
 * - `pauseState`     — the last barrier hold state (null when not paused).
 *
 * A snapshot from before ADR-0020 also carries the plot spine's `cursor` and
 * `clocks`; `restore` simply doesn't read them.
 */
export interface RefereeSnapshot {
  readonly aidmId: ActorId;
  readonly sceneMembership: Record<string, readonly ActorId[]>;
  readonly sceneLog: readonly WitnessedPost[];
  readonly pendingChecks: readonly CheckCall[];
  readonly pauseState: PauseState | null;
  /** #157 — the hurt (anyone not listed is at full HP). */
  readonly vitals?: Readonly<Record<string, Vitals>>;
}

/** A post as saved in a snapshot: with who witnessed it (#151). */
export type WitnessedPost = Post & { readonly witnesses?: readonly ActorId[] };

export class Referee {
  private readonly scenes = new SceneBook();
  /** #157 — the hurt; anyone missing is at full HP. */
  private readonly vitals = new Map<ActorId, Vitals>();
  /** Scene-scoped visibility is active once any membership is configured. Until
   *  then the engine is single-scene / all-visible (the walking-skeleton mode). */
  private scoped: boolean;
  /** Checks the DM has called (喊检定) but no one has rolled yet, keyed by the
   *  actor who must roll. An actor may only resolve ITS OWN pending entry. */
  private readonly pendingChecks = new Map<ActorId, CheckCall>();
  /**
   * Checks a PLAYER explicitly requested but the DM has not yet answered (#54,
   * 检定硬请求地板). Keyed by `actor::skill` so a repeat request is idempotent and
   * different skills accumulate. The DM cannot silently drop these: they are
   * surfaced on every `nominate` until the DM answers with `call_check` (which
   * sets the difficulty and clears the matching intent). This is the floor that stops
   * 「我明确要检定却被无视」.
   */
  private readonly checkIntents = new Map<string, { actor: ActorId; skill: string }>();
  /** The last barrier hold state, updated on every held `nominate`. */
  private lastPause: PauseState | null = null;
  /**
   * This round's not-yet-nominated actors (#52). `null` until the first
   * `nominate` of a round starts it; emptied as actors are nominated; reset to
   * the full round roster when the next `nominate` opens a fresh round. This is
   * the engine invariant that backs serial 点名: 全员必覆盖才进下一轮、不重复点。
   */
  private roundRemaining: Set<ActorId> | null = null;
  /**
   * Directed instructions queued per actor by teammates who @-mentioned it (#57).
   * Filled when a post mentions someone (via `deps.mentionsOf`); drained into the
   * actor's TurnContext when it is next pulled up, then cleared (consumed once).
   */
  private readonly injections = new Map<ActorId, string[]>();
  /** #160 — the DM's direction for an AI actor's next beat (never posted). */
  private readonly directions = new Map<ActorId, string>();
  /** #160 — a direction given with a human's nomination (nobody to hand it to). */
  private droppedDirection = false;
  /**
   * ADR-0018 — key scenario characters the DM has called on stage, and the
   * scene they are in. A guest can be nominated like anyone at the table, but
   * is not part of the round: nominating one neither uses up nor opens a
   * round, and a round never waits for them.
   */
  private readonly guests = new Map<ActorId, SceneId>();
  /** ADR-0022 #140 — rolls waiting on their roller's choice, by roller. */
  private readonly choices = new Map<ActorId, RollChoice>();

  constructor(private readonly deps: RefereeDeps) {
    const config = deps.scenes ?? {};
    this.scoped = Object.keys(config).length > 0;
    for (const [scene, members] of Object.entries(config)) {
      for (const member of members) {
        this.scenes.addMember(scene as SceneId, brandActor(member));
      }
    }
  }

  /**
   * Capture the full playable state as a plain, JSON-serializable snapshot.
   * No I/O — pure extraction from in-memory state. Suitable for persisting to
   * the campaign's pause document via the store adapter layer (ADR-0021).
   */
  snapshot(): RefereeSnapshot {
    return {
      aidmId: this.deps.aidmId,
      sceneMembership: this.scenes.membershipSnapshot(),
      ...(this.vitals.size > 0 && { vitals: Object.fromEntries(this.vitals) }),
      sceneLog: this.scenes
        .fullLog()
        .map((p, i) => ({ ...p, witnesses: [...this.scenes.witnessesOf(i)] })),
      pendingChecks: [...this.pendingChecks.values()].map((c) => ({ ...c })),
      pauseState: this.lastPause ? { ...this.lastPause } : null,
    };
  }

  /**
   * Rebuild a Referee from a previously captured snapshot (e.g. after process
   * restart). The caller supplies fresh I/O deps (substrate, humanInbox, npc,
   * etc.); only pure playable state is rehydrated from the snapshot.
   *
   * The returned Referee is ready to continue from the same beat — same scene
   * membership, same full log (horizon is correct), same pending checks.
   */
  static restore(deps: RefereeDeps, snap: RefereeSnapshot): Referee {
    // Omit `scenes` entirely so the constructor's scene-init path is skipped;
    // we rebuild membership from the snapshot below. `exactOptionalPropertyTypes`
    // prohibits explicit `undefined`, so we destructure it out instead.
    const { scenes: _omit, ...depsWithoutScenes } = deps;
    const ref = new Referee(depsWithoutScenes);

    // Restore scene membership (skip the constructor's scenes config path —
    // we directly call addMember to mirror the exact saved membership).
    for (const [scene, members] of Object.entries(snap.sceneMembership)) {
      for (const member of members) {
        ref.scenes.addMember(scene as SceneId, member as ActorId);
      }
    }

    // If the snapshot had any scene membership, the referee is scene-scoped.
    if (Object.keys(snap.sceneMembership).length > 0) {
      ref.scoped = true;
    }

    // Restore the full scene log — every post in order, re-recorded into the
    // SceneBook so horizon() and fullLog() return the right results.
    for (const { witnesses, ...post } of snap.sceneLog) {
      ref.scenes.record(post, witnesses ?? ref.stamp(post));
    }

    // #157 — the hurt.
    for (const [a, v] of Object.entries(snap.vitals ?? {})) ref.vitals.set(a as ActorId, v);

    // Restore pending checks.
    for (const c of snap.pendingChecks) {
      ref.pendingChecks.set(c.actor, { ...c });
    }

    // Restore the last pause state.
    ref.lastPause = snap.pauseState ? { ...snap.pauseState } : null;

    return ref;
  }

  /** `add_member` — DM-only tool. Adds an actor to a scene (ADR-0005); its
   *  it witnesses that scene's posts from now on (#151). */
  addMember(scene: SceneId, actor: ActorId): void {
    this.scenes.addMember(scene, actor);
  }

  /** `remove_member` — DM-only tool. Removes an actor from a scene (ADR-0005);
   *  it stops witnessing the scene's posts, keeping what it saw (#151). */
  removeMember(scene: SceneId, actor: ActorId): void {
    this.scenes.removeMember(scene, actor);
  }

  /** #152 — what an actor witnessed from `from` on, each post with its seq
   *  (its place in the record) and who was there. */
  witnessed(actor: ActorId, from = 0): WitnessedEntry[] {
    return this.scenes.witnessed(actor, from);
  }

  /** #152 — how many posts the record holds (the next post's seq). */
  logLength(): number {
    return this.scenes.fullLog().length;
  }

  /** An actor's visibility horizon — the posts it witnessed (#151). */
  horizonOf(actor: ActorId): readonly Post[] {
    return this.scenes.horizon(actor);
  }

  /**
   * `narrate` — DM-only tool (ADR-0002/0009). The AIDM contributes narrative:
   * the post is recorded into the scene book (so visibility/horizon hold) and
   * emitted to the substrate. NPC agents have no `narrate` tool — pure-narrative
   * co-governance is enforced at the tool boundary, not by prompt etiquette.
   */
  async narrate(scene: SceneId, prose: string): Promise<void> {
    await this.post(scene, this.deps.aidmId, prose);
  }

  /**
   * `call_check` — DM-only tool (ADR-0001/0002). The AIDM 喊检定 on an actor but
   * does NOT roll: it registers a pending check keyed by the actor who must roll.
   * The actor resolves it later by emitting its own `roll` when next nominated.
   * A re-call on the same actor replaces the prior pending entry.
   */
  async callCheck(
    actor: ActorId,
    skill: string,
    difficulty?: string,
    mode?: CheckMode,
  ): Promise<void> {
    this.pendingChecks.set(actor, {
      actor,
      skill,
      ...(difficulty !== undefined && { difficulty }),
      ...(mode !== undefined && { mode }),
    });
    // The DM answered a player's hard request (if any) — clear that intent (#54).
    this.checkIntents.delete(intentKey(actor, skill));
  }

  /**
   * `call_roll` — DM-only (#150): ask an actor to roll plain dice that are
   * not a check (理智损失 1D4, 伤害 1D6+1D4). Like `callCheck` it only
   * registers; the actor rolls when next nominated, and the DM is told the
   * total. It takes the actor's pending slot (a check called before is replaced).
   */
  callRoll(actor: ActorId, purpose: string, expr: string, damageTo?: ActorId): void {
    this.pendingChecks.set(actor, {
      actor,
      skill: purpose,
      expr,
      ...(damageTo !== undefined && { damageTo }),
    });
  }

  // ── ADR-0023 #157: 体力 and death, the engine's call ─────────────────────

  /** How hurt someone is; undefined when there is nothing to keep (no rules,
   *  no sheet, or a sheet that doesn't say). Unhurt = full HP. */
  vitalsOf(actor: ActorId): Vitals | undefined {
    const kept = this.vitals.get(actor);
    if (kept) return kept;
    const sheet = this.deps.cards?.read(actor);
    const max = sheet && this.deps.vitals?.maxHp(sheet);
    return max === undefined ? undefined : { hp: max, max, status: "ok" };
  }

  /** `deal_damage` / a damage roll's target: `amount` lands on them; the
   *  rules judge it. Returns what the DM is told. */
  damage(actor: ActorId, amount: number): string {
    const before = this.vitalsOf(actor);
    if (!before || !this.deps.vitals)
      return `${actor} 没有体力记录（没有卡，或这个规则系统还不记体力）：伤害由你叙述。`;
    const r = this.deps.vitals.hurt(before, amount);
    this.setVitals(actor, before, r.vitals);
    return `${actor} ${r.note}（体力 ${r.vitals.hp}/${r.vitals.max}${statusTag(r.vitals)}）`;
  }

  /** `stabilize` — first aid / medicine kept the dying alive. */
  stabilize(actor: ActorId): string {
    const before = this.vitalsOf(actor);
    if (!before || !this.deps.vitals) return `${actor} 没有体力记录。`;
    if (before.status !== "dying") return `${actor} 没有濒死，不需要稳住。`;
    const after = this.deps.vitals.stabilize(before);
    this.setVitals(actor, before, after);
    return `${actor} 被稳住了（体力 ${after.hp}/${after.max}${statusTag(after)}）。`;
  }

  /** `deal_damage` — the world's dice (a monster, a fall, a fire), rolled by
   *  the engine onto someone: no character pulls this trigger. */
  async dealDamage(actor: ActorId, expr: string, why: string): Promise<string> {
    if (!this.deps.dice?.rollDice) return "没有骰子。";
    const r = await this.deps.dice.rollDice(actor, expr);
    return `${why}：${r.detail}。${this.damage(actor, r.total)}`;
  }

  private setVitals(actor: ActorId, before: Vitals, after: Vitals): void {
    this.vitals.set(actor, after);
    if (after.status === "dead" && before.status !== "dead") {
      // #158 — the round stops waiting on them.
      this.roundRemaining?.delete(actor);
      this.deps.onDeath?.(actor);
    }
  }

  /**
   * `requestCheck` — a PLAYER explicitly requests a check that does not yet exist
   * (#54, e.g. `/check 侦查` with nothing pending). The engine registers it as a
   * pending intent which it then forces in front of the DM (via `nominate`) until
   * answered. The DM still sets the difficulty (this does NOT auto-resolve anything); it
   * only guarantees the request is not silently ignored. Idempotent per actor+skill.
   */
  requestCheck(actor: ActorId, skill: string): void {
    this.checkIntents.set(intentKey(actor, skill), { actor, skill });
  }

  /** The player-requested checks the DM has not yet answered (#54), in request
   *  order. Read-only — the `nominate` tool surfaces these so the DM can't drop them. */
  pendingIntents(): readonly { actor: ActorId; skill: string }[] {
    return [...this.checkIntents.values()].map((i) => ({ ...i }));
  }

  /**
   * The pending check the AIDM 喊'd on an actor (if any), or undefined. Read-only
   * inspection — the `/check` slash handler uses it to tell whether the invoker
   * has anything to roll before injecting a roll turn (ADR-0013). Pure, no I/O.
   */
  pendingCheckFor(actor: ActorId): CheckCall | undefined {
    const pending = this.pendingChecks.get(actor);
    return pending ? { ...pending } : undefined;
  }

  /** ADR-0022 #140 — the choice a roller's result waits on (the page's
   *  buttons), or undefined. */
  pendingChoiceFor(actor: ActorId): Pick<RollChoice, "rule" | "take" | "decline"> | undefined {
    const c = this.choices.get(actor);
    return c && { rule: c.rule, take: c.take, decline: c.decline };
  }

  /**
   * `read_card` — DM-only, READ-ONLY view of an actor's mechanical sheet
   * (ADR-0001/0002). There is deliberately no companion write: the dice
   * authority (NativeDice in v1) is the sole writer of the sheet.
   */
  readCard(actor: ActorId): CharacterSheet | undefined {
    return this.deps.cards?.read(actor);
  }

  /**
   * Resolve an actor's `roll` against ITS OWN pending check (后手只能掷自己的).
   * With a matching pending and a dice port: consume the pending, build the full
   * {@link RollRequest} — merging the pending check's WHAT (skill/difficulty/mode,
   * declared by the AIDM via `call_check`) with the roll turn's HOW (`modifier`,
   * the system's extra dice the rolling actor declared) — resolve via the dice authority, post the
   * structured detail as that actor, emit `check-resolved`. No own pending (or no
   * dice port) → there is nothing to roll; it stays a pass.
   *
   * ADR-0022 #140 — when a 机制村规 offers its roller a choice on this result,
   * the result waits for `decide` (the human's buttons, the agent's answer)
   * before it is final; taken, the rule's cost is paid and its line posted.
   */
  private async resolveRoll(
    scene: SceneId,
    actor: ActorId,
    events: AwaitEvent[],
    decide: (choice: RollChoice, rolled: RollResult) => Promise<boolean>,
    modifier?: string,
  ): Promise<SlotResult> {
    const pending = this.pendingChecks.get(actor);
    if (!pending || !this.deps.dice) {
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    this.pendingChecks.delete(actor);
    // #150 — plain dice the DM asked for: rolled, shown, the total to the DM.
    if (pending.expr !== undefined) {
      if (!this.deps.dice.rollDice) {
        events.push({ kind: "actor-passed", actorId: actor });
        return { kind: "passed" };
      }
      const r = await this.deps.dice.rollDice(actor, pending.expr);
      const post = await this.post(
        scene,
        actor,
        `${pending.skill}：${r.detail}`,
        undefined,
        r.dice,
      );
      const effect =
        pending.damageTo !== undefined ? this.damage(pending.damageTo, r.total) : undefined;
      events.push({
        kind: "dice-rolled",
        actorId: actor,
        for: pending.skill,
        total: r.total,
        detail: r.detail,
        ...(effect !== undefined && { effect }),
      });
      return { kind: "acted", post };
    }
    const request: RollRequest = {
      actorId: actor,
      skill: pending.skill,
      ...(pending.difficulty !== undefined && { difficulty: pending.difficulty }),
      ...(pending.mode !== undefined && { mode: pending.mode }),
      ...(modifier !== undefined && { modifier }),
    };
    let result = await this.deps.dice.roll(request);
    let post = await this.post(scene, actor, result.detail, undefined, result.dice);
    const choice = this.deps.afterRoll?.(actor, request, result);
    if (choice) {
      this.choices.set(actor, choice);
      let take = false;
      try {
        take = await decide(choice, result);
      } finally {
        this.choices.delete(actor);
      }
      if (take) {
        choice.commit();
        result = choice.result;
        post = await this.post(scene, actor, choice.note);
      }
    }
    // #157 — a dying character's 体质 check: failing it kills (the engine's call).
    let effect: string | undefined;
    const v = this.vitals.get(actor);
    if (v?.status === "dying" && this.deps.vitals && result.skill === this.deps.vitals.dyingCheck)
      if (result.success) effect = `${actor} 撑住了，仍然濒死。`;
      else {
        this.setVitals(actor, v, { ...v, status: "dead" });
        effect = `${actor} 濒死时${result.skill}失败：死亡。`;
      }
    events.push({
      kind: "check-resolved",
      actorId: actor,
      skill: result.skill,
      total: result.total,
      success: result.success,
      detail: result.detail,
      ...(effect !== undefined && { effect }),
    });
    return { kind: "acted", post };
  }

  /**
   * `nominate` — DM-only tool (#52, 改写 ADR-0003 节奏：平行涌现 → 串行点名).
   * The AIDM points at ONE actor with an in-fiction cue (`desc`) and the engine
   * blocks that single slot until the actor acts / passes / rolls (or, for a
   * silent human, holds indefinitely = 暂停). It returns the actor's actual
   * result + the round's remaining actors, so the DM sees each beat as it happens
   * and never goes blind (修 Bug2).
   *
   * Round invariants the engine enforces (so the DM can't miscount): the round's
   * `remaining` starts as the full present roster; only an actor still in
   * `remaining` may be nominated (点重复/点不在场 → rejected); the round is over
   * when `remaining` empties; the next `nominate` after that opens a fresh round
   * (remaining reset to 全员). 后手看前手 is automatic: each acted post is recorded
   * immediately, so the next nominee's horizon already includes it.
   */
  async nominate(
    scene: SceneId,
    actor: ActorId,
    desc?: string,
    /** #160 — for an AI actor's eyes only: how this beat goes for them. */
    direction?: string,
  ): Promise<NominateResult> {
    const guestIn = this.guests.get(actor);
    if (guestIn !== undefined) return this.nominateGuest(scene, actor, guestIn, desc, direction);

    // Open a fresh round if none is running or the previous one is complete.
    if (this.roundRemaining === null || this.roundRemaining.size === 0) {
      this.roundRemaining = new Set(this.roundRoster(scene));
    }

    // ADR-0023 #158 — the dead take no more turns.
    if (this.vitals.get(actor)?.status === "dead")
      return this.receipt({
        kind: "rejected",
        reason: `${actor} 已死亡，不能再点名`,
        remaining: [...this.roundRemaining],
      });
    if (!this.roundRemaining.has(actor)) {
      const reason = this.roundRoster(scene).includes(actor)
        ? `${actor} 本轮已行动，不能重复点名`
        : `${actor} 不在场，无法点名`;
      return this.receipt({ kind: "rejected", reason, remaining: [...this.roundRemaining] });
    }

    // Post the in-fiction point cue (drama, + the @mention in production) before
    // pulling the actor up, so the nominee's horizon includes it (后手看前手). The
    // nominee is tagged in `mentions` so the substrate @-pings the real player (#56).
    if (desc !== undefined && !isBlank(desc)) {
      await this.post(scene, this.deps.aidmId, desc, [actor]);
    }

    const events: AwaitEvent[] = [];
    const drive = this.driveOf(actor);
    this.direct(actor, direction, drive === "ai");
    const result =
      drive === "inert"
        ? ({ kind: "passed" } as SlotResult)
        : drive === "human"
          ? await this.resolveHuman(scene, actor, events)
          : await this.resolveAi(scene, actor, events);

    // Silent human → infinite hold (= 暂停/存档). The slot stays open: the actor
    // is NOT removed from remaining so a resume re-points the same person.
    if (result.kind === "silent") {
      const pause = pauseFrom(scene, this.deps.aidmId, [actor], new Map([[actor, "silent"]]));
      this.lastPause = pause;
      return this.receipt({ kind: "held", actor, pause, remaining: [...this.roundRemaining] });
    }

    // Acted/passed/rolled → the actor is done this round.
    this.roundRemaining.delete(actor);
    const remaining = [...this.roundRemaining];

    const rolled = events.find((e) => e.kind === "dice-rolled");
    if (rolled && rolled.kind === "dice-rolled") {
      return this.receipt({
        kind: "rolled",
        actor,
        for: rolled.for,
        total: rolled.total,
        detail: rolled.detail,
        ...(rolled.effect !== undefined && { effect: rolled.effect }),
        remaining,
      });
    }
    const resolved = events.find((e) => e.kind === "check-resolved");
    if (resolved && resolved.kind === "check-resolved") {
      return this.receipt({
        kind: "checked",
        actor,
        skill: resolved.skill,
        total: resolved.total,
        success: resolved.success,
        detail: resolved.detail,
        ...(resolved.effect !== undefined && { effect: resolved.effect }),
        remaining,
      });
    }
    if (result.kind === "acted") {
      return this.receipt({ kind: "acted", actor, prose: result.post.prose, remaining });
    }
    return this.receipt({ kind: "passed", actor, remaining });
  }

  /** ADR-0018 — a guest speaks without touching the round. */
  private async nominateGuest(
    scene: SceneId,
    actor: ActorId,
    guestIn: SceneId,
    desc?: string,
    direction?: string,
  ): Promise<NominateResult> {
    const remaining = [...(this.roundRemaining ?? [])];
    if (guestIn !== scene)
      return this.receipt({
        kind: "rejected",
        reason: `${actor} 在场景 ${guestIn}，不在 ${scene}`,
        remaining,
      });
    if (desc !== undefined && !isBlank(desc)) {
      await this.post(scene, this.deps.aidmId, desc, [actor]);
    }
    this.direct(actor, direction, true);
    const result = await this.resolveAi(scene, actor, []);
    if (result.kind === "acted")
      return this.receipt({ kind: "acted", actor, prose: result.post.prose, remaining });
    return this.receipt({ kind: "passed", actor, remaining });
  }

  /**
   * ADR-0018 — call a key scenario character on stage in a scene: they join
   * its membership (so they see what is said there from now on) and can be
   * nominated, outside the round. Whether they may come (key, alive) is the
   * scenario's call; the engine only refuses someone already at the table.
   */
  summon(scene: SceneId, actor: ActorId): { ok: true } | { ok: false; reason: string } {
    if (actor === this.deps.aidmId || (this.deps.presentActors ?? []).includes(actor))
      return { ok: false, reason: `${actor} 是这桌的固定成员，不需要召唤` };
    const was = this.guests.get(actor);
    if (was !== undefined && was !== scene) this.scenes.removeMember(was, actor);
    this.guests.set(actor, scene);
    this.scenes.addMember(scene, actor);
    return { ok: true };
  }

  /** ADR-0018 — send a guest off stage (they left, or they died); returns the
   *  scene they left, or undefined if they weren't on stage. */
  dismiss(actor: ActorId): SceneId | undefined {
    const scene = this.guests.get(actor);
    if (scene === undefined) return undefined;
    this.guests.delete(actor);
    this.scenes.removeMember(scene, actor);
    return scene;
  }

  /** The guests on stage in a scene. */
  guestsIn(scene: SceneId): ActorId[] {
    return [...this.guests].filter(([, s]) => s === scene).map(([a]) => a);
  }

  /**
   * Render the DM-facing beat receipt for a nominate outcome (arch-C3). The
   * DM's view of the engine — this-beat result, 本轮还剩谁, and the #54 floor
   * (any player-requested check the DM hasn't answered rides EVERY receipt, so
   * it cannot be silently dropped) — is rendered HERE, inside the engine's
   * test surface, not re-invented per DM front-end (MCP adapter, scripts…).
   */
  private receipt(outcome: NominateOutcome): NominateResult {
    const left =
      outcome.remaining.length > 0 ? `还剩：${outcome.remaining.join("、")}` : "本轮已全部点完";
    let text: string;
    switch (outcome.kind) {
      case "rejected":
        text = `点名被拒：${outcome.reason}。${left}`;
        break;
      case "held":
        text = `${outcome.actor} 沉默（真人未回应）→ 屏障挂起=暂停/存档；轮到他时仍等他。`;
        break;
      case "acted":
        text = `${outcome.actor}：${outcome.prose}\n${left}`;
        break;
      case "passed":
        text = `${outcome.actor} 过（没有要说/做的）。${left}`;
        break;
      case "rolled":
        text = `${outcome.actor} 掷 ${outcome.for}：${outcome.detail}（total=${outcome.total}）${outcome.effect ? `\n${outcome.effect}` : ""}\n${left}`;
        break;
      case "checked":
        text = `${outcome.actor} 掷 ${outcome.skill}：${outcome.detail}（${outcome.success ? "成功" : "失败"}，total=${outcome.total}）${outcome.effect ? `\n${outcome.effect}` : ""}\n${left}`;
        break;
    }
    if (this.droppedDirection) {
      this.droppedDirection = false;
      text +=
        "\n（direction 只转给 AI 扮演的角色；这次点的是真人，没有转达——要他知道的，写进 desc。）";
    }
    // #54 检定硬请求地板：把玩家显式请求、DM 还没回应的检定顶到眼前，不可静默丢弃。
    const intents = this.pendingIntents();
    if (intents.length > 0) {
      const lines = intents.map((i) => `${i.actor} 请求「${i.skill}」`).join("；");
      text += `\n⚠ 待你回应的玩家检定请求（你来定难度，别忽略）：${lines}`;
    }
    return { ...outcome, dmText: text };
  }

  /** The full set of non-DM actors a `nominate` round covers: the configured
   *  present roster (#52), falling back to scene membership when unset. */
  private roundRoster(scene: SceneId): readonly ActorId[] {
    const alive = (a: ActorId) => this.vitals.get(a)?.status !== "dead";
    if (this.deps.presentActors) return this.deps.presentActors.filter(alive);
    return [...this.scenes.membersOf(scene)].filter((a) => a !== this.deps.aidmId && alive(a));
  }

  private async resolveHuman(
    scene: SceneId,
    actor: ActorId,
    events: AwaitEvent[],
  ): Promise<SlotResult> {
    const turn = this.deps.humanInbox ? await this.deps.humanInbox.poll(actor, scene) : undefined;
    if (turn === undefined) {
      events.push({ kind: "actor-silent", actorId: actor });
      return { kind: "silent" };
    }
    if (turn.kind === "pass") {
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    if (turn.kind === "roll") {
      return this.resolveRoll(
        scene,
        actor,
        events,
        () => this.humanChoice(scene, actor),
        turn.modifier,
      );
    }
    if (turn.kind === "choose") {
      // Nothing waits on a choice here (a stale button): it is no turn.
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    if (isBlank(turn.prose)) {
      // 空 prose 守卫 (#51, 修 Bug4): a blank human turn is a pass, not a post.
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    const post = await this.post(scene, actor, turn.prose);
    events.push({ kind: "actor-acted", actorId: actor });
    return { kind: "acted", post };
  }

  private async resolveAi(
    scene: SceneId,
    actor: ActorId,
    events: AwaitEvent[],
  ): Promise<SlotResult> {
    const npc = this.deps.npcFor?.(actor);
    if (!npc) {
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    // One context for the gate and the turn: building it takes this beat's
    // one-shot asks and direction (#57, #160) — a second one would have none.
    const ctx = this.ctx(scene, actor);
    // Cheap wake-gate first: only "speakers" pay for full generation.
    const willSpeak = npc.shouldSpeak ? await npc.shouldSpeak(ctx) : true;
    if (!willSpeak) {
      events.push({ kind: "actor-gated", actorId: actor });
      return { kind: "passed" };
    }
    const turn = await npc.takeTurn(ctx);
    if (turn.kind === "roll") {
      // #140 — its agent decides; a port that can't be asked takes it only
      // when that turns a failure into a success.
      return this.resolveRoll(scene, actor, events, async (choice, rolled) =>
        npc.choose
          ? npc.choose(this.ctx(scene, actor), choice.question).catch(() => false)
          : choice.result.success && !rolled.success,
      );
    }
    if (turn.kind === "pass" || isBlank(turn.prose)) {
      // 空 prose 守卫 (#51, 修 Bug4): empty/whitespace prose never reaches the
      // substrate (which rejects "Cannot send an empty message") — it is a pass.
      events.push({ kind: "actor-passed", actorId: actor });
      return { kind: "passed" };
    }
    const post = await this.post(scene, actor, turn.prose);
    events.push({ kind: "actor-acted", actorId: actor });
    return { kind: "acted", post };
  }

  /**
   * ADR-0022 #140 — a human's answer to the choice their roll waits on: the
   * page's buttons send a `choose` turn. Anything else they send counts as
   * 「不用」 (a line of theirs is still posted), and so does silence — the
   * roll goes on as rolled.
   */
  private async humanChoice(scene: SceneId, actor: ActorId): Promise<boolean> {
    for (;;) {
      const turn = await this.deps.humanInbox?.poll(actor, scene);
      if (turn === undefined || turn.kind === "pass") return false;
      if (turn.kind === "choose") return turn.take;
      if (turn.kind === "prose") {
        if (!isBlank(turn.prose)) await this.post(scene, actor, turn.prose);
        return false;
      }
      // Another roll: nothing is pending — keep waiting for the choice.
    }
  }

  /** How an awaited actor is driven this round. Controllers (ADR-0006) supersede
   *  the static roster and add the `inert` ("别管我") drive. */
  private driveOf(actor: ActorId): "human" | "ai" | "inert" {
    if (this.deps.controllers) return this.deps.controllers.controllerOf(actor).kind;
    const kind: ActorKind = this.deps.roster ? this.deps.roster.kindOf(actor) : "ai";
    return kind;
  }

  /** What an NPC sees when pulled up: its scene horizon — which already includes
   *  earlier actors' posts made this round, since each acted post is recorded
   *  immediately (后手看前手, ADR-0003). */
  /**
   * #151 — who witnesses a post. With scene membership configured, the book
   * stamps its scene's members. A production table configures none (every
   * post is the table's): there the table's regulars witness everything, and
   * a summoned guest only what is said in their scene while they're there.
   */
  private stamp(post: Post): readonly ActorId[] | undefined {
    if (this.scoped) return undefined;
    return [
      ...this.scenes.membersOf(post.sceneId),
      ...(this.deps.presentActors ?? []),
      post.actorId,
    ];
  }

  private ctx(scene: SceneId, actor: ActorId): TurnContext {
    // ADR-0023 #152 — a recollection stands in for the record up to its cursor.
    const recollection = this.deps.recollectionOf?.(actor);
    const from = recollection?.cursor ?? 0;
    // A bare engine (no scenes, no table roster) shows everyone everything.
    const transcript =
      this.scoped || this.deps.presentActors !== undefined
        ? this.scenes.witnessed(actor, from).map((w) => w.post)
        : this.scenes.fullLog().slice(from);
    // #57: drain any directed instructions queued for this actor (consume once).
    const pending = this.injections.get(actor);
    if (pending !== undefined && pending.length > 0) this.injections.delete(actor);
    // #160 — the DM's direction for this beat, likewise once.
    const direction = this.directions.get(actor);
    this.directions.delete(actor);
    return {
      sceneId: scene,
      actorId: actor,
      transcript,
      ...(recollection !== undefined && { recollection }),
      ...(pending !== undefined && pending.length > 0 && { extraInstructions: pending }),
      ...(direction !== undefined && { direction }),
    };
  }

  private async post(
    scene: SceneId,
    actor: ActorId,
    prose: string,
    mentions?: readonly ActorId[],
    dice?: ThrownDice,
  ): Promise<Post> {
    const post: Post = {
      sceneId: scene,
      actorId: actor,
      prose,
      ...(mentions !== undefined && mentions.length > 0 && { mentions }),
      ...(dice !== undefined && dice.length > 0 && { dice }),
    };
    this.scenes.record(post, this.stamp(post));
    await this.deps.substrate.emit(post);
    // #57 协商通道: a teammate's post that @-mentions another present actor queues
    // a directed instruction for them (injected when they're next nominated). The
    // DM's own narration/cue is exempt (it's not a teammate request).
    if (actor !== this.deps.aidmId && this.deps.mentionsOf) {
      for (const target of this.deps.mentionsOf(prose, actor)) {
        if (target !== actor) this.queueInstruction(target, `${actor} 对你说：${prose}`);
      }
    }
    return post;
  }

  /** #160 — hold the DM's direction for an AI actor's beat (its next turn
   *  context takes it); one for a human has nobody to go to — the receipt says so. */
  private direct(actor: ActorId, direction: string | undefined, ai: boolean): void {
    if (direction === undefined || isBlank(direction)) return;
    if (ai) this.directions.set(actor, direction);
    else this.droppedDirection = true;
  }

  /**
   * Queue a directed instruction for an actor (#57 协商通道). Called by the engine
   * when a teammate @-mentions someone, and by the live gateway when a PLAYER
   * @-mentions a bot. Held until the actor is next nominated, then injected into
   * its prompt as `<extraInstruction>` and consumed.
   */
  queueInstruction(target: ActorId, text: string): void {
    const q = this.injections.get(target) ?? [];
    q.push(text);
    this.injections.set(target, q);
  }

  /** The omniscient (AIDM) view of the full record — for inspection / assertions. */
  fullLog(): readonly Post[] {
    return this.scenes.fullLog();
  }

  /** Canonical scene membership (for inspection / assertions). */
  membersOf(scene: SceneId): ActorId[] {
    return [...this.scenes.membersOf(scene)];
  }
}

/** 「，重伤」 — a status after the HP, when there is one. */
const statusTag = (v: Vitals): string => (v.status === "ok" ? "" : `，${STATUS_LABEL[v.status]}`);
