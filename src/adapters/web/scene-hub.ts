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

  publish(room: string, event: SceneEvent): Envelope {
    const log = this.logs.get(room) ?? [];
    this.logs.set(room, log);
    const env: Envelope = { id: log.length + 1, event };
    log.push(env);
    for (const fn of this.subs.get(room) ?? []) fn(env);
    return env;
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
  private readonly speakers: ReadonlyMap<ActorId, Speaker>;

  constructor(
    private readonly hub: SceneHub,
    private readonly campaign: CampaignId,
    speakers: readonly Speaker[],
  ) {
    this.speakers = new Map(speakers.map((s) => [s.actorId, s]));
  }

  emit(post: Post): Promise<void> {
    const speaker = this.speakers.get(post.actorId) ?? {
      actorId: post.actorId,
      name: post.actorId,
      kind: "ai" as const,
    };
    this.hub.publish(roomOf(this.campaign, post.sceneId), {
      kind: "post",
      speaker,
      prose: post.prose,
      ...(post.mentions !== undefined && post.mentions.length > 0 && { mentions: post.mentions }),
    });
    return Promise.resolve();
  }
}
