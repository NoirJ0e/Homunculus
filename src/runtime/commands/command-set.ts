import type { CommandHandler, CommandRegistration } from "./command-router.js";

/**
 * command-set.ts — the initial slash-command SET per ADR-0012 (#31).
 *
 * ASCII-safe names map to ADR-0012's surfaces:
 *   - create-character-card (player) — 起开卡: launch the player's card-creation thread.
 *   - verify-card           (player) — 交审/复审: kick the verifier feedback loop.
 *   - start-game            (owner)  — /开场: owner-gated AIDM start (roster all-verified guard).
 *   - approve               (owner)  — /批准 <项>: write a verifier exception.
 *   - set-roster            (owner)  — declare the explicit party (who may /create-character-card).
 *   - add-ai-seat           (owner)  — add an AI teammate seat: genesis → SAME verifier → bind (#37).
 *   - set-house-rules       (owner)  — change the table's 村规 before 开场 (ADR-0022 #147).
 *
 * The HANDLERS here are STUBS injected by the caller — real handlers land in the
 * downstream slices (#33–#37). This module only declares the names↔scope wiring
 * and binds the injected handlers into router-ready {@link CommandRegistration}s.
 */

/** The injected stub/real handlers for each command in the set. */
export interface CommandSetHandlers {
  readonly createCharacterCard: CommandHandler;
  readonly verifyCard: CommandHandler;
  readonly closeCard: CommandHandler;
  /** The card panel's 「掷属性」/「选这版」 buttons (#84). */
  readonly chargenDice: CommandHandler;
  /** Make a card outside any campaign / put it in the vault (ADR-0016). */
  readonly newCard: CommandHandler;
  readonly saveCard: CommandHandler;
  /** Bring a vault card to this campaign (#88). */
  readonly seatCard: CommandHandler;
  readonly startGame: CommandHandler;
  readonly approve: CommandHandler;
  readonly setRoster: CommandHandler;
  /** Owner adds an AI teammate seat — same create→verify→bind path (#37). */
  readonly addAiSeat: CommandHandler;
  /** Player pulls the trigger on their own pending check (ADR-0013, #44). */
  readonly check: CommandHandler;
  /** Player makes a free BCDice roll, not tied to a pending check (#44). */
  readonly roll: CommandHandler;
  /** Any seated player pauses the table → held session (#55). */
  readonly pause: CommandHandler;
  /** ADR-0020 #136 — open a campaign from a book on the invoker's shelf. */
  readonly openCampaign: CommandHandler;
  /** ADR-0020 #137 — write a failed book again. */
  readonly retryWriting: CommandHandler;
  /** ADR-0022 #147 — the owner changes the table's 村规 (before 开场). */
  readonly setHouseRules: CommandHandler;
}

/**
 * Build the router-ready command set from the injected handlers. Names and
 * scopes are fixed by ADR-0012; handlers are supplied by the caller (stubs in
 * #31, real ones in #33–#37).
 */
export function createCommandSet(handlers: CommandSetHandlers): CommandRegistration[] {
  return [
    { name: "create-character-card", scope: "player", handler: handlers.createCharacterCard },
    { name: "verify-card", scope: "player", handler: handlers.verifyCard },
    // #66 — leaving your own card panel needs no seat.
    { name: "close-card", scope: "any", handler: handlers.closeCard },
    // #84 — the player's own dice in the card room ({action, arg} from the
    // card panel, #132). "any": a vault card room has no roster (ADR-0016);
    // the dice only touch the room's own card.
    { name: "chargen", scope: "any", handler: handlers.chargenDice },
    // #86 — the player's own vault: no campaign, so no roster to check.
    { name: "new-card", scope: "any", handler: handlers.newCard },
    { name: "save-card", scope: "any", handler: handlers.saveCard },
    // #136 — a new campaign has no roster yet; the shelf is the invoker's own.
    { name: "open-campaign", scope: "any", handler: handlers.openCampaign },
    // #137 — the invoker's own writing job; the writer checks it is theirs.
    { name: "retry-writing", scope: "any", handler: handlers.retryWriting },
    // #88 — like 开卡: only a rostered player takes a seat.
    { name: "seat-card", scope: "player", handler: handlers.seatCard },
    { name: "start-game", scope: "owner", handler: handlers.startGame },
    { name: "approve", scope: "owner", handler: handlers.approve },
    // "any" (not "owner") so it can BOOTSTRAP ownership: owner-scoped commands
    // need a stored owner, but the owner is only recorded BY set-roster — a
    // deadlock if it were owner-gated. The handler self-guards: first caller
    // claims the campaign owner; afterward only that owner may change the roster.
    { name: "set-roster", scope: "any", handler: handlers.setRoster },
    { name: "add-ai-seat", scope: "owner", handler: handlers.addAiSeat },
    // #147 — the table's 村规 are its owner's call (locked once it opens).
    { name: "set-house-rules", scope: "owner", handler: handlers.setHouseRules },
    // #44 — the two roll-trigger commands (ADR-0013). Player-scoped: only a
    // rostered player may roll (the engine still enforces own-check on resolve).
    { name: "check", scope: "player", handler: handlers.check },
    { name: "roll", scope: "player", handler: handlers.roll },
    // #55 — any seated player may pause the table for tonight (→ held session).
    { name: "pause", scope: "player", handler: handlers.pause },
  ];
}
