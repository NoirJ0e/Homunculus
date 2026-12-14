import type { CommandEvent, CommandHandler } from "./command-router.js";
import type { CardCreationSessionTable } from "../card-creation-session.js";

/**
 * chargen-dice-handler.ts — the card panel's dice buttons (#84): 「掷属性」
 * (`chargen-roll`) and 「选这版」(`chargen-choose`, option `version`). The dice
 * are the PLAYER's — the open-card assistant has no roll tool, so it can't roll
 * for them or quietly re-roll a bad set. The result goes into the room's record
 * as a dice post, and to the assistant (「【掷骰】…」) so it can weigh in; a
 * refusal (no rolls left, already chosen) comes back to the player.
 */
export interface ChargenDiceDeps {
  readonly sessionTable: CardCreationSessionTable;
  /** Post the roll into the card room's record (as the dice). */
  readonly post: (room: string, text: string) => Promise<void>;
  readonly reply: (text: string) => Promise<void>;
}

export function createChargenDiceHandler(deps: ChargenDiceDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const room = event.threadId ?? event.channelId;
    const session = deps.sessionTable.get(room);
    if (!session?.chargen) {
      await deps.reply("这里没有进行中的开卡。");
      return;
    }
    const r =
      event.name === "chargen-choose"
        ? session.chargen.chooseCharacteristics(Number(event.options["version"]))
        : session.chargen.rollCharacteristics();
    if (!r.ok) {
      await deps.reply(r.text);
      return;
    }
    session.changed();
    await deps.post(room, `🎲 ${r.text}`);
    session.deliver(`【掷骰】${r.text}`);
  };
}
