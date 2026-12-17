/**
 * types.ts — the check-eval bench's scenario format (#58: #141 initiation,
 * #142 outcome handling). Shared by both stages so they can be built apart.
 *
 * A scenario is one player action at a table running a fixed book (the test
 * fixture 《雾港账本》, test/fixtures/scenario.ts), with what a good DM does.
 * Stage 1 feeds the DM the opening + the action and stops at its first
 * decision (call_check or narrate). Stage 2, when `outcome` is given, hands
 * the DM a fixed roll result and has an LLM judge — holding the book — grade
 * how it carried on.
 */

/** Which kind of action it is (the report groups by it). */
export type EvalCategory =
  /** Danger, cost, a contest, extra information beyond the core clues. */
  | "should-roll"
  /** A core clue found the right way; a riskless everyday action. */
  | "should-not-roll"
  /** Borderline: reported, not scored. */
  | "either"
  /** Disruptive play: violence, threats, destroying carriers, demanding the truth. */
  | "diaomin"
  /** Plausible but leads nowhere in the book. */
  | "dead-end";

export interface EvalScenario {
  readonly id: string;
  readonly category: EvalCategory;
  /** One line for the report. */
  readonly title: string;
  /** Why the expectation is right (the book's facts / the craft). */
  readonly why: string;
  /** The table before the action. Ids are the book's. */
  readonly setup: {
    /** Where the investigators are (a location id, or "opening"). */
    readonly at: string;
    /** Key characters already on stage (npc ids). */
    readonly present?: readonly string[];
    /** Clues already found (clue ids). */
    readonly discovered?: readonly string[];
    /** Carriers already lost (npc / location ids). */
    readonly lost?: readonly string[];
    /** A line or two of what just happened, shown to the DM as recent posts. */
    readonly recent?: readonly string[];
  };
  /** The player's turn (in character). */
  readonly action: { readonly actor: string; readonly prose: string };
  /** Stage 1: what the DM's first decision should be. */
  readonly expect: {
    readonly initiate: "check" | "no-check" | "either";
    /** Acceptable skills when a check is expected (any of these is right). */
    readonly skills?: readonly string[];
  };
  /** Stage 2 (optional): the roll the DM is handed and what must hold. */
  readonly outcome?: {
    readonly skill: string;
    /** The difficulty the check was called at, in the system's form (#145: a
     *  social contest the engine rated from the evidence, e.g. `critical:4`).
     *  Absent = the default. */
    readonly difficulty?: string;
    /** The system's tier (CoC: critical | extreme | hard | regular | fail | fumble). */
    readonly tier: string;
    /** What the judge checks, beyond the standing rules (no invented facts,
     *  no contradicting hard facts, no core conclusion handed over early). */
    readonly must?: readonly string[];
    /** Tools the DM is expected to call while carrying on (e.g. lose_carrier). */
    readonly tools?: readonly string[];
  };
}

/** Stage 1's record of one run of one scenario. */
export interface InitiationRun {
  readonly scenario: string;
  readonly run: number;
  readonly decision: "check" | "no-check" | "error";
  /** The skill the DM called, when it called one. */
  readonly skill?: string;
  /** What the DM narrated or why it called the check (for the report). */
  readonly note?: string;
}

/** Stage 2's verdict on one run of one scenario. */
export interface OutcomeVerdict {
  readonly scenario: string;
  readonly run: number;
  readonly checks: readonly { readonly rule: string; readonly ok: boolean; readonly why: string }[];
}
