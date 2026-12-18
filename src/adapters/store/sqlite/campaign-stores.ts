import { actorId, campaignId, type ActorId, type CampaignId } from "../../../domain/ids.js";
import type { CampaignSetup } from "../../../domain/campaign.js";
import type { RosterEntry, SanctionedException } from "../../../domain/card-lifecycle.js";
import type { Scenario } from "../../../domain/scenario.js";
import type { Ledger } from "../../../domain/scenario-ledger.js";
import { deserializeSoul, serializeSoul, type Soul } from "../../../domain/soul.js";
import type { Recollection } from "../../../domain/recollection.js";
import type { RefereeSnapshot } from "../../../engine/referee.js";
import type { RecollectionStore } from "../../../ports/dreamer.js";
import type { CampaignMeta, CampaignMetaStore } from "../../../ports/campaign-meta-store.js";
import type { CampaignStore } from "../../../ports/campaign-store.js";
import type { CardStore, CharacterSheet } from "../../../ports/card-store.js";
import type { CardWriter } from "../../../ports/card-writer.js";
import type { ExceptionStore } from "../../../ports/exception-store.js";
import type { RosterStore } from "../../../ports/roster-store.js";
import type { CharacterResources, ResourceStore } from "../../../ports/resource-store.js";
import type { CampaignScenarioStore, PrepStatus } from "../../../ports/scenario-store.js";
import type { SoulStore } from "../../../ports/soul-store.js";
import { readSheet } from "../../../rules/index.js";
import { parsed, type Db } from "./db.js";

type Kind =
  | "setup"
  | "meta"
  | "roster"
  | "exceptions"
  | "prep"
  | "scenario"
  | "ledger"
  | "pause"
  | "resources";

/** A campaign's documents (ADR-0021): one JSON row per (campaign, kind). */
class CampaignDocs {
  constructor(private readonly db: Db) {}
  get<T>(campaign: CampaignId, kind: Kind): T | undefined {
    return parsed<T>(
      this.db
        .prepare("SELECT body FROM campaign_docs WHERE campaign_id = ? AND kind = ?")
        .get(campaign, kind) as { body: string } | undefined,
    );
  }
  set(campaign: CampaignId, kind: Kind, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO campaign_docs (campaign_id, kind, body) VALUES (?, ?, ?)
         ON CONFLICT (campaign_id, kind) DO UPDATE SET body = excluded.body`,
      )
      .run(campaign, kind, JSON.stringify(value));
  }
  delete(campaign: CampaignId, kind: Kind): void {
    this.db
      .prepare("DELETE FROM campaign_docs WHERE campaign_id = ? AND kind = ?")
      .run(campaign, kind);
  }
  campaigns(kind: Kind): CampaignId[] {
    return (
      this.db
        .prepare("SELECT campaign_id FROM campaign_docs WHERE kind = ? ORDER BY campaign_id")
        .all(kind) as { campaign_id: string }[]
    ).map((r) => campaignId(r.campaign_id));
  }
}

/** The campaign's setup, copied from its book (ADR-0020). */
export class SqliteCampaignStore implements CampaignStore {
  private readonly docs: CampaignDocs;
  constructor(db: Db) {
    this.docs = new CampaignDocs(db);
  }
  get(campaign: CampaignId): CampaignSetup | undefined {
    return this.docs.get(campaign, "setup");
  }
  set(campaign: CampaignId, setup: CampaignSetup): void {
    this.docs.set(campaign, "setup", setup);
  }
  /** Every campaign with a setup on record (the lobby list). */
  list(): CampaignId[] {
    return this.docs.campaigns("setup");
  }
}

export class SqliteCampaignMetaStore implements CampaignMetaStore {
  private readonly docs: CampaignDocs;
  constructor(db: Db) {
    this.docs = new CampaignDocs(db);
  }
  get(campaign: CampaignId): CampaignMeta | undefined {
    return this.docs.get(campaign, "meta");
  }
  set(campaign: CampaignId, meta: CampaignMeta): void {
    this.docs.set(campaign, "meta", meta);
  }
}

export class SqliteRosterStore implements RosterStore {
  private readonly docs: CampaignDocs;
  constructor(private readonly db: Db) {
    this.docs = new CampaignDocs(db);
  }
  get(campaign: CampaignId): readonly RosterEntry[] | undefined {
    return this.docs.get(campaign, "roster");
  }
  set(campaign: CampaignId, roster: readonly RosterEntry[]): void {
    this.docs.set(campaign, "roster", roster);
  }
  markApproved(campaign: CampaignId, actor: ActorId): void {
    this.db.transaction(() => {
      const roster = this.get(campaign);
      if (roster === undefined) return;
      this.set(
        campaign,
        roster.map((e) => (e.actorId === actor ? { ...e, approved: true } : e)),
      );
    })();
  }
}

export class SqliteExceptionStore implements ExceptionStore {
  private readonly docs: CampaignDocs;
  constructor(private readonly db: Db) {
    this.docs = new CampaignDocs(db);
  }
  list(campaign: CampaignId): readonly SanctionedException[] {
    return this.docs.get(campaign, "exceptions") ?? [];
  }
  add(campaign: CampaignId, exception: SanctionedException): void {
    this.db.transaction(() => {
      this.docs.set(campaign, "exceptions", [...this.list(campaign), exception]);
    })();
  }
}

/** The campaign's own copy of its book, its prep status and its ledger. */
export class SqliteCampaignScenarioStore implements CampaignScenarioStore {
  private readonly docs: CampaignDocs;
  constructor(db: Db) {
    this.docs = new CampaignDocs(db);
  }
  status(campaign: CampaignId): PrepStatus | undefined {
    return this.docs.get(campaign, "prep");
  }
  setStatus(campaign: CampaignId, status: PrepStatus): void {
    this.docs.set(campaign, "prep", status);
  }
  scenario(campaign: CampaignId): Scenario | undefined {
    return this.docs.get(campaign, "scenario");
  }
  setScenario(campaign: CampaignId, scenario: Scenario): void {
    this.docs.set(campaign, "scenario", scenario);
  }
  ledger(campaign: CampaignId): Ledger | undefined {
    return this.docs.get(campaign, "ledger");
  }
  setLedger(campaign: CampaignId, ledger: Ledger): void {
    this.docs.set(campaign, "ledger", ledger);
  }
}

/** ADR-0022 #140 — what each character holds under the table's 机制村规: a
 *  campaign doc of its own (not the card's, not the scenario's ledger). */
export class SqliteResourceStore implements ResourceStore {
  private readonly docs: CampaignDocs;
  constructor(db: Db) {
    this.docs = new CampaignDocs(db);
  }
  get(campaign: CampaignId): CharacterResources | undefined {
    return this.docs.get(campaign, "resources");
  }
  set(campaign: CampaignId, resources: CharacterResources): void {
    this.docs.set(campaign, "resources", resources);
  }
}

/** What each agent-played character remembers, per campaign (ADR-0023 #152). */
export class SqliteRecollectionStore implements RecollectionStore {
  constructor(private readonly db: Db) {}
  load(campaign: CampaignId, actor: ActorId): Recollection | undefined {
    return parsed<Recollection>(
      this.db
        .prepare("SELECT body FROM recollections WHERE campaign_id = ? AND actor_id = ?")
        .get(campaign, actor) as { body: string } | undefined,
    );
  }
  save(campaign: CampaignId, actor: ActorId, recollection: Recollection): void {
    this.db
      .prepare(
        `INSERT INTO recollections (campaign_id, actor_id, body) VALUES (?, ?, ?)
         ON CONFLICT (campaign_id, actor_id) DO UPDATE SET body = excluded.body`,
      )
      .run(campaign, actor, JSON.stringify(recollection));
  }
  list(campaign: CampaignId): { actor: ActorId; recollection: Recollection }[] {
    return (
      this.db
        .prepare("SELECT actor_id, body FROM recollections WHERE campaign_id = ? ORDER BY actor_id")
        .all(campaign) as { actor_id: string; body: string }[]
    ).map((r) => ({
      actor: actorId(r.actor_id),
      recollection: JSON.parse(r.body) as Recollection,
    }));
  }
}

/** A held barrier is the pause / save state (ADR-0003, #41). */
export class SqlitePauseStore {
  private readonly docs: CampaignDocs;
  constructor(db: Db) {
    this.docs = new CampaignDocs(db);
  }
  save(campaign: CampaignId, snapshot: RefereeSnapshot): void {
    this.docs.set(campaign, "pause", snapshot);
  }
  load(campaign: CampaignId): RefereeSnapshot | undefined {
    return this.docs.get(campaign, "pause");
  }
  clear(campaign: CampaignId): void {
    this.docs.delete(campaign, "pause");
  }
}

/** Souls are per campaign (ADR-0012): the same actor id in two campaigns is
 *  two souls. */
export class SqliteSoulStore implements SoulStore {
  constructor(
    private readonly db: Db,
    private readonly campaign: CampaignId,
  ) {}
  load(id: ActorId): Soul | undefined {
    const row = this.db
      .prepare("SELECT body FROM souls WHERE campaign_id = ? AND actor_id = ?")
      .get(this.campaign, id) as { body: string } | undefined;
    return row === undefined ? undefined : deserializeSoul(row.body);
  }
  save(soul: Soul): void {
    this.db
      .prepare(
        `INSERT INTO souls (campaign_id, actor_id, body) VALUES (?, ?, ?)
         ON CONFLICT (campaign_id, actor_id) DO UPDATE SET body = excluded.body`,
      )
      .run(this.campaign, soul.id, serializeSoul(soul));
  }
}

/**
 * READ-ONLY {@link CardStore} for one campaign — the view the AIDM receives.
 * No write method on purpose (ADR-0002 red line); writes go through
 * {@link SqliteCardWriter}.
 */
export class SqliteCardStore implements CardStore {
  constructor(
    private readonly db: Db,
    private readonly campaign: CampaignId,
  ) {}
  read(actor: ActorId): CharacterSheet | undefined {
    const row = this.db
      .prepare("SELECT body FROM sheets WHERE campaign_id = ? AND actor_id = ?")
      .get(this.campaign, actor) as { body: string } | undefined;
    // #131 — read through the sheet's system, so an old card comes back typed.
    return row === undefined ? undefined : readSheet(JSON.parse(row.body));
  }
}

/** The non-AIDM write seam ({@link CardWriter}): card creation / verify-bind. */
export class SqliteCardWriter implements CardWriter {
  constructor(private readonly db: Db) {}
  write(campaign: CampaignId, actor: ActorId, sheet: CharacterSheet): void {
    this.db
      .prepare(
        `INSERT INTO sheets (campaign_id, actor_id, body) VALUES (?, ?, ?)
         ON CONFLICT (campaign_id, actor_id) DO UPDATE SET body = excluded.body`,
      )
      .run(campaign, actor, JSON.stringify(sheet));
  }
}
