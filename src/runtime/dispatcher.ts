/**
 * dispatcher.ts — the single-process "room → role → query" router (ADR-0011,
 * re-cut for the Web substrate by ADR-0014).
 *
 * A ROOM is one conversation surface (a scene page, the lobby, a card panel).
 * The caller already knows a room's routing — the page's URL says which campaign,
 * scene and role it is — so routing is handed in explicitly; there is no topic
 * lookup. The dispatcher keeps the active-query table: no live query for the room
 * → spin up the role's runner; one exists → hand it the message.
 *
 * The dispatcher imports no transport and no Agent SDK: runners and the
 * card-session lookup cross a constructor seam, so it is tested headless.
 */
import type { HumanTurn } from "../ports/human-inbox.js";

export type Role = "aidm" | "concierge" | "cardcreation";

/** Which campaign / scene / role a room belongs to. */
export interface Routing {
  readonly campaign: string;
  readonly role: Role;
  readonly scene?: string;
}

/** One human message into a room (OOC never gets here — the substrate drops it). */
export interface RoomMessage {
  readonly room: string;
  readonly userId: string;
  readonly turn: HumanTurn;
}

/** What a query runner is told when the dispatcher spins it up. */
export interface QueryRunnerContext {
  readonly room: string;
  readonly routing: Routing;
  /** The message that triggered the spin-up; absent for an explicit start (開場). */
  readonly firstMessage?: RoomMessage;
}

/** A live query's handle: the dispatcher only hands later messages to it. */
export interface QueryHandle {
  deliver(message: RoomMessage): void;
}

/** Starts one query for a role and returns its handle. */
export type QueryRunner = (ctx: QueryRunnerContext) => QueryHandle;

/** A bound open-card session, as the dispatcher sees it (#34). */
export interface CardSessionHandle {
  /** Stream a message's text to the open-card assistant. */
  deliver(text: string): void;
}

export interface DispatcherDeps {
  readonly runConciergeQuery: QueryRunner;
  readonly runAidmQuery: QueryRunner;
  readonly runCardCreationQuery: QueryRunner;
  /** Tear down a query's SDK session (called on close). */
  readonly deleteSession: (room: string) => void;
  /**
   * #34 — a room bound to an open-card session (by `/create-character-card`)
   * short-circuits routing: its text goes straight to that session.
   */
  readonly cardSessionFor?: (room: string) => CardSessionHandle | undefined;
}

export class Dispatcher {
  private readonly active = new Map<string, QueryHandle>();

  constructor(private readonly deps: DispatcherDeps) {}

  /** Route one human message to its room's query, spinning one up if needed. */
  deliver(routing: Routing, message: RoomMessage): void {
    const cardSession = this.deps.cardSessionFor?.(message.room);
    if (cardSession) {
      if (message.turn.kind === "prose") cardSession.deliver(message.turn.prose);
      return;
    }

    const existing = this.active.get(message.room);
    if (existing) return existing.deliver(message);

    // #33 OPEN GATE: an aidm room never auto-starts on a plain message — only
    // the owner's start-game (via `startAidm`) opens the table.
    if (routing.role === "aidm") return;

    this.active.set(
      message.room,
      this.runnerFor(routing.role)({ room: message.room, routing, firstMessage: message }),
    );
  }

  /**
   * #33 OPEN GATE — explicitly start the AIDM for a room (the start-game handler
   * calls this after its all-approved roster guard). Idempotent.
   */
  startAidm(room: string, routing: Routing): void {
    if (this.active.has(room)) return;
    this.active.set(room, this.deps.runAidmQuery({ room, routing }));
  }

  /** Whether a room has a live query (e.g. the table's AIDM has started). */
  isActive(room: string): boolean {
    return this.active.has(room);
  }

  /** Tear a room's query down (a closed card panel). No-op when none is live. */
  close(room: string): void {
    if (!this.active.delete(room)) return;
    this.deps.deleteSession(room);
  }

  private runnerFor(role: Role): QueryRunner {
    switch (role) {
      case "concierge":
        return this.deps.runConciergeQuery;
      case "aidm":
        return this.deps.runAidmQuery;
      case "cardcreation":
        return this.deps.runCardCreationQuery;
    }
  }
}
