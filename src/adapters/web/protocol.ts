/**
 * protocol.ts — the Web substrate's wire types, shared by the server and the
 * SPA (type-only import from web/). Keep this file types-only.
 */
import type { ActorId } from "../../domain/ids.js";

/** Who a post is from, as the page renders it (replaces Discord webhook personas). */
export interface Speaker {
  readonly actorId: ActorId;
  readonly name: string;
  readonly kind: "dm" | "human" | "ai";
}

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
  /** Which actors the table is blocked on right now (empty = nobody). */
  | { readonly kind: "waiting"; readonly actors: readonly ActorId[] };

export type Inbound =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "ooc"; readonly text: string }
  | { readonly kind: "pass" };
