import type { RuleSystem } from "../domain/campaign.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { ActorId } from "../domain/ids.js";

/**
 * Mechanical-values store (ADR-0001 修订, ADR-0013). The cards stay ours — we
 * hold our own sheets and the dice authority (BCDice via DicePort, ADR-0013;
 * NativeDice as fallback) reads them to resolve checks. BCDice judges, it does
 * not own the card.
 *
 * This is deliberately READ-ONLY: there is no write port and no `write_card`
 * tool. The dice authority is the sole sheet authority; the AIDM only reads
 * (ADR-0001/0002). Writes go through the separate `CardWriter` seam.
 */
/** The campaign's rule system (one id type — ADR-0019). */
export type DiceSystem = RuleSystem;

/** The sheet, one shape per system (ADR-0019, src/domain/sheet.ts). */
export type { CharacterSheet, Coc7Sheet, Dnd5eSheet } from "../domain/sheet.js";

export interface CardStore {
  /** The actor's sheet, or `undefined` if it has none on record. */
  read(actor: ActorId): CharacterSheet | undefined;
}
