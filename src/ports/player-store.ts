/**
 * player-store.ts — who the players are, and which devices are theirs
 * (ADR-0018, device pairing). A device holds a random token in a cookie; the
 * store keeps only the token's hash → the player it belongs to. No accounts,
 * no passwords: a new device joins by a short code from one already in.
 */
export interface Player {
  readonly id: string;
  readonly name: string;
  /** #149 — roll my checks as soon as they're called (default: I roll them). */
  readonly autoRoll?: boolean;
}

export interface PlayerStore {
  player(id: string): Player | undefined;
  savePlayer(player: Player): void;
  /** The player a device belongs to (by the token's hash), if any. */
  playerOfDevice(tokenHash: string): string | undefined;
  bindDevice(tokenHash: string, playerId: string): void;
  /** How many devices a player has (a player with none can be claimed). */
  deviceCount(playerId: string): number;
}
