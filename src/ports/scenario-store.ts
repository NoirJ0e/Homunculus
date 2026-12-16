import type { CampaignId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import type { Ledger } from "../domain/scenario-ledger.js";

/**
 * Scenario stores (ADR-0017). The LIBRARY holds 母本 — campaign-agnostic,
 * written once (usually run once). A CAMPAIGN holds its own copy (adapted to
 * its table later) and where its prep stands.
 */

/** #121 — what full prep found along the way, kept with the 母本. */
export interface PrepReport {
  /** Each stage and how long it took. */
  readonly stages: readonly { readonly label: string; readonly seconds: number }[];
  /** What went less than to plan (a stage timed out, a judge said nothing…). */
  readonly notes: readonly string[];
  readonly truthVerdict?: string;
  /** The red team's and the rehearsal's findings, as handed to the reviser. */
  readonly review?: string;
  /** The consistency audit, as handed to the editor. */
  readonly audit?: string;
}

export interface LibraryEntry {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  /** How it was made ("quick" | "full"; "import" later). */
  readonly mode: string;
  /** The seed it was written from. */
  readonly premise: string;
  readonly scenario: Scenario;
  /** #121 — full prep's report. */
  readonly report?: PrepReport;
}

export interface ScenarioLibrary {
  /** Newest first. */
  list(): LibraryEntry[];
  get(id: string): LibraryEntry | undefined;
  save(entry: LibraryEntry): void;
}

/** Where a campaign's prep stands (the start gate and the page read it). */
/** What a new scenario was asked for — kept so a failed prep can be retried (#119). */
export interface PrepSeedRecord {
  readonly premise: string;
  readonly tone: string;
  readonly desiredClimax: string;
}

export type PrepStatus =
  | {
      readonly state: "prepping";
      readonly mode: string;
      readonly since: string;
      /** #99 — full prep's current stage ("线索设计 4/8"). */
      readonly stage?: string;
      readonly seed?: PrepSeedRecord;
    }
  /** #95 — being tailored to the table's cards. */
  | { readonly state: "adapting"; readonly title: string; readonly from: string }
  | {
      readonly state: "ready";
      readonly title: string;
      /** The library 母本 it was copied from. */
      readonly from: string;
      /** #95 — the investigators (actor ids, sorted) it was adapted for;
       *  absent = not adapted yet. */
      readonly adaptedFor?: readonly string[];
      /** #95 — set when adaptation failed and the 母本 runs as is. */
      readonly unadapted?: true;
    }
  | {
      readonly state: "failed";
      readonly reason: string;
      /** #119 — how to try again (the same ask), when known. */
      readonly retry?: { readonly seed: PrepSeedRecord; readonly mode: "quick" | "full" };
    };

export interface CampaignScenarioStore {
  status(campaign: CampaignId): PrepStatus | undefined;
  setStatus(campaign: CampaignId, status: PrepStatus): void;
  scenario(campaign: CampaignId): Scenario | undefined;
  setScenario(campaign: CampaignId, scenario: Scenario): void;
  /** What the table has uncovered so far (#94); absent = nothing yet. */
  ledger(campaign: CampaignId): Ledger | undefined;
  setLedger(campaign: CampaignId, ledger: Ledger): void;
}
