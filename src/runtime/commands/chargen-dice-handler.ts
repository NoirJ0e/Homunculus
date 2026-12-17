import type { CommandEvent, CommandHandler } from "./command-router.js";
import type { CardCreationSessionTable } from "../card-creation-session.js";

/**
 * chargen-dice-handler.ts — the card panel's buttons (#84; any system's,
 * #132): `chargen {action, arg}`, an action/arg pair the builder's snapshot
 * offered (CoC7: 「掷属性」 = roll, 「选第 N 版」 = choose N). The dice are the
 * PLAYER's — the open-card assistant has no roll tool, so it can't roll for
 * them or quietly re-roll a bad set. The result goes into the room's record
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
    if (!session) {
      await deps.reply("这里没有进行中的开卡。");
      return;
    }
    const r = session.chargen.panel(event.options["action"] ?? "", event.options["arg"]);
    if (!r.ok) {
      await deps.reply(r.text);
      return;
    }
    session.changed();
    await deps.post(room, `🎲 ${r.text}`);
    session.deliver(`【掷骰】${r.text}`);
  };
}
