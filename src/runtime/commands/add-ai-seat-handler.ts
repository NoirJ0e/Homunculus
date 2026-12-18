import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { RuleSystem } from "../../domain/campaign.js";
import type { SoulStore } from "../../ports/soul-store.js";
import type { CardWriter } from "../../ports/card-writer.js";
import type { RosterStore } from "../../ports/roster-store.js";
import type { RosterEntry } from "../../domain/card-lifecycle.js";
import type { CampaignLegality, CardVerifierLlm } from "../../runtime/card-verifier.js";
import { addAiSeat, type AiReviser } from "../../runtime/ai-seat.js";
import type { VerifiableCard } from "../../runtime/card-verifier.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import { findPresetArchetype } from "../../genesis/soul-genesis.js";
import { actorId as brandActor } from "../../domain/ids.js";
import type { CardVault } from "../../ports/card-vault.js";
import type { PastCampaign } from "../../domain/recollection.js";
import { ruleSystem } from "../../rules/index.js";

/**
 * add-ai-seat-handler.ts — the owner-facing `/add-ai-seat` handler (ADR-0012 修正,
 * #37), wired into #31's router as an OWNER-scoped registration. It is the prep-
 * time way an owner adds an AI teammate seat to the party.
 *
 * THE POINT (the漏洞 this slice plugs): the AI seat is NOT exempt from review. It
 * runs the SAME create→verify→bind path as a human via {@link addAiSeat} —
 * genesis draft → the SAME provenance-agnostic verifier (#35) → capped automated
 * revise loop → on pass BIND (soul saved + sheet written + roster markApproved),
 * on cap-exhaustion notify the owner (NO bind). On a successful bind this handler
 * also appends an APPROVED `ai` {@link RosterEntry} so the open-gate guard counts
 * it and the AIDM runner loads it (`assembleAidmCast`).
 *
 * Headless: every collaborator (verifier LLM, reviser, stores, reply) is an
 * injected seam.
 */

export interface AddAiSeatDeps {
  /** Resolve the campaign the command targets (channel → campaign). */
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  /** The actor id the new AI seat binds to (e.g. from a `name` option). */
  readonly resolveActor: (event: CommandEvent) => ActorId;
  /** Read the campaign's authoritative legality NOW (setup knobs + exceptions). */
  readonly legality: (event: CommandEvent) => CampaignLegality;
  /**
   * The campaign's rule system. Its sheet module (#131) gives the preset the
   * request names, the default archetype (a CoC seat is an investigator, not a
   * D&D "战士", #47) and that archetype's sheet (a 医生 rolls 医学).
   */
  readonly systemFor: (event: CommandEvent) => RuleSystem;
  /** The SAME provenance-agnostic verifier the human path uses (#35). */
  readonly verifierLlm: (event: CommandEvent) => CardVerifierLlm;
  /** Automated reviser seam (LLM in prod, stub in tests). */
  readonly reviser: AiReviser;
  /** The campaign's soul store (souls are per campaign, ADR-0012). */
  readonly soulStoreFor: (campaign: CampaignId) => SoulStore;
  readonly cardWriter: CardWriter;
  readonly rosterStore: RosterStore;
  /** Reply to the invoking owner (live: interaction reply; tests: recorder). */
  readonly reply: (text: string) => Promise<void>;
  /** Cap on automated revise attempts before owner fallback. */
  readonly maxRevisions?: number;
  /**
   * #82 — the card-creation agent for this campaign, if its system has one
   * (live: CoC7). Gets the owner's free-text request as typed ("我想要个多金的
   * 侦探", #83) — absent means "you choose". Resolving `undefined` falls back
   * to the preset.
   */
  readonly chargen?: (
    event: CommandEvent,
    actor: ActorId,
    request: string | undefined,
  ) => Promise<VerifiableCard | undefined> | undefined;
  /**
   * #159 — AI teammates keep a card of their own, in the adder's vault but
   * never shown as the vault: a new seat saves one (id = its seat id), and
   * `card` (option) brings an existing one to the table — reviewed again like
   * any seat, its past campaigns seeded into its recollection here.
   */
  readonly aiCards?: {
    readonly vaultFor: (event: CommandEvent) => CardVault;
    readonly now: () => Date;
    readonly seedPast: (
      campaign: CampaignId,
      actor: ActorId,
      past: readonly PastCampaign[],
    ) => void;
  };
}

/** #48 — at most this many seats from one command (no runaway batch). */
export const MAX_AI_SEATS = 5;

/** One seat's outcome inside a batch. */
interface SeatOutcome {
  readonly bound: boolean;
  readonly name?: string;
  readonly revisions: number;
  /** What the verifier / reviser said when it didn't bind. */
  readonly why?: string;
}

export function createAddAiSeatHandler(deps: AddAiSeatDeps): CommandHandler {
  /** One seat: draft → the SAME verifier → capped revise → bind (#37). */
  const seatOne = async (
    event: CommandEvent,
    request: string | undefined,
    notify: (text: string) => Promise<void>,
  ): Promise<SeatOutcome> => {
    const campaign = deps.resolveCampaign(event);
    const actor = deps.resolveActor(event);
    const system = deps.systemFor(event);
    const rules = ruleSystem(system).sheet;
    const archetype =
      (request && findPresetArchetype(request, system)) ?? request ?? rules.defaultArchetype;

    const result = await addAiSeat({
      campaignId: campaign,
      actorId: actor,
      archetype,
      sheet: rules.presets[archetype] ?? rules.defaultSheet(),
      legality: deps.legality(event),
      verifierLlm: deps.verifierLlm(event),
      reviser: deps.reviser,
      soulStore: deps.soulStoreFor(campaign),
      cardWriter: deps.cardWriter,
      rosterStore: deps.rosterStore,
      notifyOwner: notify,
      ...(deps.maxRevisions !== undefined ? { maxRevisions: deps.maxRevisions } : {}),
      ...(deps.chargen && {
        draft: async () => deps.chargen?.(event, actor, request),
      }),
    });
    // Not bound: the seat is intentionally NOT added to the roster.
    if (!result.bound) return { bound: false, revisions: result.revisions };

    // #159 — and a card of its own, hidden from the vault: the same teammate,
    // campaign after campaign.
    if (deps.aiCards && result.card)
      deps.aiCards.vaultFor(event).save({
        id: actor,
        kind: "ai",
        system: result.card.sheet.system,
        createdAt: deps.aiCards.now().toISOString(),
        origin: campaign,
        soul: result.card.soul,
        sheet: result.card.sheet,
      });

    // Bound: append (or upsert) an APPROVED ai seat so the open-gate guard counts
    // it and the AIDM runner loads its persisted soul. (Read and write happen in
    // one tick, so seats finishing together don't overwrite each other.)
    const existing = deps.rosterStore.get(campaign) ?? [];
    const seat: RosterEntry = { actorId: actor, kind: "ai", approved: true };
    deps.rosterStore.set(campaign, [...existing.filter((e) => e.actorId !== actor), seat]);
    const name = deps.soulStoreFor(campaign).load(actor)?.personaCore.name ?? actor;
    return { bound: true, name, revisions: result.revisions };
  };

  /** #159 — bring one of the invoker's AI teammates to this table. */
  const seatCard = async (event: CommandEvent, id: string): Promise<void> => {
    const ai = deps.aiCards;
    const card = ai?.vaultFor(event).get(id);
    const campaign = deps.resolveCampaign(event);
    const system = deps.systemFor(event);
    if (!ai || !card || card.kind !== "ai") return deps.reply("没有这个 AI 队友。");
    const name = card.soul.personaCore.name;
    if (card.sealed) return deps.reply(`「${name}」已经不在了。`);
    if (card.system !== system)
      return deps.reply(`「${name}」是 ${card.system} 的队友，这个团用的是 ${system}。`);
    const actor = brandActor(card.id);
    if ((deps.rosterStore.get(campaign) ?? []).some((e) => e.actorId === actor))
      return deps.reply(`「${name}」已经在这一桌了。`);

    const result = await addAiSeat({
      campaignId: campaign,
      actorId: actor,
      archetype: ruleSystem(system).sheet.defaultArchetype,
      sheet: card.sheet,
      legality: deps.legality(event),
      verifierLlm: deps.verifierLlm(event),
      reviser: deps.reviser,
      soulStore: deps.soulStoreFor(campaign),
      cardWriter: deps.cardWriter,
      rosterStore: deps.rosterStore,
      notifyOwner: deps.reply,
      ...(deps.maxRevisions !== undefined ? { maxRevisions: deps.maxRevisions } : {}),
      // The card as it is (a copy, ADR-0016), under its own id.
      draft: async () => ({ soul: { ...card.soul, id: actor }, sheet: card.sheet }),
    });
    if (!result.bound) return;
    const existing = deps.rosterStore.get(campaign) ?? [];
    deps.rosterStore.set(campaign, [
      ...existing.filter((e) => e.actorId !== actor),
      { actorId: actor, kind: "ai", approved: true },
    ]);
    if (card.past && card.past.length > 0) ai.seedPast(campaign, actor, card.past);
    await deps.reply(`AI 队友「${name}」回来了，已过审并加入名单。`);
  };

  return async (event: CommandEvent): Promise<void> => {
    const fromCard = event.options["card"]?.trim();
    if (fromCard) return seatCard(event, fromCard);
    // #83 — a free-text wish ("我想要个多金的侦探"); `archetype` is the older
    // name for the same option. The chargen reads it whole; the preset path can
    // only use a preset name found inside it.
    const request = (event.options["request"] ?? event.options["archetype"])?.trim() || undefined;
    const asked = Math.floor(Number(event.options["count"] ?? 1));
    const count = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), MAX_AI_SEATS) : 1;

    if (count === 1) {
      const one = await seatOne(event, request, deps.reply);
      if (one.bound)
        await deps.reply(
          `AI 队友「${one.name}」已过审并绑定，已加入名单（${one.revisions} 次改写）。`,
        );
      return;
    }

    // #48 — a batch: each seat its own draft → verify → bind, in parallel; a
    // failure skips only that seat. Unless the wish already names one, each
    // seat leans toward a different occupation so the party isn't N copies.
    const rules = ruleSystem(deps.systemFor(event)).sheet;
    const spread = Object.keys(rules.presets).filter((k) => k !== rules.defaultArchetype);
    const named = request !== undefined && findPresetArchetype(request, deps.systemFor(event));
    const wishFor = (i: number): string | undefined => {
      if (named || spread.length === 0) return request;
      const lean = `职业倾向：${spread[i % spread.length]}（这一队 ${count} 个人，彼此职业不同）`;
      return request ? `${request}；${lean}` : lean;
    };
    await deps.reply(`开始生成 ${count} 个 AI 队友，每个都要开卡、审卡，需要一会儿。`);
    const outcomes = await Promise.all(
      Array.from({ length: count }, async (_, i): Promise<SeatOutcome> => {
        let why: string | undefined;
        const one = await seatOne(event, wishFor(i), async (text) => void (why = text));
        return why === undefined ? one : { ...one, why };
      }),
    );
    const bound = outcomes.filter((o) => o.bound);
    const failed = outcomes.filter((o) => !o.bound);
    await deps.reply(
      [
        `已加入 ${bound.length}/${count} 个 AI 队友${bound.length > 0 ? `：${bound.map((o) => o.name).join("、")}` : ""}。`,
        ...(failed.length > 0
          ? [
              `${failed.length} 个没过审（改写到上限），没有加入名单：`,
              ...failed.map((o) => `- ${o.why ?? "原因不明"}`),
            ]
          : []),
      ].join("\n"),
    );
  };
}
