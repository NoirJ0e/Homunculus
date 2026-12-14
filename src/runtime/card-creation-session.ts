import type { ActorId, CampaignId } from "../domain/ids.js";
import { createSoul, type Soul } from "../domain/soul.js";
import type { CharacterSheet, DiceSystem } from "../ports/card-store.js";
import type { ChargenSnapshot, Coc7Chargen } from "./coc7-chargen.js";

/**
 * card-creation-session.ts — the command-driven open-card session, keyed by
 * threadId (ADR-0012 Phase 5, #34).
 *
 * Open-card threads have NO topic, so they cannot be routed by the dispatcher's
 * topic resolver (ADR-0011). Instead `/create-character-card` (the slash-command
 * control surface, #31) deterministically BINDS `threadId → session` here; the
 * dispatcher then short-circuits any message in a bound thread straight to that
 * session's assistant — never to topic routing, never to another player's
 * session (per-player thread = natural isolation).
 *
 * The session holds the open-card assistant's `deliver` seam (streaming input to
 * the live `query()`; the live wiring is the HITL glue) and the PENDING drafts
 * the assistant produces. Drafts are held here, NOT bound to any store — binding
 * happens at verify-pass (#35); this slice only produces + holds them. Pure +
 * fully unit-tested with a recording `deliver` stub.
 */

/** The PENDING drafts an open-card session accumulates before verify-bind. */
export interface CardDrafts {
  /** Always "pending" in this slice — verify-bind (#35) is what promotes them. */
  readonly status: "pending";
  /** The narrative persona draft (held, not yet saved to a SoulStore). */
  readonly soul?: Soul;
  /** The mechanical-values draft (held, not yet written via CardWriter). */
  readonly sheet?: CharacterSheet;
  /** A CoC7 card built in stages (#84): where it stands, for the panel's
   *  dice buttons and point budgets. */
  readonly chargen?: ChargenSnapshot;
}

export interface CardCreationSessionInit {
  readonly threadId: string;
  /** The actor id this card will bind to at verify-pass. */
  readonly actorId: ActorId;
  /** The campaign the card is made at; absent = a vault card, made outside
   *  any campaign (ADR-0016). */
  readonly campaignId?: CampaignId;
  /** The rule system, when known up front (a vault card picks it first). */
  readonly system?: DiceSystem;
  /** Hand a thread message to the open-card assistant (streaming input). */
  readonly deliver: (text: string) => void;
  /** CoC7 (#84): the staged builder. Present → the drafts ARE its state (the
   *  assistant's tools and the panel's dice buttons drive it); absent → the
   *  assistant holds whole drafts via `hold_card` (D&D5e). */
  readonly chargen?: Coc7Chargen;
  /** The vault card this room is seating (#88) — the card is already in the
   *  vault, so passing review must not store it again (#89). */
  readonly fromVault?: string;
}

export class CardCreationSession {
  readonly threadId: string;
  readonly actorId: ActorId;
  readonly campaignId: CampaignId | undefined;
  readonly system: DiceSystem | undefined;
  readonly chargen: Coc7Chargen | undefined;
  readonly fromVault: string | undefined;
  private readonly assistantDeliver: (text: string) => void;
  /** Told the drafts after every change (the table wires it: the page's live draft). */
  onChange: ((drafts: CardDrafts) => void) | undefined;
  private soulDraft: Soul | undefined;
  private sheetDraft: CharacterSheet | undefined;

  constructor(init: CardCreationSessionInit) {
    this.threadId = init.threadId;
    this.actorId = init.actorId;
    this.campaignId = init.campaignId;
    this.system = init.system;
    this.assistantDeliver = init.deliver;
    this.chargen = init.chargen;
    this.fromVault = init.fromVault;
  }

  /** The staged builder moved (a tool call or a dice button): push the drafts. */
  changed(): void {
    this.onChange?.(this.drafts);
  }

  /** Stream a thread message to the open-card assistant. */
  deliver(text: string): void {
    this.assistantDeliver(text);
  }

  /** Hold the narrative persona draft PENDING (bound at verify-pass, #35). */
  holdSoulDraft(soul: Soul): void {
    this.soulDraft = soul;
    this.onChange?.(this.drafts);
  }

  /** Hold the mechanical-values draft PENDING (bound at verify-pass, #35). */
  holdSheetDraft(sheet: CharacterSheet): void {
    this.sheetDraft = sheet;
    this.onChange?.(this.drafts);
  }

  /** The drafts held so far. `status` is always "pending" in this slice. */
  get drafts(): CardDrafts {
    if (this.chargen) {
      const snap = this.chargen.snapshot();
      const chars = snap.characteristics;
      return {
        status: "pending",
        ...(snap.persona && { soul: createSoul(this.actorId, snap.persona) }),
        ...(chars && {
          sheet: {
            system: "coc7",
            ...(snap.occupation && { occupation: snap.occupation }),
            attributes: { ...chars },
            skills: { ...snap.skills },
            sanity: snap.sanity!,
            luck: snap.luck!,
          },
        }),
        chargen: snap,
      };
    }
    return {
      status: "pending",
      ...(this.soulDraft !== undefined ? { soul: this.soulDraft } : {}),
      ...(this.sheetDraft !== undefined ? { sheet: this.sheetDraft } : {}),
    };
  }
}

/**
 * The session table the command handler writes and the dispatcher reads. Keyed
 * by threadId so a message in a bound thread routes to exactly its session.
 */
export class CardCreationSessionTable {
  private readonly byThread = new Map<string, CardCreationSession>();

  /** `onDrafts`: every bound session's draft changes, by room (pushed to the page). */
  constructor(private readonly onDrafts?: (threadId: string, drafts: CardDrafts) => void) {}

  /** Register a session under its threadId. */
  bind(session: CardCreationSession): void {
    session.onChange = (d) => this.onDrafts?.(session.threadId, d);
    this.byThread.set(session.threadId, session);
  }

  /** The session bound to a thread, or undefined for an unbound thread. */
  get(threadId: string): CardCreationSession | undefined {
    return this.byThread.get(threadId);
  }

  /** Remove a session (the player closed the card panel). */
  delete(threadId: string): void {
    this.byThread.delete(threadId);
  }
}
