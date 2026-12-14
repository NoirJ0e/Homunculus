import type { Soul } from "../domain/soul.js";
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
}

/** One player's vault (single human for now — ADR-0014). */
export interface CardVault {
  /** Newest first. */
  list(): VaultCard[];
  get(id: string): VaultCard | undefined;
  save(card: VaultCard): void;
}
