import type { ActorId, CampaignId, SceneId } from "../../domain/ids.js";
import type { Post } from "../../domain/post.js";
import type { SubstratePort } from "../../ports/substrate.js";
import type { SceneEvent, Speaker } from "./protocol.js";

export type { SceneEvent, Speaker } from "./protocol.js";

/**
 * scene-hub.ts — the Web substrate's event log (ADR-0014).
 *
 * One ROOM per (campaign, scene). Every event published to a room gets a
 * monotonically increasing id and is kept, so a client that (re)connects with
 * a Last-Event-ID is replayed exactly what it missed — "refresh shows history"
 * and "reconnect fills the gap" are the same mechanism.
 *
 * The record survives a restart through a {@link RoomStore} (the file one in
 * production; tests and the web fake keep the default in-memory one): a room
 * is read back the first time it is touched, and its ids go on from where they
 * stopped, so a page that reconnects across the restart is replayed the gap.
 * Only the record is kept — posts and errors. The rest is the live table's
 * state (waiting, presence, a card draft) or navigation (goto, open), which a
 * restart has gone past; for those only the id is noted.
 *
 * ponytail: unbounded — cap when a session gets long enough to matter.
 */

export interface Envelope {
  readonly id: number;
  readonly event: SceneEvent;
}

/** Where a room's record is kept across restarts. */
export interface RoomStore {
  /** Every room with anything on record. */
  rooms(): string[];
  /** A room's record, oldest first, and the last id it handed out. */
  load(room: string): { readonly events: readonly Envelope[]; readonly lastId: number };
  /** Note an id; with the event when it is part of the record. */
  append(room: string, id: number, event?: SceneEvent): void;
}

/** Nothing outlives the process (tests, the web fake). */
export const memoryRoomStore: RoomStore = {
  rooms: () => [],
  load: () => ({ events: [], lastId: 0 }),
  append: () => {},
};

/** The events that make up a room's record — kept across a restart. */
const RECORD: ReadonlySet<SceneEvent["kind"]> = new Set(["post", "error"]);

export const roomOf = (campaign: CampaignId | string, scene: SceneId | string): string =>
  `${campaign}/${scene}`;

export class SceneHub {
  private readonly logs = new Map<string, Envelope[]>();
  private readonly lastIds = new Map<string, number>();
  private stored: readonly string[] | undefined;
  private readonly subs = new Map<string, Set<(e: Envelope) => void>>();
  private readonly echoes = new Map<string, string[]>();

  /**
   * The server shows a human's line the moment it is submitted; the engine
   * re-emits it when it consumes the turn. Record the echo so that re-emit is
   * absorbed instead of showing the line twice.
   */
  noteEcho(room: string, actor: ActorId, prose: string): void {
    const key = `${room}\u0000${actor}`;
    this.echoes.set(key, [...(this.echoes.get(key) ?? []), prose]);
  }

  /** True (and forgets it) when this post is the engine's re-emit of an echo. */
  absorbEcho(room: string, actor: ActorId, prose: string): boolean {
    const key = `${room}\u0000${actor}`;
    const pending = this.echoes.get(key) ?? [];
    const i = pending.indexOf(prose);
    if (i === -1) return false;
    pending.splice(i, 1);
    return true;
  }

  constructor(private readonly store: RoomStore = memoryRoomStore) {}

  publish(room: string, event: SceneEvent): Envelope {
    const log = this.log(room);
    const id = (this.lastIds.get(room) ?? 0) + 1;
    this.lastIds.set(room, id);
    this.store.append(room, id, RECORD.has(event.kind) ? event : undefined);
    const env: Envelope = { id, event };
    log.push(env);
    for (const fn of this.subs.get(room) ?? []) fn(env);
    return env;
  }

  /** Every room that has had an event (this run or before it). */
  rooms(): string[] {
    this.stored ??= this.store.rooms();
    const live = [...this.lastIds].filter(([, id]) => id > 0).map(([room]) => room);
    return [...new Set([...this.stored, ...live])];
  }

  /** Every event after `lastId` (0 = the whole history). */
  since(room: string, lastId: number): readonly Envelope[] {
    return this.log(room).filter((e) => e.id > lastId);
  }

  /** A room's log, read back from the store the first time it is touched. */
  private log(room: string): Envelope[] {
    let log = this.logs.get(room);
    if (log === undefined) {
      const kept = this.store.load(room);
      log = [...kept.events];
      this.logs.set(room, log);
      this.lastIds.set(room, kept.lastId);
    }
    return log;
  }

  /** Live events from now on; returns the unsubscribe. */
  subscribe(room: string, fn: (e: Envelope) => void): () => void {
    const set = this.subs.get(room) ?? new Set();
    this.subs.set(room, set);
    set.add(fn);
    return () => set.delete(fn);
  }
}

/**
 * SubstratePort over the hub: each emitted Post lands in its scene's room,
 * tagged with the speaker's persona. Unknown actors render under their id.
 */
export class WebSubstrate implements SubstratePort {
  private readonly speakers: Map<ActorId, Speaker>;

  constructor(
    private readonly hub: SceneHub,
    private readonly campaign: CampaignId,
    speakers: readonly Speaker[],
  ) {
    this.speakers = new Map(speakers.map((s) => [s.actorId, s]));
  }

  addSpeaker(speaker: Speaker): void {
    this.speakers.set(speaker.actorId, speaker);
  }

  presence(scene: SceneId, guests: readonly Speaker[]): void {
    this.hub.publish(roomOf(this.campaign, scene), { kind: "presence", guests });
  }

  emit(post: Post): Promise<void> {
    const room = roomOf(this.campaign, post.sceneId);
    if (this.hub.absorbEcho(room, post.actorId, post.prose)) return Promise.resolve();
    const speaker = this.speakers.get(post.actorId) ?? {
      actorId: post.actorId,
      name: post.actorId,
      kind: "ai" as const,
    };
    this.hub.publish(room, {
      kind: "post",
      speaker,
      prose: post.prose,
      ...(post.mentions !== undefined && post.mentions.length > 0 && { mentions: post.mentions }),
      ...(post.dice !== undefined && { dice: post.dice }),
    });
    return Promise.resolve();
  }
}
