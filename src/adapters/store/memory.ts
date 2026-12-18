import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { Recollection } from "../../domain/recollection.js";
import type { RecollectionStore } from "../../ports/dreamer.js";
import type { Ledger } from "../../domain/scenario-ledger.js";
import type { Scenario } from "../../domain/scenario.js";
import type { CardVault, VaultCard } from "../../ports/card-vault.js";
import type { Player, PlayerStore } from "../../ports/player-store.js";
import {
  type Book,
  type BookContent,
  type BookVersion,
  type CampaignScenarioStore,
  entryOf,
  onShelfOf,
  type PrepStatus,
  type ScenarioLibrary,
} from "../../ports/scenario-store.js";
import type { WritingJob, WritingJobStore } from "../../ports/writing-job-store.js";
import {
  visibleTo,
  type HouseRule,
  type HouseRuleRevision,
  type HouseRuleStore,
  type HouseRuleText,
  type HouseRuleVersion,
} from "../../ports/house-rule-store.js";
import type { Visibility } from "../../ports/scenario-store.js";
import type { CharacterResources, ResourceStore } from "../../ports/resource-store.js";

/** In-memory twins of the SQLite stores (tests, the web fake, the echo fake). */

/** In-memory {@link CardVault} (tests, the echo fake). */
export class MemoryCardVault implements CardVault {
  private readonly cards = new Map<string, VaultCard>();
  list(): VaultCard[] {
    return this.all().filter((c) => c.kind !== "ai");
  }
  listAi(): VaultCard[] {
    return this.all().filter((c) => c.kind === "ai");
  }
  private all(): VaultCard[] {
    return [...this.cards.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string): VaultCard | undefined {
    return this.cards.get(id);
  }
  save(card: VaultCard): void {
    this.cards.set(card.id, card);
  }
}

/** In-memory twin (tests, the web fake). */
export class MemoryPlayerStore implements PlayerStore {
  private readonly players = new Map<string, Player>();
  private readonly devices = new Map<string, string>();
  player(id: string) {
    return this.players.get(id);
  }
  savePlayer(p: Player) {
    this.players.set(p.id, p);
  }
  playerOfDevice(h: string) {
    return this.devices.get(h);
  }
  bindDevice(h: string, id: string) {
    this.devices.set(h, id);
  }
  deviceCount(id: string) {
    return [...this.devices.values()].filter((p) => p === id).length;
  }
}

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
  add(book: Book, first: BookContent) {
    const v: BookVersion = { version: 1, updatedAt: book.createdAt, ...first };
    this.books.set(book.id, book);
    this.vs.set(book.id, [v]);
    return { ...book, ...v };
  }
  revise(id: string, next: BookContent & { readonly note?: string }) {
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

/** ADR-0022 — 文字村规, in memory. */
export class MemoryHouseRuleStore implements HouseRuleStore {
  private readonly rules = new Map<string, HouseRule>();
  private readonly vs = new Map<string, HouseRuleVersion[]>();
  constructor(private readonly now: () => Date = () => new Date()) {}
  list(viewer?: string) {
    return [...this.rules.keys()]
      .map((id) => this.get(id)!)
      .filter((e) => visibleTo(e, viewer))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string, version?: number) {
    const rule = this.rules.get(id);
    const all = this.vs.get(id) ?? [];
    const v = version === undefined ? all.at(-1) : all.find((x) => x.version === version);
    return rule && v ? { ...rule, ...v } : undefined;
  }
  versions(id: string) {
    return (this.vs.get(id) ?? []).map(({ text: _t, ...head }) => head);
  }
  add(rule: HouseRule, first: { text: HouseRuleText }) {
    const v: HouseRuleVersion = { version: 1, updatedAt: rule.createdAt, text: first.text };
    this.rules.set(rule.id, rule);
    this.vs.set(rule.id, [v]);
    return { ...rule, ...v };
  }
  revise(id: string, next: HouseRuleRevision) {
    const rule = this.rules.get(id);
    if (!rule) throw new Error(`no house rule ${id}`);
    const all = this.vs.get(id)!;
    const v: HouseRuleVersion = {
      version: all.at(-1)!.version + 1,
      updatedAt: this.now().toISOString(),
      text: next.text,
      ...(next.note !== undefined && { note: next.note }),
    };
    all.push(v);
    const latest = { ...rule, label: next.label, systems: next.systems };
    this.rules.set(id, latest);
    return { ...latest, ...v };
  }
  setVisibility(id: string, visibility: Visibility) {
    const rule = this.rules.get(id);
    if (!rule) throw new Error(`no house rule ${id}`);
    this.rules.set(id, { ...rule, visibility });
    return this.get(id)!;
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

/** In-memory {@link ResourceStore} (ADR-0022 #140). */
export class MemoryResourceStore implements ResourceStore {
  private readonly docs = new Map<string, CharacterResources>();
  get(c: CampaignId) {
    return this.docs.get(c);
  }
  set(c: CampaignId, r: CharacterResources) {
    this.docs.set(c, r);
  }
}

/** In-memory {@link RecollectionStore} (ADR-0023 #152). */
export class MemoryRecollectionStore implements RecollectionStore {
  private readonly docs = new Map<string, Recollection>();
  load(c: CampaignId, a: ActorId) {
    return this.docs.get(`${c}\u0000${a}`);
  }
  save(c: CampaignId, a: ActorId, r: Recollection) {
    this.docs.set(`${c}\u0000${a}`, r);
  }
  list(c: CampaignId) {
    return [...this.docs]
      .filter(([k]) => k.startsWith(`${c}\u0000`))
      .map(([k, recollection]) => ({ actor: k.slice(c.length + 1) as ActorId, recollection }));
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
