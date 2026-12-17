import { actorId } from "../../domain/ids.js";
import type { DiceSystem } from "../../ports/card-store.js";
import type { CardVault } from "../../ports/card-vault.js";
import {
  CardCreationSession,
  noChargenMessage,
  type CardCreationSessionTable,
  type StartCardAssistant,
} from "../card-creation-session.js";
import type { VerifiableCard } from "../card-verifier.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import { DEFAULT_SYSTEM, RULE_SYSTEMS, ruleSystem } from "../../rules/index.js";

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

export interface NewCardDeps {
  readonly sessionTable: CardCreationSessionTable;
  /** A fresh card room id (a vault room — not inside any campaign). */
  readonly newRoom: () => string;
  /** Send the page that asked into the new room. */
  readonly goto: (room: string) => void;
  /** Start the open-card assistant for the room, with no campaign. */
  readonly startAssistant: StartCardAssistant;
  readonly post: (room: string, text: string) => Promise<void>;
  readonly reply: (text: string) => Promise<void>;
  /** The builder's dice (default `Math.random`). */
  readonly rng?: () => number;
}

export function createNewCardHandler(deps: NewCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const system = (event.options["system"] ?? DEFAULT_SYSTEM) as DiceSystem;
    if (!ruleSystem(system).capabilities.vault) {
      const ok = RULE_SYSTEMS.filter((r) => r.capabilities.vault).map((r) => r.shortLabel);
      await deps.reply(`暂时只能单独开 ${ok.join("、")} 的卡。`);
      return;
    }
    const rules = ruleSystem(system);
    const chargen = rules.chargen?.create(deps.rng ?? Math.random, "player");
    if (!rules.chargen || !chargen) {
      await deps.reply(noChargenMessage(rules.shortLabel));
      return;
    }
    const room = deps.newRoom();
    const session = new CardCreationSession({
      threadId: room,
      // #114 — the card is the invoker's.
      actorId: actorId(event.invokerId),
      system,
      deliver: deps.startAssistant(room, { system, chargen }),
      chargen,
    });
    deps.sessionTable.bind(session);
    session.changed();
    deps.goto(room);
    await deps.post(room, rules.chargen.onboarding.vault);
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
    if (!session || session.campaignId !== undefined) {
      await deps.reply("这里不是卡库的开卡房间。");
      return;
    }
    const done = session.finish();
    if (!done.ok) {
      await deps.reply(`还不能存：${done.reason}`);
      return;
    }
    const { soul, sheet } = done.card;
    const id = deps.newId();
    deps.vault.save({
      id,
      system: session.system,
      createdAt: deps.now().toISOString(),
      soul,
      sheet,
    });
    await deps.reply(`已存入卡库：${soul.personaCore.name}。`);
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
