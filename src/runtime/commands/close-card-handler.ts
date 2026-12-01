import type { CommandEvent, CommandHandler } from "./command-router.js";
import type { CardCreationSessionTable } from "../card-creation-session.js";

/**
 * close-card-handler.ts — the player closes their card panel (#66, ADR-0014).
 * Replaces Discord's "thread archived → tear the session down": unbind the
 * room's open-card session (so its text stops short-circuiting to it), stop its
 * assistant, and send the page back to the table.
 */
export interface CloseCardDeps {
  readonly sessionTable: CardCreationSessionTable;
  /** Stop the room's open-card assistant (its streaming query). */
  readonly closeAssistant: (room: string) => void;
  /** Send the player back out of the card room. */
  readonly leave: (room: string) => Promise<void>;
}

export function createCloseCardHandler(deps: CloseCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const room = event.threadId ?? event.channelId;
    deps.sessionTable.delete(room);
    deps.closeAssistant(room);
    await deps.leave(room);
  };
}
