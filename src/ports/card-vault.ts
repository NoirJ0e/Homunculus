import type { Soul } from "../domain/soul.js";
import type { PastCampaign } from "../domain/recollection.js";
import type { CharacterSheet, DiceSystem } from "./card-store.js";

/**
 * Card vault — the PLAYER's own cards, outside any campaign (ADR-0016). A card
 * is bound to a rule system only (not an era or tone — whether it fits is the
 * campaign's call when it is seated). Seating COPIES a card into a campaign;
 * nothing written there comes back here (growth write-back is #59).
 */
export interface VaultCard {
  readonly id: string;
  readonly system: DiceSystem;
  /** ISO time it entered the vault. */
  readonly createdAt: string;
  /** The campaign it was made at; absent = made in the vault itself. */
  readonly origin?: string;
  readonly soul: Soul;
  readonly sheet: CharacterSheet;
  /** #159 — an AI teammate's card: the same thing as a player's card, kept
   *  the same way, but never shown in the vault (only where AI teammates are
   *  picked). Absent = a player's own card. */
  readonly kind?: "ai";
  /** #159 — the campaigns it came through (an AI teammate's, written back
   *  when each ends). Oldest first. */
  readonly past?: readonly PastCampaign[];
  /** #158/#159 — they died (in that campaign): sealed, never deleted. */
  readonly sealed?: { readonly campaign: string; readonly at: string };
}

/** One player's vault (single human for now — ADR-0014). */
export interface CardVault {
  /** The player's own cards, newest first (AI teammates' never show here). */
  list(): VaultCard[];
  /** #159 — this player's AI teammates' cards, newest first. */
  listAi(): VaultCard[];
  get(id: string): VaultCard | undefined;
  save(card: VaultCard): void;
}
