import type { ActorId, SceneId } from "./ids.js";

/**
 * A post is one actor's prose contribution to a scene — the only thing
 * players and NPCs ever write (ADR-0002: pure narrative). Authoritative state
 * is never written here; that is the AIDM's job via tool calls.
 */
export interface Post {
  readonly sceneId: SceneId;
  readonly actorId: ActorId;
  readonly prose: string;
  /**
   * Actors this post directs at — rendered as @-mentions by the substrate
   * (#56 cue @真人): `nominate` tags the nominee here. Absent/empty on
   * ordinary posts.
   */
  readonly mentions?: readonly ActorId[];
  /** #149 — a roll's dice, as they landed: one group per throw (a chain of
   *  criticals throws more than once). The page tumbles them before the line. */
  readonly dice?: ThrownDice;
}

/** One die as the table sees it land (#149): its sides, the face shown (a
 *  CoC tens die reads 「30」, its units die 「5」), and whether the roll left
 *  it out (the bonus die not kept). The engine decides it; the page only shows it. */
export interface ShownDie {
  readonly sides: number;
  readonly face: string;
  readonly dropped?: boolean;
}

/** A roll's dice, one group per throw. */
export type ThrownDice = readonly (readonly ShownDie[])[];

/**
 * Who a post is from, as a participant sees it — name + seat kind. The engine
 * stays id-only; the substrate resolves ids to speakers when rendering
 * (replaces Discord's webhook personas, ADR-0014).
 */
export interface Speaker {
  readonly actorId: ActorId;
  readonly name: string;
  /** "system" = the table itself (command outcomes, notices). */
  readonly kind: "dm" | "human" | "ai" | "system";
}
