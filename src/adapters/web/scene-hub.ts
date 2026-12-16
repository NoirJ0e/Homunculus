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
 * ponytail: in-memory, unbounded, lost on restart — cap / persist when a
 * session gets long enough to matter (traces already persist the full record).
 */

export interface Envelope {
  readonly id: number;
  readonly event: SceneEvent;
}

export const roomOf = (campaign: CampaignId | string, scene: SceneId | string): string =>
  `${campaign}/${scene}`;

export class SceneHub {
  private readonly logs = new Map<string, Envelope[]>();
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

  publish(room: string, event: SceneEvent): Envelope {
    const log = this.logs.get(room) ?? [];
    this.logs.set(room, log);
    const env: Envelope = { id: log.length + 1, event };
    log.push(env);
    for (const fn of this.subs.get(room) ?? []) fn(env);
    return env;
  }

  /** Every room that has had an event. */
  rooms(): string[] {
    return [...this.logs.keys()];
  }

  /** Every event after `lastId` (0 = the whole history). */
  since(room: string, lastId: number): readonly Envelope[] {
    return (this.logs.get(room) ?? []).slice(Math.max(0, lastId));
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
    });
    return Promise.resolve();
  }
}
