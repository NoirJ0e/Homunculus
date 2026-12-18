import type { ActorId, CampaignId } from "../domain/ids.js";
import { checkDream, type PersonaChange } from "../domain/recollection.js";
import type { PersonaCore } from "../domain/soul.js";
import { applyChangelog, reflectOn } from "../engine/reflection.js";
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
  /** #156 — a teammate's persona core, which dreams may change (through the
   *  reflect guardrails). Absent (a key NPC) → nothing about them changes. */
  readonly core?: {
    get(): PersonaCore | undefined;
    set(core: PersonaCore): void;
  };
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
      /** #156 — persona changes that got through the guardrails. */
      readonly changed: number;
    }
  | { readonly actor: ActorId; readonly kind: "skipped" | "busy" }
  | { readonly actor: ActorId; readonly kind: "failed"; readonly why: string };

export interface DreamOptions {
  readonly ending?: boolean;
  /** #158 — dream whatever there is (the last dream before a seal). */
  readonly force?: boolean;
}

export interface Dreams {
  /** One character's dream. `ending` (#154): the campaign is over — any new
   *  post is enough, and the dream folds the campaign down. */
  dream(actor: ActorId, o?: DreamOptions): Promise<DreamOutcome>;
  /** Everyone in the cast, side by side. */
  dreamAll(o?: DreamOptions): Promise<DreamOutcome[]>;
  /** Who dreams, right now. */
  actors(): ActorId[];
  /** How many posts a character witnessed since its last dream (#153). */
  pending(actor: ActorId): number;
  /** #158 — they died: a last dream, then their recollection is read-only. */
  seal(actor: ActorId): Promise<void>;
}

export function makeDreams(deps: DreamsDeps): Dreams {
  const dreaming = new Set<ActorId>();
  const minNew = deps.minNew ?? 1;

  const dream = async (actor: ActorId, o: DreamOptions = {}): Promise<DreamOutcome> => {
    const member = deps.cast().find((m) => m.actor === actor);
    const persona = member?.persona();
    if (member === undefined || persona === undefined) return { actor, kind: "skipped" };
    if (dreaming.has(actor)) return { actor, kind: "busy" };

    const before = deps.store.load(deps.campaign, actor);
    if (before?.sealed) return { actor, kind: "skipped" };
    const end = deps.record.logLength();
    const fresh = deps.record.witnessed(actor, before?.cursor ?? 0).filter((w) => w.seq < end);
    if (fresh.length < (o.ending || o.force ? 1 : minNew)) return { actor, kind: "skipped" };

    dreaming.add(actor);
    try {
      const core = member.core?.get();
      const result = await deps.dreamer.dream({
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
        ...(o.ending && { ending: true as const }),
        ...(core && { core }),
      });
      const witnessed = new Set(
        deps.record
          .witnessed(actor)
          .filter((w) => w.seq < end)
          .map((w) => w.seq),
      );
      const { accepted, rejected } = checkDream(result.entries, witnessed);
      if (accepted.length === 0 && (before?.entries.length ?? 0) > 0)
        return { actor, kind: "failed", why: "梦里没有一条站得住的回忆" };
      // #156 — who they are may change, only on what they lived (ADR-0004).
      const changed: PersonaChange[] = [];
      if (core && member.core && result.changes && result.changes.length > 0) {
        const r = reflectOn(witnessed, result.changes);
        for (const c of r.accepted) {
          const from =
            c.kind === "temperament"
              ? core.temperament
              : c.kind === "relationship" && c.subject
                ? core.relationships[c.subject]
                : undefined;
          changed.push({
            kind: c.kind,
            ...(c.subject !== undefined && { subject: c.subject }),
            ...(from !== undefined && { from }),
            to: c.to,
            cites: c.citedEvents,
            at: end,
          });
        }
        if (r.accepted.length > 0)
          member.core.set(applyChangelog(core, r.accepted, { letGo: true }));
      }
      const changelog = [...(before?.changelog ?? []), ...changed];
      deps.store.save(deps.campaign, actor, {
        // #159 — what came with them (their past campaigns) stays as it was.
        ...before,
        entries: accepted,
        cursor: end,
        ...(changelog.length > 0 && { changelog }),
      });
      return {
        actor,
        kind: "dreamt",
        kept: accepted.length,
        rejected: rejected.length,
        changed: changed.length,
      };
    } catch (e) {
      return { actor, kind: "failed", why: e instanceof Error ? e.message : String(e) };
    } finally {
      dreaming.delete(actor);
    }
  };

  return {
    dream,
    dreamAll: (o) => Promise.all(deps.cast().map((m) => dream(m.actor, o))),
    actors: () => deps.cast().map((m) => m.actor),
    seal: async (actor) => {
      await dream(actor, { force: true });
      const r = deps.store.load(deps.campaign, actor);
      if (r?.sealed) return;
      deps.store.save(deps.campaign, actor, {
        ...(r ?? { entries: [], cursor: 0 }),
        sealed: { at: deps.record.logLength() },
      });
    },
    pending: (actor) =>
      deps.record.witnessed(actor, deps.store.load(deps.campaign, actor)?.cursor ?? 0).length,
  };
}

/**
 * #153 — dreaming on its own, without a /pause (ADR-0023).
 *
 * A dream costs the same whenever it runs; what its timing decides is the
 * characters' prompt cache: after a dream a character's prompt changes and its
 * cache is spent once. So the table dreams when it has gone quiet for about as
 * long as the cache lives (every post restarts the wait) — the cache was going
 * cold anyway. Past the hard cap a character dreams at once, warm cache or not:
 * its raw record has grown too long. Too little new still means no dream
 * (`minNew`, in makeDreams).
 */
export interface AutoDreamOptions {
  /** Quiet this long → everyone dreams. */
  readonly idleMs: number;
  /** A character with this many undreamt posts dreams at once. */
  readonly hardCap: number;
  /** A cancelable wait (the wall clock in production). */
  readonly delay: (ms: number) => { promise: Promise<void>; cancel: () => void };
  /** What the dreams came to (logging). */
  readonly onOutcomes?: (outcomes: readonly DreamOutcome[]) => void;
}

export interface AutoDream {
  /** A post landed on the table. */
  onPost(): void;
  /** The table is gone: cancel the wait. */
  stop(): void;
}

export function autoDream(dreams: Dreams, o: AutoDreamOptions): AutoDream {
  let wait: { cancel: () => void } | undefined;
  const report = (p: Promise<DreamOutcome[]>) =>
    void p.then((outcomes) => o.onOutcomes?.(outcomes)).catch(() => {});
  return {
    onPost() {
      wait?.cancel();
      const w = o.delay(o.idleMs);
      wait = w;
      void w.promise.then(() => {
        if (wait === w) report(dreams.dreamAll());
      });
      for (const a of dreams.actors())
        if (dreams.pending(a) >= o.hardCap) report(dreams.dream(a).then((r) => [r]));
    },
    stop() {
      wait?.cancel();
      wait = undefined;
    },
  };
}
