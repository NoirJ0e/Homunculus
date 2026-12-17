import { actorId } from "../../domain/ids.js";
import type { DiceSystem } from "../../ports/card-store.js";
import type { CardVault } from "../../ports/card-vault.js";
import { CardCreationSession, type CardCreationSessionTable } from "../card-creation-session.js";
import type { Coc7Chargen } from "../coc7-chargen.js";
import type { VerifiableCard } from "../card-verifier.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import { DEFAULT_SYSTEM } from "../../rules/index.js";

/**
 * vault-card-handlers.ts — making a card OUTSIDE any campaign (ADR-0016, #86).
 *
 *   new-card  { system }  open a fresh vault card room: the staged builder + the
 *                         open-card assistant with no campaign context.
 *   save-card             in that room: once the card is complete, put it in
 *                         the player's vault and send the page home. No
 *                         verifier — the builder already kept the numbers legal;
 *                         a campaign judges fit when the card is seated.
 */

/** Rule systems a vault card can be made in today (D&D5e's human chargen is
 *  not staged yet — ADR-0016). */
export const VAULT_SYSTEMS: readonly DiceSystem[] = ["coc7"];

export const VAULT_ONBOARDING_MESSAGE =
  "这张卡不属于任何团，开好后会存进你的卡库，以后可以带去不同的团。和开卡向导聊聊你想要什么样的人物、什么年代；属性自己点上面的「掷属性」（最多 3 次，选一版），也可以让向导帮你手动分配。人设、属性、技能都齐了就点「存入卡库」。";

export interface NewCardDeps {
  readonly sessionTable: CardCreationSessionTable;
  /** A fresh card room id (a vault room — not inside any campaign). */
  readonly newRoom: () => string;
  /** Send the page that asked into the new room. */
  readonly goto: (room: string) => void;
  readonly chargen: (system: DiceSystem) => Coc7Chargen;
  /** Start the open-card assistant for the room, with no campaign. */
  readonly startAssistant: (room: string) => (text: string) => void;
  readonly post: (room: string, text: string) => Promise<void>;
  readonly reply: (text: string) => Promise<void>;
}

export function createNewCardHandler(deps: NewCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const system = (event.options["system"] ?? DEFAULT_SYSTEM) as DiceSystem;
    if (!VAULT_SYSTEMS.includes(system)) {
      await deps.reply(`暂时只能单独开 ${VAULT_SYSTEMS.join("、")} 的卡。`);
      return;
    }
    const room = deps.newRoom();
    const session = new CardCreationSession({
      threadId: room,
      // #114 — the card is the invoker's.
      actorId: actorId(event.invokerId),
      system,
      deliver: deps.startAssistant(room),
      chargen: deps.chargen(system),
    });
    deps.sessionTable.bind(session);
    session.changed();
    deps.goto(room);
    await deps.post(room, VAULT_ONBOARDING_MESSAGE);
  };
}

export interface SaveCardDeps {
  readonly sessionTable: CardCreationSessionTable;
  readonly vault: CardVault;
  readonly newId: () => string;
  readonly now: () => Date;
  /** Stop the room's assistant. */
  readonly closeAssistant: (room: string) => void;
  /** Send the page home (the vault list is there). */
  readonly goHome: (room: string) => void;
  readonly reply: (text: string) => Promise<void>;
}

export function createSaveCardHandler(deps: SaveCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const room = event.threadId ?? event.channelId;
    const session = deps.sessionTable.get(room);
    if (!session?.chargen || session.campaignId !== undefined) {
      await deps.reply("这里不是卡库的开卡房间。");
      return;
    }
    const done = session.chargen.finish();
    if (!done.ok) {
      await deps.reply(`还不能存：${done.text}`);
      return;
    }
    const { soul, sheet } = session.drafts;
    const id = deps.newId();
    deps.vault.save({
      id,
      system: session.system ?? DEFAULT_SYSTEM,
      createdAt: deps.now().toISOString(),
      soul: soul!,
      sheet: sheet!,
    });
    await deps.reply(`已存入卡库：${done.result.persona.name}。`);
    deps.sessionTable.delete(room);
    deps.closeAssistant(room);
    deps.goHome(room);
  };
}

/**
 * #89 — a card made at a campaign is the player's too: the first time it
 * passes review, a copy goes to the vault (origin = that campaign). A seated
 * vault card is already there, and a re-review doesn't store it twice.
 */
export function createVaultOnPass(deps: {
  readonly sessionFor: (room: string) => CardCreationSession | undefined;
  readonly vault: CardVault;
  readonly newId: () => string;
  readonly now: () => Date;
  readonly systemFor: (event: CommandEvent) => DiceSystem;
  readonly campaignOf: (event: CommandEvent) => string;
}): (event: CommandEvent, card: VerifiableCard) => void {
  const stored = new WeakSet<CardCreationSession>();
  return (event, card) => {
    const session = deps.sessionFor(event.threadId ?? event.channelId);
    if (!session || session.fromVault !== undefined || stored.has(session)) return;
    stored.add(session);
    deps.vault.save({
      id: deps.newId(),
      system: deps.systemFor(event),
      createdAt: deps.now().toISOString(),
      origin: deps.campaignOf(event),
      soul: card.soul,
      sheet: card.sheet,
    });
  };
}
