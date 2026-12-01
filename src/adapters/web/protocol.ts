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
  /** Something behind the table failed (a runner threw) — shown, never silent. */
  | { readonly kind: "error"; readonly message: string }
  /** Navigate the page to a scene (the concierge just opened a campaign). Live
   *  only — never replayed, so refreshing the lobby does not jump again. */
  | { readonly kind: "goto"; readonly campaign: string; readonly scene: string };

/** The lobby is this reserved room: the concierge's conversation (ADR-0014). */
export const LOBBY = { campaign: "lobby", scene: "main" } as const;

/** A campaign's table state for its page (GET /api/campaigns/:id) — the owner
 *  controls and the open gate read it; the server stays the gate's authority. */
export interface CampaignState {
  readonly id: string;
  readonly title: string;
  readonly isOwner: boolean;
  /** The local player has a seat on the roster. */
  readonly seated: boolean;
  /** Scenes the local player can open ("main" first) — never a scene whose
   *  members exclude them (ADR-0005: the scene IS the visibility unit). */
  readonly scenes: readonly string[];
  /** The AIDM is running in this campaign's main scene. */
  readonly started: boolean;
  /** The table was paused for tonight (the AIDM winds down; #69). */
  readonly paused: boolean;
  readonly roster: readonly {
    readonly actorId: string;
    readonly name: string;
    readonly kind: "human" | "ai";
    readonly approved: boolean;
  }[];
  readonly exceptions: readonly { readonly item: string; readonly note?: string }[];
}

/** One row of the lobby's campaign list (GET /api/campaigns). */
export interface CampaignSummary {
  readonly id: string;
  readonly title: string;
}

export type Inbound =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "ooc"; readonly text: string }
  | { readonly kind: "pass" };
