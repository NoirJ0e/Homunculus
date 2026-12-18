import { deserializeSoul, serializeSoul } from "../../../domain/soul.js";
import type { CardVault, VaultCard } from "../../../ports/card-vault.js";
import type { Player, PlayerStore } from "../../../ports/player-store.js";
import type { WritingJob, WritingJobStore } from "../../../ports/writing-job-store.js";
import { readSheet } from "../../../rules/index.js";
import { parsed, type Db } from "./db.js";

/** Players and the devices that hold them (ADR-0018). Only hashes of device
 *  tokens are ever written. */
export class SqlitePlayerStore implements PlayerStore {
  constructor(private readonly db: Db) {}

  player(id: string): Player | undefined {
    return parsed<Player>(
      this.db.prepare("SELECT body FROM players WHERE id = ?").get(id) as
        | { body: string }
        | undefined,
    );
  }
  savePlayer(player: Player): void {
    this.db
      .prepare(
        `INSERT INTO players (id, body) VALUES (?, ?)
         ON CONFLICT (id) DO UPDATE SET body = excluded.body`,
      )
      .run(player.id, JSON.stringify(player));
  }
  playerOfDevice(tokenHash: string): string | undefined {
    const row = this.db
      .prepare("SELECT player_id FROM devices WHERE token_hash = ?")
      .get(tokenHash) as { player_id: string } | undefined;
    return row?.player_id;
  }
  bindDevice(tokenHash: string, playerId: string): void {
    this.db
      .prepare(
        `INSERT INTO devices (token_hash, player_id) VALUES (?, ?)
         ON CONFLICT (token_hash) DO UPDATE SET player_id = excluded.player_id`,
      )
      .run(tokenHash, playerId);
  }
  deviceCount(playerId: string): number {
    return (
      this.db.prepare("SELECT count(*) AS n FROM devices WHERE player_id = ?").get(playerId) as {
        n: number;
      }
    ).n;
  }

  /** The pairing code a player is claimed with while no device holds them —
   *  kept until used, so a restart doesn't change it. */
  claimCode(id: string): string | undefined {
    const row = this.db.prepare("SELECT claim_code FROM players WHERE id = ?").get(id) as
      | { claim_code: string | null }
      | undefined;
    return row?.claim_code ?? undefined;
  }
  setClaimCode(id: string, code: string | undefined): void {
    this.db.prepare("UPDATE players SET claim_code = ? WHERE id = ?").run(code ?? null, id);
  }
}

/** A player's own cards, outside any campaign (ADR-0016). */
export class SqliteCardVault implements CardVault {
  constructor(
    private readonly db: Db,
    private readonly playerId: string,
  ) {}

  list(): VaultCard[] {
    return this.all().filter((c) => c.kind !== "ai");
  }
  /** #159 — the AI teammates' cards (same table, never listed as the vault). */
  listAi(): VaultCard[] {
    return this.all().filter((c) => c.kind === "ai");
  }
  private all(): VaultCard[] {
    return (
      this.db
        .prepare("SELECT * FROM cards WHERE owner_id = ? ORDER BY created_at DESC")
        .all(this.playerId) as CardRow[]
    )
      .map(cardOf)
      .filter((c): c is VaultCard => c !== undefined);
  }
  get(id: string): VaultCard | undefined {
    const row = this.db
      .prepare("SELECT * FROM cards WHERE owner_id = ? AND id = ?")
      .get(this.playerId, id) as CardRow | undefined;
    return row === undefined ? undefined : cardOf(row);
  }
  save(card: VaultCard): void {
    const { soul, sheet, ...meta } = card;
    this.db
      .prepare(
        `INSERT INTO cards (owner_id, id, created_at, meta, soul, sheet) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner_id, id) DO UPDATE SET
           created_at = excluded.created_at, meta = excluded.meta,
           soul = excluded.soul, sheet = excluded.sheet`,
      )
      .run(
        this.playerId,
        card.id,
        card.createdAt,
        JSON.stringify(meta),
        serializeSoul(soul),
        JSON.stringify(sheet),
      );
  }
}

interface CardRow {
  readonly meta: string;
  readonly soul: string;
  readonly sheet: string;
}

function cardOf(row: CardRow): VaultCard | undefined {
  // #131 — the sheet read through its system (an unreadable one: no card).
  const sheet = readSheet(JSON.parse(row.sheet));
  if (sheet === undefined) return undefined;
  return {
    ...(JSON.parse(row.meta) as Omit<VaultCard, "soul" | "sheet">),
    soul: deserializeSoul(row.soul),
    sheet,
  };
}

/** Books being written for a player's shelf (ADR-0020 #137). */
export class SqliteWritingJobStore implements WritingJobStore {
  constructor(private readonly db: Db) {}
  list(owner: string): readonly WritingJob[] {
    return this.rows("SELECT body FROM writing_jobs WHERE owner_id = ? ORDER BY since DESC", owner);
  }
  all(): readonly WritingJob[] {
    return this.rows("SELECT body FROM writing_jobs ORDER BY since DESC");
  }
  get(id: string): WritingJob | undefined {
    return parsed<WritingJob>(
      this.db.prepare("SELECT body FROM writing_jobs WHERE id = ?").get(id) as
        | { body: string }
        | undefined,
    );
  }
  set(job: WritingJob): void {
    this.db
      .prepare(
        `INSERT INTO writing_jobs (id, owner_id, since, body) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           owner_id = excluded.owner_id, since = excluded.since, body = excluded.body`,
      )
      .run(job.id, job.owner, job.since, JSON.stringify(job));
  }
  private rows(sql: string, ...params: unknown[]): WritingJob[] {
    return (this.db.prepare(sql).all(...params) as { body: string }[]).map(
      (r) => JSON.parse(r.body) as WritingJob,
    );
  }
}
