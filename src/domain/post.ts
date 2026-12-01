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
}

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
