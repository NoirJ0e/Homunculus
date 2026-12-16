import type { ActorId } from "../domain/ids.js";

/**
 * 卡片分支快照 (card snapshot) — keeps a character's sheet consistent with our
 * branch decisions (ADR-0004, unintegrated): at fork the sheet is snapshotted,
 * on discard restored (undoing in-session changes, including a death); on merge
 * the branch's sheet simply stands. Originally a shim over SealDice's cards
 * (ADR-0001); since ADR-0013 the sheets are ours (CardStore), and a production
 * implementation over them comes with #59 / when branches are wired.
 */
export interface CardSnapshot {
  readonly actorId: ActorId;
  readonly state: Readonly<Record<string, unknown>>;
}

export interface CardShimPort {
  snapshot(actor: ActorId): Promise<CardSnapshot>;
  restore(snap: CardSnapshot): Promise<void>;
}
