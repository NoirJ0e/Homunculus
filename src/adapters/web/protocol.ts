/**
 * protocol.ts — the Web substrate's wire types, shared by the server and the
 * SPA (type-only import from web/). Keep this file types-only.
 */
import type { ActorId } from "../../domain/ids.js";
import type { Speaker } from "../../domain/post.js";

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
    };

export type Inbound =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "ooc"; readonly text: string }
  | { readonly kind: "pass" };
