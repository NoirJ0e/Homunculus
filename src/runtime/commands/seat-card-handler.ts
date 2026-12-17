import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { DiceSystem } from "../../ports/card-store.js";
import type { CardVault, VaultCard } from "../../ports/card-vault.js";
import {
  CardCreationSession,
  type CardCreationSessionTable,
  type StartCardAssistant,
} from "../card-creation-session.js";
import { ruleSystem } from "../../rules/index.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * seat-card-handler.ts — 「带卡入座」(ADR-0016, #88): bring a vault card to
 * this campaign. The card is COPIED into a card room — its system's builder
 * restored from it (#132; CoC7: characteristics locked) — and from there it is the ordinary
 * ADR-0012 path: 提交审卡 against this campaign's legality, fix persona or
 * skills with the assistant if it doesn't fit, bind on pass. Nothing done
 * here touches the vault's original.
 */
export interface SeatCardDeps {
  readonly sessionTable: CardCreationSessionTable;
  readonly vault: CardVault;
  /** Open the player's card room for the campaign (and send the page there). */
  readonly createThread: (channelId: string, name: string) => Promise<string>;
  readonly resolveActor: (invokerId: string) => ActorId;
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  readonly systemFor: (event: CommandEvent) => DiceSystem;
  readonly startAssistant: StartCardAssistant;
  readonly postOnboarding: (room: string, text: string) => Promise<void>;
  readonly reply: (text: string) => Promise<void>;
  readonly rng?: () => number;
}

/** The card, as the assistant is told it (it can't see the panel): the
 *  persona, then the sheet as its system renders it (#131). */
export function describeVaultCard(card: VaultCard): string {
  const p = card.soul.personaCore;
  return [
    `名字：${p.name}`,
    ...(p.background ? [`背景：${p.background}`] : []),
    `性格：${p.temperament}`,
    `目标：${p.goals.join("；")}`,
    ...(p.voice ? [`说话方式：${p.voice}`] : []),
    ...ruleSystem(card.sheet.system).sheet.summary(card.sheet),
    "（属性已锁定，不能改。）",
  ].join("\n");
}

export function createSeatCardHandler(deps: SeatCardDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const card = deps.vault.get(event.options["card"] ?? "");
    if (!card) {
      await deps.reply("卡库里没有这张卡。");
      return;
    }
    const system = deps.systemFor(event);
    if (card.system !== system) {
      await deps.reply(
        `「${card.soul.personaCore.name}」是 ${card.system} 的卡，这个团用的是 ${system}。`,
      );
      return;
    }
    // The card comes back as its system's builder (#132), or not at all.
    const p = card.soul.personaCore;
    const rules = ruleSystem(system);
    const chargen = rules.capabilities.seat
      ? rules.chargen?.restore(deps.rng ?? Math.random, {
          persona: {
            name: p.name,
            background: p.background ?? "",
            temperament: p.temperament,
            goals: p.goals,
            voice: p.voice ?? "",
          },
          sheet: card.sheet,
        })
      : undefined;
    if (!chargen) {
      await deps.reply(`暂时不能带卡入座 ${rules.shortLabel} 的团。`);
      return;
    }
    const campaign = deps.resolveCampaign(event);
    const room = await deps.createThread(event.channelId, `开卡-${event.invokerId}`);
    const session = new CardCreationSession({
      threadId: room,
      actorId: deps.resolveActor(event.invokerId),
      campaignId: campaign,
      system,
      deliver: deps.startAssistant(room, { system, chargen, campaign }),
      chargen,
      fromVault: card.id,
    });
    deps.sessionTable.bind(session);
    session.changed();
    session.deliver(`【带卡入座】玩家从卡库带来了这张卡：\n${describeVaultCard(card)}`);
    await deps.postOnboarding(
      room,
      `你带来了卡库里的「${p.name}」。点「提交审卡」按这个团的规矩审；不合适的话，和开卡向导一起改人设或技能（属性不能改）。这里的修改只影响这个团里的这张卡，卡库里的原卡不变。`,
    );
  };
}
