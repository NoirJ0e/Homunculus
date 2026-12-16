import type { ActorId } from "../domain/ids.js";

export type { ActorKind } from "../domain/ids.js";
import type { ActorKind } from "../domain/ids.js";

/** Authoritative knowledge of who is human vs AI at the table. */
export interface Roster {
  kindOf(actor: ActorId): ActorKind;
}

/** A roster backed by a plain map; unknown actors default to AI. */
export function mapRoster(kinds: Record<string, ActorKind>): Roster {
  return { kindOf: (actor) => kinds[actor] ?? "ai" };
}
