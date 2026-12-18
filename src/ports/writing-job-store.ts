import type { RuleSystem } from "../domain/campaign.js";
import type { BookSetting } from "./scenario-store.js";

/**
 * A book being written (ADR-0020 #137): the writing assistant settled a seed
 * with a player, and the prep agents are writing it in the background. It
 * belongs to the player, not to any campaign; when it is done the book is on
 * their private shelf.
 */
export interface BookSeed {
  readonly premise: string;
  readonly tone: string;
  readonly desiredClimax: string;
  readonly system: RuleSystem;
  readonly setting: BookSetting;
  /** ADR-0022 #148 — the 村规 the book recommends (house-rule ids the player
   *  could see and that apply to its system when the writer recorded them). */
  readonly houseRules?: readonly string[];
}

export interface WritingJob {
  readonly id: string;
  /** Whose shelf the book goes on. */
  readonly owner: string;
  readonly seed: BookSeed;
  readonly mode: "quick" | "full";
  /** When this attempt started. */
  readonly since: string;
  readonly state: "writing" | "failed" | "done";
  /** Full prep's current stage ("线索设计 4/8"). */
  readonly stage?: string;
  /** Why it failed. */
  readonly reason?: string;
  /** The book it became. */
  readonly bookId?: string;
}

export interface WritingJobStore {
  /** A player's jobs, newest first. */
  list(owner: string): readonly WritingJob[];
  /** Every job (to settle what a restart interrupted). */
  all(): readonly WritingJob[];
  get(id: string): WritingJob | undefined;
  set(job: WritingJob): void;
}
