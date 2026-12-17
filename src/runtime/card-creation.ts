import type { DiceSystem } from "../ports/card-store.js";
import type { PersonaSeed } from "../domain/soul.js";
import { createSoul } from "../domain/soul.js";
import type { CardCreationSession } from "./card-creation-session.js";
import { ruleSystem } from "../rules/index.js";

/**
 * card-creation.ts — the headless seams of the open-card assistant (ADR-0012
 * Phase 5, #34). The live `query()`/LLM that actually chats with the player is
 * the HITL glue (it lives in runners.ts, like the writing assistant); this piece
 * is the unit-tested seam it composes:
 *
 *   - {@link holdInitialDrafts}: turn a settled persona concept into a PENDING
 *     soul + sheet draft held ON THE SESSION (not bound to any store — binding
 *     is verify-pass, #35).
 *
 * STAT GENERATION (#43, ADR-0013): the sheet starts as the system's preset for
 *   the chatted archetype (`ruleSystem(system).sheet`, #131 — the standard
 *   builds and presets live with each system); the live open-card assistant
 *   personalises it in-conversation. Cards stay ours — BCDice judges, never owns.
 */

/** The persona "开卡向导" under which open-card assistant replies are posted. */
export const CARD_ASSISTANT_PERSONA = "开卡向导";

/**
 * Hold a PENDING soul + sheet draft on the session from a settled persona
 * concept. The soul takes the session's actor id (so verify-bind, #35, can save
 * it under the right actor); the sheet is the campaign SYSTEM's build for the
 * chatted archetype (CoC7 occupation / D&D5e class — the system baseline when
 * unknown or absent), and a D&D5e race replaces the table's placeholder (#66
 * live: a 半精灵游侠 was drafted as 人类战士). A CoC7 sheet never takes a race.
 * Nothing is persisted here — the drafts live on the session until verify-pass.
 */
export function holdInitialDrafts(
  session: CardCreationSession,
  persona: PersonaSeed,
  system: DiceSystem,
  build: {
    readonly archetype?: string;
    readonly race?: string;
    /** D&D5e: chosen skill proficiencies, added to the class build's. */
    readonly proficiencies?: readonly string[];
    /** CoC7: skill values that override the occupation build's. */
    readonly skills?: Readonly<Record<string, number>>;
  } = {},
): void {
  session.holdSoulDraft(createSoul(session.actorId, persona));
  const rules = ruleSystem(system).sheet;
  const sheet =
    (build.archetype !== undefined ? rules.presets[build.archetype] : undefined) ??
    rules.defaultSheet();
  session.holdSheetDraft(
    sheet.system === "dnd5e"
      ? {
          ...sheet,
          ...(build.race !== undefined && { race: build.race }),
          ...(build.proficiencies !== undefined && {
            proficiencies: [...new Set([...(sheet.proficiencies ?? []), ...build.proficiencies])],
          }),
        }
      : { ...sheet, skills: { ...sheet.skills, ...build.skills } },
  );
}
