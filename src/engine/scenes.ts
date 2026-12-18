import type { ActorId, SceneId } from "../domain/ids.js";
import type { Post } from "../domain/post.js";

/**
 * 场景簿 (SceneBook) — the canonical visibility state (ADR-0005).
 *
 * A scene's records are visible only to its members. An actor's knowledge
 * horizon is the posts it WITNESSED: each post is stamped, when recorded, with
 * who was in its scene at that moment (ADR-0023 #151) — so someone summoned
 * mid-scene doesn't know what came before, and someone who leaves keeps what
 * they saw. Anti-metagaming
 * falls out for free (a party-split group literally cannot see the other's
 * posts). Membership is mutated by the AIDM via tool calls and maintained here.
 *
 * The AIDM is omniscient and is handled by the engine (full log), not modelled
 * as a member of every scene.
 */
/** A post someone witnessed: where it sits in the record, and who was there. */
export interface WitnessedEntry {
  readonly seq: number;
  readonly post: Post;
  readonly witnesses: ReadonlySet<ActorId>;
}

export class SceneBook {
  private readonly members = new Map<SceneId, Set<ActorId>>();
  private readonly log: Post[] = [];
  /** Parallel to `log`: who witnessed each post (#151). */
  private readonly witnesses: ReadonlySet<ActorId>[] = [];

  addMember(scene: SceneId, actor: ActorId): void {
    let set = this.members.get(scene);
    if (!set) {
      set = new Set();
      this.members.set(scene, set);
    }
    set.add(actor);
  }

  removeMember(scene: SceneId, actor: ActorId): void {
    this.members.get(scene)?.delete(actor);
  }

  isMember(scene: SceneId, actor: ActorId): boolean {
    return this.members.get(scene)?.has(actor) ?? false;
  }

  membersOf(scene: SceneId): ReadonlySet<ActorId> {
    return this.members.get(scene) ?? new Set();
  }

  /** Append a post to the global record under its own scene, stamped with
   *  who is there now (plus its author). `witnesses` overrides the stamp — a
   *  restore replaying what was saved. */
  record(post: Post, witnesses?: readonly ActorId[]): void {
    this.log.push(post);
    this.witnesses.push(new Set(witnesses ?? [...this.membersOf(post.sceneId), post.actorId]));
  }

  /** Posts an actor witnessed, in global order. */
  horizon(actor: ActorId): Post[] {
    return this.log.filter((_, i) => this.witnesses[i]!.has(actor));
  }

  /** What an actor witnessed from seq `from` on (ADR-0023 #152). */
  witnessed(actor: ActorId, from = 0): WitnessedEntry[] {
    const out: WitnessedEntry[] = [];
    for (let seq = Math.max(0, from); seq < this.log.length; seq++) {
      const witnesses = this.witnesses[seq]!;
      if (witnesses.has(actor)) out.push({ seq, post: this.log[seq]!, witnesses });
    }
    return out;
  }

  /** Who witnessed the post at `index` in the full record. */
  witnessesOf(index: number): ReadonlySet<ActorId> {
    return this.witnesses[index] ?? new Set();
  }

  /** The full record — the omniscient (AIDM) view. */
  fullLog(): readonly Post[] {
    return this.log;
  }

  /**
   * A serializable snapshot of the full membership state: every scene and its
   * current member list, suitable for JSON serialization and restore.
   */
  membershipSnapshot(): Record<SceneId, ActorId[]> {
    const out: Record<string, ActorId[]> = {};
    for (const [scene, members] of this.members.entries()) {
      out[scene] = [...members];
    }
    return out as Record<SceneId, ActorId[]>;
  }
}
