import type { ActorId, CampaignId } from "../domain/ids.js";
import { createSoul } from "../domain/soul.js";
import type { DiceSystem } from "../ports/card-store.js";
import type { ChargenSnapshot, StagedChargen } from "../rules/index.js";
import type { VerifiableCard } from "./card-verifier.js";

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
 * the live `query()`; the live wiring is the HITL glue) and the card being
 * built — its system's staged builder (#132). Nothing is bound to any store
 * here — binding happens at verify-pass (#35). Pure + fully unit-tested with a
 * recording `deliver` stub.
 */

/** The persona "开卡向导" under which open-card assistant replies are posted. */
export const CARD_ASSISTANT_PERSONA = "开卡向导";

/** The card room's draft, as the page gets it: the builder's generic
 *  snapshot (no system's shape on the wire, #132). */
export interface CardDrafts {
  readonly chargen: ChargenSnapshot;
}

/** What starting a card room's assistant needs (#132): the system whose
 *  prompt it works from, the builder its tools drive, and the campaign the
 *  card is made at (absent = a vault card). */
export interface CardAssistantStart {
  readonly system: DiceSystem;
  readonly chargen: StagedChargen;
  readonly campaign?: CampaignId;
}

/** Start a card room's assistant, getting its streaming `deliver` (live: a
 *  `query()`; tests: a recording stub). */
export type StartCardAssistant = (
  room: string,
  start: CardAssistantStart,
) => (text: string) => void;

/** Said instead of opening a card room when the system has no card creation
 *  yet (#132: no fallback to a whole-card draft). */
export const noChargenMessage = (shortLabel: string): string =>
  `这个系统（${shortLabel}）还不能开卡。`;

export interface CardCreationSessionInit {
  readonly threadId: string;
  /** The actor id this card will bind to at verify-pass. */
  readonly actorId: ActorId;
  /** The campaign the card is made at; absent = a vault card, made outside
   *  any campaign (ADR-0016). */
  readonly campaignId?: CampaignId;
  /** The card's rule system (the campaign's, or what a vault card picked). */
  readonly system: DiceSystem;
  /** Hand a thread message to the open-card assistant (streaming input). */
  readonly deliver: (text: string) => void;
  /** The system's staged builder (#132): the drafts ARE its state — the
   *  assistant's tools and the panel's dice buttons drive it. */
  readonly chargen: StagedChargen;
  /** The vault card this room is seating (#88) — the card is already in the
   *  vault, so passing review must not store it again (#89). */
  readonly fromVault?: string;
}

export class CardCreationSession {
  readonly threadId: string;
  readonly actorId: ActorId;
  readonly campaignId: CampaignId | undefined;
  readonly system: DiceSystem;
  readonly chargen: StagedChargen;
  readonly fromVault: string | undefined;
  private readonly assistantDeliver: (text: string) => void;
  /** Told the drafts after every change (the table wires it: the page's live draft). */
  onChange: ((drafts: CardDrafts) => void) | undefined;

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

  /** The card as it stands, for the page. */
  get drafts(): CardDrafts {
    return { chargen: this.chargen.snapshot() };
  }

  /** The finished card under this session's actor — what is reviewed, stored
   *  and bound — or why it isn't finished yet. */
  finish(): { ok: true; card: VerifiableCard } | { ok: false; reason: string } {
    const done = this.chargen.finish();
    if (!done.ok) return done;
    return { ok: true, card: { soul: createSoul(this.actorId, done.persona), sheet: done.sheet } };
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
