import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Player, PlayerStore } from "../ports/player-store.js";

/**
 * identity.ts — who is asking (ADR-0018, device pairing).
 *
 * A device carries a random token (cookie). A first-time device registers a
 * name and becomes a new player. A device already in can mint a 6-digit
 * pairing code (5 minutes, one use); a new device that enters it joins that
 * player. A player nobody's device holds yet (the one local player from
 * before identities) can be claimed with a code minted at startup.
 */
export interface Identity {
  /** The player a device token belongs to. */
  whoIs(token: string | undefined): Player | undefined;
  /** A first visit: a new player, and this device's token. */
  register(name: string): { token: string; player: Player };
  rename(playerId: string, name: string): Player | undefined;
  /** #149 — a player's own table settings. */
  setPrefs(playerId: string, prefs: { readonly autoRoll: boolean }): Player | undefined;
  /** A code another device can use to join this player. `code` reuses a
   *  known one (a claim code that must survive a restart). */
  pairCode(playerId: string, ttlMs?: number, code?: string): string;
  /** Join a player with a code: this device's new token, or undefined. */
  claim(code: string): { token: string; player: Player } | undefined;
}

const PAIR_TTL_MS = 5 * 60_000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createIdentity(
  store: PlayerStore,
  deps: { readonly now?: () => number; readonly newId?: () => string } = {},
): Identity {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => `p-${randomBytes(4).toString("hex")}`);
  const codes = new Map<string, { player: string; expires: number }>();
  const device = (player: Player) => {
    const token = randomBytes(24).toString("base64url");
    store.bindDevice(hashToken(token), player.id);
    return { token, player };
  };
  return {
    whoIs(token) {
      if (!token) return undefined;
      const id = store.playerOfDevice(hashToken(token));
      return id === undefined ? undefined : store.player(id);
    },
    register(name) {
      const player = { id: newId(), name: name.trim().slice(0, 24) || "无名氏" };
      store.savePlayer(player);
      return device(player);
    },
    rename(playerId, name) {
      const p = store.player(playerId);
      if (!p || !name.trim()) return undefined;
      const renamed = { ...p, name: name.trim().slice(0, 24) };
      store.savePlayer(renamed);
      return renamed;
    },
    setPrefs(playerId, prefs) {
      const p = store.player(playerId);
      if (!p) return undefined;
      const next = { ...p, autoRoll: prefs.autoRoll };
      store.savePlayer(next);
      return next;
    },
    pairCode(playerId, ttlMs = PAIR_TTL_MS, fixed) {
      for (const [c, v] of codes) if (v.expires < now()) codes.delete(c);
      let code = fixed ?? "";
      while (!code || (fixed === undefined && codes.has(code)))
        code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      codes.set(code, { player: playerId, expires: now() + ttlMs });
      return code;
    },
    claim(code) {
      const v = codes.get(code.trim());
      if (!v) return undefined;
      codes.delete(code.trim());
      if (v.expires < now()) return undefined;
      const player = store.player(v.player);
      return player && device(player);
    },
  };
}
