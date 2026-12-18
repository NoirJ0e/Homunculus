import type { ActorId, CampaignId } from "../domain/ids.js";
import { checkDream } from "../domain/recollection.js";
import type { WitnessedEntry } from "../engine/scenes.js";
import type { Dreamer, RecollectionStore } from "../ports/dreamer.js";

/**
 * dreaming.ts — digesting what each character witnessed into its recollection
 * (ADR-0023 #152).
 *
 * A dream reads the posts a character witnessed since its last dream, hands
 * them with its identity and old recollection to the dreamer, keeps only the
 * entries that cite posts it witnessed, and moves its cursor past what was
 * read. It runs in the background: the table never waits on it, and a turn
 * taken meanwhile simply uses the old recollection. A failed dream — or one
 * that kept nothing of a recollection there was — changes nothing.
 */

/** A character that dreams: an agent seat (teammate or key NPC). */
export interface DreamCastMember {
  readonly actor: ActorId;
  readonly name: string;
  readonly kind: "investigator" | "character";
  /** Their identity now; undefined = no longer played (gone). */
  readonly persona: () => string | undefined;
}

export interface DreamsDeps {
  readonly campaign: CampaignId;
  /** The record: what each actor witnessed, and how far it runs. */
  readonly record: {
    witnessed(actor: ActorId, from?: number): WitnessedEntry[];
    logLength(): number;
  };
  readonly store: RecollectionStore;
  readonly dreamer: Dreamer;
  /** Who dreams, read when a dream starts (key NPCs come on stage later). */
  readonly cast: () => readonly DreamCastMember[];
  /** Who an actor id is, by name. */
  readonly nameOf: (actor: string) => string;
  /** Fewer new posts than this → no dream (default 1). */
  readonly minNew?: number;
}

export type DreamOutcome =
  | {
      readonly actor: ActorId;
      readonly kind: "dreamt";
      readonly kept: number;
      readonly rejected: number;
    }
  | { readonly actor: ActorId; readonly kind: "skipped" | "busy" }
  | { readonly actor: ActorId; readonly kind: "failed"; readonly why: string };

export interface Dreams {
  /** One character's dream. */
  dream(actor: ActorId): Promise<DreamOutcome>;
  /** Everyone in the cast, side by side. */
  dreamAll(): Promise<DreamOutcome[]>;
}

export function makeDreams(deps: DreamsDeps): Dreams {
  const dreaming = new Set<ActorId>();
  const minNew = deps.minNew ?? 1;

  const dream = async (actor: ActorId): Promise<DreamOutcome> => {
    const member = deps.cast().find((m) => m.actor === actor);
    const persona = member?.persona();
    if (member === undefined || persona === undefined) return { actor, kind: "skipped" };
    if (dreaming.has(actor)) return { actor, kind: "busy" };

    const before = deps.store.load(deps.campaign, actor);
    const end = deps.record.logLength();
    const fresh = deps.record.witnessed(actor, before?.cursor ?? 0).filter((w) => w.seq < end);
    if (fresh.length < minNew) return { actor, kind: "skipped" };

    dreaming.add(actor);
    try {
      const entries = await deps.dreamer.dream({
        name: member.name,
        persona,
        kind: member.kind,
        previous: before?.entries ?? [],
        lines: fresh.map((w) => ({
          seq: w.seq,
          speaker: deps.nameOf(w.post.actorId),
          prose: w.post.prose,
          present: [...w.witnesses].map(deps.nameOf),
        })),
      });
      const witnessed = new Set(
        deps.record
          .witnessed(actor)
          .filter((w) => w.seq < end)
          .map((w) => w.seq),
      );
      const { accepted, rejected } = checkDream(entries, witnessed);
      if (accepted.length === 0 && (before?.entries.length ?? 0) > 0)
        return { actor, kind: "failed", why: "梦里没有一条站得住的回忆" };
      deps.store.save(deps.campaign, actor, { entries: accepted, cursor: end });
      return { actor, kind: "dreamt", kept: accepted.length, rejected: rejected.length };
    } catch (e) {
      return { actor, kind: "failed", why: e instanceof Error ? e.message : String(e) };
    } finally {
      dreaming.delete(actor);
    }
  };

  return {
    dream,
    dreamAll: () => Promise.all(deps.cast().map((m) => dream(m.actor))),
  };
}
