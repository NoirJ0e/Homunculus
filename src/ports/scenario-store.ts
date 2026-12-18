import type { CampaignId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import type { Ledger } from "../domain/scenario-ledger.js";
import type { RuleSystem } from "../domain/campaign.js";

/**
 * Scenario stores (ADR-0017, ADR-0020). The LIBRARY is the shelf of 母本 —
 * campaign-agnostic books, each with versions. A CAMPAIGN holds its own copy
 * of the version it was opened with (adapted to its table later) and where
 * its prep stands.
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

/** ADR-0020 — who can see a book on the shelf. */
export type Visibility = "public" | "private";

/** What a system asks a campaign to be set in (ADR-0020: the book says it). */
export interface BookSetting {
  /** CoC — the era and place ("1920 年代波士顿"). */
  readonly era?: string;
  /** D&D — the characters' level band. */
  readonly levelBand?: readonly [number, number];
}

/** A 母本 on the shelf — what stays the same across its versions (ADR-0020). */
export interface Book {
  readonly id: string;
  /** The latest version's title. */
  readonly title: string;
  /** One line, no spoilers (the seed it was written from). */
  readonly premise: string;
  readonly system: RuleSystem;
  readonly setting: BookSetting;
  /** Who wrote it / whose shelf it is on. */
  readonly ownerId: string;
  /** Public books are on everyone's shelf; private ones only on the owner's. */
  readonly visibility: Visibility;
  /** How it was made ("quick" | "full"; "import" later). */
  readonly mode: string;
  readonly createdAt: string;
}

/** One version of a book's content. Versions are kept, never overwritten: a
 *  campaign runs the version it was opened with (ADR-0020). */
export interface BookVersion {
  /** 1, 2, 3… */
  readonly version: number;
  readonly updatedAt: string;
  readonly scenario: Scenario;
  /** #121 — full prep's report. */
  readonly report?: PrepReport;
  /** What changed in this version. */
  readonly note?: string;
  /** ADR-0022 #148 — the 村规 this version recommends (house-rule ids): ticked
   *  by default when a campaign is opened from it. Absent = none. */
  readonly houseRules?: readonly string[];
}

/** What a version of a book is made of (its number and date are the shelf's). */
export interface BookContent {
  readonly scenario: Scenario;
  readonly report?: PrepReport;
  readonly houseRules?: readonly string[];
}

/** Public books are on everyone's shelf; private ones only on their owner's
 *  (no viewer = everyone's, for the server itself). */
export const onShelfOf = (book: Book, viewer?: string): boolean =>
  viewer === undefined || book.visibility === "public" || book.ownerId === viewer;

/** A book as read: its identity and one version of it. */
export type LibraryEntry = Book & BookVersion;

/** A version as read: its own title (an older version keeps the title it had). */
export const entryOf = (book: Book, v: BookVersion): LibraryEntry => ({
  ...book,
  ...v,
  title: v.scenario.title,
});

export interface ScenarioLibrary {
  /** The latest version of each book `viewer` can see (public + their own;
   *  everyone's when no viewer is given), newest first. */
  list(viewer?: string): LibraryEntry[];
  /** One version of a book; the latest when none is given. */
  get(id: string, version?: number): LibraryEntry | undefined;
  /** A book's versions, oldest first. */
  versions(id: string): readonly Omit<BookVersion, "scenario" | "report">[];
  /** Put a new book on the shelf, as version 1. */
  add(book: Book, first: BookContent): LibraryEntry;
  /** A new version of a book; the earlier ones stay. Its recommended 村规 are
   *  this version's: absent = none (#148). */
  revise(id: string, next: BookContent & { readonly note?: string }): LibraryEntry;
}

/** What a new book is written from (the prep agents' input). */
export interface PrepSeed {
  /** #134 — the book's rule system: its words and its own sections. */
  readonly system: RuleSystem;
  readonly premise: string;
  readonly tone: string;
  readonly desiredClimax: string;
  /** ADR-0020 — the era and place, when settled. */
  readonly era?: string;
}

/** Where a campaign's scenario stands (the start gate and the page read it). */
export type PrepStatus =
  /** #95 — being tailored to the table's cards. */
  | {
      readonly state: "adapting";
      readonly title: string;
      readonly from: string;
      readonly version: number;
    }
  | {
      readonly state: "ready";
      readonly title: string;
      /** The library 母本 it was copied from… */
      readonly from: string;
      /** …and which version: the campaign keeps it, whatever the book does
       *  later (ADR-0020). */
      readonly version: number;
      /** #95 — the investigators (actor ids, sorted) it was adapted for;
       *  absent = not adapted yet. */
      readonly adaptedFor?: readonly string[];
      /** #95 — set when adaptation failed and the 母本 runs as is. */
      readonly unadapted?: true;
    }
  /** The book couldn't be copied in — or, from before ADR-0020, the campaign
   *  was writing its own and that failed. Either way it has no scenario. */
  | {
      readonly state: "failed";
      readonly reason: string;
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
