import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { CharacterSheet } from "../../ports/card-store.js";
import type { SoulStore } from "../../ports/soul-store.js";
import type { CardWriter } from "../../ports/card-writer.js";
import type { RosterStore } from "../../ports/roster-store.js";
import type { RosterEntry } from "../../domain/card-lifecycle.js";
import type { CampaignLegality, CardVerifierLlm } from "../../runtime/card-verifier.js";
import { addAiSeat, type AiReviser } from "../../runtime/ai-seat.js";
import type { VerifiableCard } from "../../runtime/card-verifier.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import { findPresetArchetype } from "../../genesis/soul-genesis.js";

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
   * The mechanical sheet to attach to the draft, chosen by the RESOLVED archetype
   * (#47 — live: `sheetForArchetype(systemFor(event), archetype)`), so a 游侠 seat
   * gets ranger values and a 医生 a doctor's skills, not one system baseline.
   */
  readonly sheetFor: (event: CommandEvent, archetype: string) => CharacterSheet;
  /**
   * The default genesis archetype when the owner gives no `archetype` option (#47).
   * System-aware (live: `defaultArchetypeFor(systemFor(event))`), so a CoC campaign's
   * empty seat fills with an investigator, NOT a hardcoded D&D "战士".
   */
  readonly defaultArchetype: (event: CommandEvent) => string;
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
}

export function createAddAiSeatHandler(deps: AddAiSeatDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const campaign = deps.resolveCampaign(event);
    const actor = deps.resolveActor(event);
    // #83 — a free-text wish ("我想要个多金的侦探"); `archetype` is the older
    // name for the same option. The chargen reads it whole; the preset path can
    // only use a preset name found inside it.
    const request = (event.options["request"] ?? event.options["archetype"])?.trim() || undefined;
    const archetype =
      (request && findPresetArchetype(request)) ?? request ?? deps.defaultArchetype(event);

    const result = await addAiSeat({
      campaignId: campaign,
      actorId: actor,
      archetype,
      sheet: deps.sheetFor(event, archetype),
      legality: deps.legality(event),
      verifierLlm: deps.verifierLlm(event),
      reviser: deps.reviser,
      soulStore: deps.soulStoreFor(campaign),
      cardWriter: deps.cardWriter,
      rosterStore: deps.rosterStore,
      notifyOwner: deps.reply,
      ...(deps.maxRevisions !== undefined ? { maxRevisions: deps.maxRevisions } : {}),
      ...(deps.chargen && {
        draft: async () => deps.chargen?.(event, actor, request),
      }),
    });

    if (!result.bound) {
      // addAiSeat already notified via notifyOwner (= reply). Nothing else to do;
      // the seat is intentionally NOT added to the roster.
      return;
    }

    // Bound: append (or upsert) an APPROVED ai seat so the open-gate guard counts
    // it and the AIDM runner loads its persisted soul.
    const existing = deps.rosterStore.get(campaign) ?? [];
    const seat: RosterEntry = { actorId: actor, kind: "ai", approved: true };
    const next = [...existing.filter((e) => e.actorId !== actor), seat];
    deps.rosterStore.set(campaign, next);

    const name = deps.soulStoreFor(campaign).load(actor)?.personaCore.name ?? actor;
    await deps.reply(`AI 队友「${name}」已过审并绑定，已加入名单（${result.revisions} 次改写）。`);
  };
}
