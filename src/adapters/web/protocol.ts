/**
 * protocol.ts — the Web substrate's wire types, shared by the server and the
 * SPA. Keep it types + plain constants (web/ imports it).
 */
import type { ActorId } from "../../domain/ids.js";
import type { Speaker } from "../../domain/post.js";
import type { CardDrafts } from "../../runtime/card-creation-session.js";

export type { Speaker } from "../../domain/post.js";

export type SceneEvent =
  | {
      readonly kind: "post";
      readonly speaker: Speaker;
      readonly prose: string;
      /** Out-of-character table talk — shown, never reaches the engine. */
      readonly ooc?: boolean;
      /** An explicit pass (ADR-0003: distinct from silence). */
      readonly pass?: boolean;
      readonly mentions?: readonly ActorId[];
    }
  /** Which actors the table is blocked on right now (empty = nobody), and the
   *  check they must roll, if any (never its difficulty — players don't see DCs). */
  | {
      readonly kind: "waiting";
      readonly actors: readonly ActorId[];
      readonly check?: { readonly skill: string; readonly mode?: "check" | "attack" };
    }
  /** The card room's current PENDING drafts (persona + sheet) — the panel shows the latest. */
  | { readonly kind: "draft"; readonly drafts: CardDrafts }
  /** Navigate the page to a scene (the concierge just opened a campaign). Live
   *  only — never replayed, so refreshing the lobby does not jump again. */
  | { readonly kind: "goto"; readonly campaign: string; readonly scene: string };

/** The lobby is this reserved room: the concierge's conversation (ADR-0014). */
export const LOBBY = { campaign: "lobby", scene: "main" } as const;

/** One row of the lobby's campaign list (GET /api/campaigns). */
export interface CampaignSummary {
  readonly id: string;
  readonly title: string;
}

export type Inbound =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "ooc"; readonly text: string }
  | { readonly kind: "pass" };
