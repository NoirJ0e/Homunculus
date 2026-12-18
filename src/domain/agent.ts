import type { ActorId, SceneId } from "./ids.js";
import type { Post } from "./post.js";
import type { Recollection } from "./recollection.js";
import type { PersonaCore } from "./soul.js";

/**
 * What kind of roll a check is (ADR-0013, #133): a check (default), an attack
 * (the difficulty is the target's defence), a saving throw. Which of these a
 * campaign has, its rule system's `checks.modes` says (CoC has only checks).
 */
export type CheckMode = "check" | "attack" | "save";

/**
 * A check the AIDM calls for (喊检定): a specific actor rolls a skill at a
 * difficulty band. The AIDM only calls it — the dice authority resolves and is the sole
 * writer of the sheet (ADR-0001/0002); the actor pulls the trigger itself (human
 * via `/check`, NPC via its `roll` tool).
 */
export interface CheckCall {
  readonly actor: ActorId;
  readonly skill: string;
  /** The difficulty in its system's own terms (CoC: hard / extreme; D&D: the
   *  DC or AC) — the form `checks.difficulty.parse` gives; absent = the
   *  system's default. */
  readonly difficulty?: string;
  /**
   * What kind of roll this check resolves to (ADR-0013) — one of the system's
   * modes; absent = "check". Threaded into the `RollRequest` so the system
   * composes the right command (D&D5e: AR vs AT).
   */
  readonly mode?: CheckMode;
  /**
   * #150 — not a check but a plain roll the DM asked for (`call_roll`): these
   * dice, summed (「1D4」 理智损失, 「1D6+1D4」 伤害); `skill` then says what it
   * is for. No difficulty, no success — the total goes back to the DM.
   */
  readonly expr?: string;
  /** ADR-0023 #157 — a damage roll: its total lands on this actor's 体力. */
  readonly damageTo?: ActorId;
}

/** The slice of the world an actor sees when asked to act. */
export interface TurnContext {
  readonly sceneId: SceneId;
  readonly actorId: ActorId;
  /** Posts this actor witnessed (#151) — from its recollection's cursor on,
   *  when it has one (#152). */
  readonly transcript: readonly Post[];
  /** Resident persona core — always present for a soul-backed actor (#7). */
  readonly persona?: PersonaCore;
  /** What it remembers of the record before the transcript (ADR-0023 #152). */
  readonly recollection?: Recollection;
  /**
   * Directed instructions queued for this actor by teammates who @-mentioned it
   * (#57 协商通道). Held until this actor is nominated, then injected into its
   * prompt as `<extraInstruction>` — a strong directed nudge, on top of the
   * mention also being visible in the shared scene record (方案 R).
   */
  readonly extraInstructions?: readonly string[];
  /** #160 — the DM's direction for this beat (「被吓住了，只交出账本的事」),
   *  given with its nomination: for this actor only, never on the record. */
  readonly direction?: string;
}
