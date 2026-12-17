import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CampaignId } from "../../domain/ids.js";
import type { Scenario } from "../../domain/scenario.js";
import type { Ledger } from "../../domain/scenario-ledger.js";
import {
  type Book,
  type BookVersion,
  type CampaignScenarioStore,
  type LibraryEntry,
  onShelfOf,
  type PrepReport,
  type PrepStatus,
  type ScenarioLibrary,
} from "../../ports/scenario-store.js";
import { campaignDir, readJsonFile, writeFileEnsuringDir } from "./layout.js";
import type { WritingJob, WritingJobStore } from "../../ports/writing-job-store.js";

/**
 * The shelf (ADR-0020): `<dataDir>/scenarios/<id>/book.json` (the book) and
 * `v<N>.json` per version (content, report, when). A new version is a new
 * file; nothing is overwritten.
 */
export class FileScenarioLibrary implements ScenarioLibrary {
  private readonly root: string;
  constructor(
    dataDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.root = join(dataDir, "scenarios");
  }
  private ids(): string[] {
    try {
      return readdirSync(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }
  private book(id: string): Book | undefined {
    const json = readJsonFile(join(this.root, id, "book.json"));
    return json === undefined ? undefined : (JSON.parse(json) as Book);
  }
  versions(id: string): readonly Omit<BookVersion, "scenario" | "report">[] {
    let files: string[];
    try {
      files = readdirSync(join(this.root, id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return files
      .map((f) => /^v(\d+)\.json$/.exec(f)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b)
      .map((n) => {
        const { scenario: _s, report: _r, ...head } = this.version(id, n)!;
        return head;
      });
  }
  private version(id: string, n: number): BookVersion | undefined {
    const json = readJsonFile(join(this.root, id, `v${n}.json`));
    return json === undefined ? undefined : (JSON.parse(json) as BookVersion);
  }
  list(viewer?: string): LibraryEntry[] {
    return this.ids()
      .map((id) => this.get(id))
      .filter((e): e is LibraryEntry => e !== undefined && onShelfOf(e, viewer))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string, version?: number): LibraryEntry | undefined {
    const book = this.book(id);
    const n = version ?? this.versions(id).at(-1)?.version;
    const v = book && n !== undefined ? this.version(id, n) : undefined;
    return book && v ? entryOf(book, v) : undefined;
  }
  add(book: Book, first: { scenario: Scenario; report?: PrepReport }): LibraryEntry {
    writeFileEnsuringDir(join(this.root, book.id, "book.json"), JSON.stringify(book));
    const v: BookVersion = { version: 1, updatedAt: book.createdAt, ...first };
    writeFileEnsuringDir(join(this.root, book.id, "v1.json"), JSON.stringify(v));
    return { ...book, ...v };
  }
  revise(
    id: string,
    next: { scenario: Scenario; report?: PrepReport; note?: string },
  ): LibraryEntry {
    const book = this.book(id);
    if (!book) throw new Error(`no book ${id}`);
    const version = (this.versions(id).at(-1)?.version ?? 0) + 1;
    const v: BookVersion = { version, updatedAt: this.now().toISOString(), ...next };
    writeFileEnsuringDir(join(this.root, id, `v${version}.json`), JSON.stringify(v));
    const latest = { ...book, title: next.scenario.title };
    writeFileEnsuringDir(join(this.root, id, "book.json"), JSON.stringify(latest));
    return { ...latest, ...v };
  }
}

/** A version as read: its own title (an older version keeps the title it had). */
const entryOf = (book: Book, v: BookVersion): LibraryEntry => ({
  ...book,
  ...v,
  title: v.scenario.title,
});

/**
 * ADR-0020 #135 — move a pre-versioning data dir onto the shelf: each
 * `scenarios/<id>/{meta,scenario}.json` becomes a private CoC book of
 * `owner`'s at version 1, and every campaign copied from one records that it
 * runs version 1. Safe to run on every start: what is already moved is left.
 */
export function migrateShelf(dataDir: string, owner: string): void {
  const root = join(dataDir, "scenarios");
  let ids: string[] = [];
  try {
    ids = readdirSync(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  for (const id of ids) {
    const meta = readJsonFile(join(root, id, "meta.json"));
    const scenario = readJsonFile(join(root, id, "scenario.json"));
    if (meta === undefined || scenario === undefined) continue;
    const m = JSON.parse(meta) as {
      title: string;
      createdAt: string;
      mode: string;
      premise: string;
      report?: PrepReport;
    };
    const sc = JSON.parse(scenario) as Scenario;
    const book: Book = {
      id,
      title: m.title,
      premise: m.premise,
      system: sc.system ?? "coc7",
      setting: {},
      ownerId: owner,
      visibility: "private",
      mode: m.mode,
      createdAt: m.createdAt,
    };
    const v1: BookVersion = {
      version: 1,
      updatedAt: m.createdAt,
      scenario: sc,
      ...(m.report && { report: m.report }),
    };
    writeFileEnsuringDir(join(root, id, "v1.json"), JSON.stringify(v1));
    writeFileEnsuringDir(join(root, id, "book.json"), JSON.stringify(book));
    rmSync(join(root, id, "scenario.json"));
    rmSync(join(root, id, "meta.json"));
  }
  let campaigns: string[] = [];
  try {
    campaigns = readdirSync(join(dataDir, "campaigns"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  for (const c of campaigns) {
    const path = join(dataDir, "campaigns", c, "prep.json");
    const json = readJsonFile(path);
    if (json === undefined) continue;
    const st = JSON.parse(json) as { state: string; version?: number };
    if ((st.state === "ready" || st.state === "adapting") && st.version === undefined)
      writeFileEnsuringDir(path, JSON.stringify({ ...st, version: 1 }));
  }
}

/** `<dataDir>/campaigns/<id>/{prep,scenario}.json` — the campaign's own copy. */
export class FileCampaignScenarioStore implements CampaignScenarioStore {
  constructor(private readonly dataDir: string) {}
  private path(campaign: CampaignId, file: string) {
    return join(campaignDir(this.dataDir, campaign), file);
  }
  status(campaign: CampaignId): PrepStatus | undefined {
    const json = readJsonFile(this.path(campaign, "prep.json"));
    return json === undefined ? undefined : (JSON.parse(json) as PrepStatus);
  }
  setStatus(campaign: CampaignId, status: PrepStatus): void {
    writeFileEnsuringDir(this.path(campaign, "prep.json"), JSON.stringify(status));
  }
  scenario(campaign: CampaignId): Scenario | undefined {
    const json = readJsonFile(this.path(campaign, "scenario.json"));
    return json === undefined ? undefined : (JSON.parse(json) as Scenario);
  }
  setScenario(campaign: CampaignId, scenario: Scenario): void {
    writeFileEnsuringDir(this.path(campaign, "scenario.json"), JSON.stringify(scenario));
  }
  ledger(campaign: CampaignId): Ledger | undefined {
    const json = readJsonFile(this.path(campaign, "ledger.json"));
    return json === undefined ? undefined : (JSON.parse(json) as Ledger);
  }
  setLedger(campaign: CampaignId, ledger: Ledger): void {
    writeFileEnsuringDir(this.path(campaign, "ledger.json"), JSON.stringify(ledger));
  }
}

/** In-memory twins (tests, the echo fake). */
export class MemoryScenarioLibrary implements ScenarioLibrary {
  private readonly books = new Map<string, Book>();
  private readonly vs = new Map<string, BookVersion[]>();
  constructor(private readonly now: () => Date = () => new Date()) {}
  list(viewer?: string) {
    return [...this.books.keys()]
      .map((id) => this.get(id)!)
      .filter((e) => onShelfOf(e, viewer))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string, version?: number) {
    const book = this.books.get(id);
    const all = this.vs.get(id) ?? [];
    const v = version === undefined ? all.at(-1) : all.find((x) => x.version === version);
    return book && v ? entryOf(book, v) : undefined;
  }
  versions(id: string) {
    return (this.vs.get(id) ?? []).map(({ scenario: _s, report: _r, ...head }) => head);
  }
  add(book: Book, first: { scenario: Scenario; report?: PrepReport }) {
    const v: BookVersion = { version: 1, updatedAt: book.createdAt, ...first };
    this.books.set(book.id, book);
    this.vs.set(book.id, [v]);
    return { ...book, ...v };
  }
  revise(id: string, next: { scenario: Scenario; report?: PrepReport; note?: string }) {
    const book = this.books.get(id);
    if (!book) throw new Error(`no book ${id}`);
    const all = this.vs.get(id)!;
    const v: BookVersion = {
      version: all.at(-1)!.version + 1,
      updatedAt: this.now().toISOString(),
      ...next,
    };
    all.push(v);
    const latest = { ...book, title: next.scenario.title };
    this.books.set(id, latest);
    return { ...latest, ...v };
  }
}
export class MemoryCampaignScenarioStore implements CampaignScenarioStore {
  private readonly st = new Map<string, PrepStatus>();
  private readonly sc = new Map<string, Scenario>();
  status(c: CampaignId) {
    return this.st.get(c);
  }
  setStatus(c: CampaignId, s: PrepStatus) {
    this.st.set(c, s);
  }
  scenario(c: CampaignId) {
    return this.sc.get(c);
  }
  setScenario(c: CampaignId, s: Scenario) {
    this.sc.set(c, s);
  }
  private readonly lg = new Map<string, Ledger>();
  ledger(c: CampaignId) {
    return this.lg.get(c);
  }
  setLedger(c: CampaignId, l: Ledger) {
    this.lg.set(c, l);
  }
}

/** ADR-0020 #137 — `<dataDir>/players/<owner>/writing/<id>.json`. */
export class FileWritingJobStore implements WritingJobStore {
  constructor(private readonly dataDir: string) {}
  private dir(owner: string) {
    return join(this.dataDir, "players", owner, "writing");
  }
  list(owner: string): readonly WritingJob[] {
    let files: string[];
    try {
      files = readdirSync(this.dir(owner));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return files
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readJsonFile(join(this.dir(owner), f))!) as WritingJob)
      .sort((a, b) => b.since.localeCompare(a.since));
  }
  all(): readonly WritingJob[] {
    let owners: string[];
    try {
      owners = readdirSync(join(this.dataDir, "players"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return owners.flatMap((o) => this.list(o)).sort((a, b) => b.since.localeCompare(a.since));
  }
  get(id: string): WritingJob | undefined {
    return this.all().find((j) => j.id === id);
  }
  set(job: WritingJob): void {
    writeFileEnsuringDir(join(this.dir(job.owner), `${job.id}.json`), JSON.stringify(job));
  }
}

export class MemoryWritingJobStore implements WritingJobStore {
  private readonly jobs = new Map<string, WritingJob>();
  list(owner: string) {
    return this.all().filter((j) => j.owner === owner);
  }
  all() {
    return [...this.jobs.values()].sort((a, b) => b.since.localeCompare(a.since));
  }
  get(id: string) {
    return this.jobs.get(id);
  }
  set(job: WritingJob) {
    this.jobs.set(job.id, job);
  }
}
