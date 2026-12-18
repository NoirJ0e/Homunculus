import type { ActorId, SceneId } from "./ids.js";

/**
 * 灵魂 (soul) — a persistent character entity (ADR-0004): growth + autobiographical
 * memory + persona core. Persists across tables, independent of who controls it
 * (ADR-0006). Growth (the SealDice sheet) lives in SealDice; this module owns the
 * persona core and the episodic memory.
 */

/**
 * 人格核心 (persona core) — the structured identity that is ALWAYS resident in the
 * agent's context to prevent amnesia / OOC. Structured (JSON) so it can be
 * reviewed and diffed at merge time (#9).
 */
export interface PersonaCore {
  readonly name: string;
  /** Character nucleus — slow to change; inertia guards it (#9). */
  readonly temperament: string;
  readonly goals: readonly string[];
  /** Relationship ledger: other actor id → current stance. */
  readonly relationships: Readonly<Record<string, string>>;
  /** A short running summary of plot progress, kept resident. */
  readonly plotSummary: string;
  /** Who they were before play — campaign-agnostic (a soul outlives a table, #82). */
  readonly background?: string;
  /** How they talk: register, tics, what they never say (#82). */
  readonly voice?: string;
}

/**
 * An episodic memory: one recallable autobiographical event, scoped to the scene
 * it happened in (ADR-0005 horizon) so recall never leaks scenes the soul did not
 * live through, and so memory is naturally branch-isolated.
 */
export interface EpisodicMemory {
  readonly sceneId: SceneId;
  /** Monotonic ordinal — higher is more recent (recency recall, ADR-0004). */
  readonly seq: number;
  readonly summary: string;
  /** Keywords for keyword recall (ADR-0004 v1 strategy). */
  readonly tags: readonly string[];
}

/**
 * A proposed change to who a character is (ADR-0004), from a reflection pass
 * or a dream (ADR-0023 #156) — filtered by the guardrails in
 * engine/reflection.ts before it touches the persona core.
 */
export interface PersonaChangeProposal {
  readonly kind: "temperament" | "relationship" | "goal";
  /** Relationship subject (who the relationship is with). Ignored otherwise. */
  readonly subject?: string;
  readonly to: string;
  /** The evidence cited (有据): memory seqs, or witnessed post seqs. */
  readonly citedEvents: readonly number[];
}

export interface Soul {
  readonly id: ActorId;
  readonly personaCore: PersonaCore;
  readonly episodic: readonly EpisodicMemory[];
}

export interface PersonaSeed {
  readonly name: string;
  readonly temperament: string;
  readonly goals?: readonly string[];
  readonly relationships?: Readonly<Record<string, string>>;
  readonly plotSummary?: string;
  readonly background?: string;
  readonly voice?: string;
}

export function createSoul(id: ActorId, seed: PersonaSeed): Soul {
  return {
    id,
    personaCore: {
      name: seed.name,
      temperament: seed.temperament,
      goals: seed.goals ?? [],
      relationships: seed.relationships ?? {},
      plotSummary: seed.plotSummary ?? "",
      ...(seed.background && { background: seed.background }),
      ...(seed.voice && { voice: seed.voice }),
    },
    episodic: [],
  };
}

/** Stable, evolvable persistence (ADR-0004): plain JSON. */
export function serializeSoul(soul: Soul): string {
  return JSON.stringify(soul);
}

export function deserializeSoul(json: string): Soul {
  return JSON.parse(json) as Soul;
}
