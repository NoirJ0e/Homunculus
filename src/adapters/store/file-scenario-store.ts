import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { CampaignId } from "../../domain/ids.js";
import type { Scenario } from "../../domain/scenario.js";
import type { Ledger } from "../../domain/scenario-ledger.js";
import type {
  CampaignScenarioStore,
  LibraryEntry,
  PrepStatus,
  ScenarioLibrary,
} from "../../ports/scenario-store.js";
import { campaignDir, readJsonFile, writeFileEnsuringDir } from "./layout.js";

/** `<dataDir>/scenarios/<id>/{meta,scenario}.json` (ADR-0017). */
export class FileScenarioLibrary implements ScenarioLibrary {
  private readonly root: string;
  constructor(dataDir: string) {
    this.root = join(dataDir, "scenarios");
  }
  list(): LibraryEntry[] {
    let ids: string[];
    try {
      ids = readdirSync(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return ids
      .map((id) => this.get(id))
      .filter((e): e is LibraryEntry => e !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string): LibraryEntry | undefined {
    const meta = readJsonFile(join(this.root, id, "meta.json"));
    const scenario = readJsonFile(join(this.root, id, "scenario.json"));
    if (meta === undefined || scenario === undefined) return undefined;
    return {
      ...(JSON.parse(meta) as Omit<LibraryEntry, "scenario">),
      scenario: JSON.parse(scenario) as Scenario,
    };
  }
  save(entry: LibraryEntry): void {
    const { scenario, ...meta } = entry;
    writeFileEnsuringDir(join(this.root, entry.id, "meta.json"), JSON.stringify(meta));
    writeFileEnsuringDir(join(this.root, entry.id, "scenario.json"), JSON.stringify(scenario));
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
  private readonly entries = new Map<string, LibraryEntry>();
  list() {
    return [...this.entries.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string) {
    return this.entries.get(id);
  }
  save(e: LibraryEntry) {
    this.entries.set(e.id, e);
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
