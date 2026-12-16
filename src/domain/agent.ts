import type { ActorId, SceneId } from "./ids.js";
import type { Post } from "./post.js";
import type { PersonaCore, EpisodicMemory } from "./soul.js";

/**
 * A check the AIDM calls for (喊检定): a specific actor rolls a skill at a
 * difficulty band. The AIDM only calls it — the dice authority resolves and is the sole
 * writer of the sheet (ADR-0001/0002); the actor pulls the trigger itself (human
 * via `/check`, NPC via its `roll` tool).
 */
export interface CheckCall {
  readonly actor: ActorId;
  readonly skill: string;
  readonly difficulty?: string;
  /**
   * What kind of roll this check resolves to (ADR-0013): "check" (ability check,
   * default) or "attack" (attack roll, difficulty = target AC). Threaded into the
   * `RollRequest` so BCDice builds the right command (AR vs AT for D&D5e).
   */
  readonly mode?: "check" | "attack";
}

/** The slice of the world an actor sees when asked to act. */
export interface TurnContext {
  readonly sceneId: SceneId;
  readonly actorId: ActorId;
  /** Posts visible to this actor: its scene horizon (#6). */
  readonly transcript: readonly Post[];
  /** Resident persona core — always present for a soul-backed actor (#7). */
  readonly persona?: PersonaCore;
  /** Recalled episodic memories relevant to this turn (#7). */
  readonly memories?: readonly EpisodicMemory[];
  /**
   * Directed instructions queued for this actor by teammates who @-mentioned it
   * (#57 协商通道). Held until this actor is nominated, then injected into its
   * prompt as `<extraInstruction>` — a strong directed nudge, on top of the
   * mention also being visible in the shared scene record (方案 R).
   */
  readonly extraInstructions?: readonly string[];
}
