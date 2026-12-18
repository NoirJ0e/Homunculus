import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

/**
 * db.ts — the one library file everything persistent lives in (ADR-0021).
 *
 * Document tables + the columns something looks up by: the deep, per-system
 * shapes (scenario, ledger, sheet, soul, snapshot) are JSON TEXT, read back
 * whole. The schema's version is `PRAGMA user_version`; `MIGRATIONS[n]` takes
 * a library from version n to n+1, and runs once, in a transaction.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE players (
    id         TEXT PRIMARY KEY,
    body       TEXT NOT NULL,
    claim_code TEXT
  );
  CREATE TABLE devices (
    token_hash TEXT PRIMARY KEY,
    player_id  TEXT NOT NULL
  );
  CREATE INDEX devices_player ON devices (player_id);

  CREATE TABLE cards (
    owner_id   TEXT NOT NULL,
    id         TEXT NOT NULL,
    created_at TEXT NOT NULL,
    meta       TEXT NOT NULL,
    soul       TEXT NOT NULL,
    sheet      TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE books (
    id   TEXT PRIMARY KEY,
    body TEXT NOT NULL
  );
  CREATE TABLE book_versions (
    book_id TEXT NOT NULL REFERENCES books (id),
    version INTEGER NOT NULL,
    body    TEXT NOT NULL,
    PRIMARY KEY (book_id, version)
  );

  CREATE TABLE writing_jobs (
    id       TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    since    TEXT NOT NULL,
    body     TEXT NOT NULL
  );
  CREATE INDEX writing_jobs_owner ON writing_jobs (owner_id);

  -- One row per (campaign, kind): setup, meta, roster, exceptions, prep,
  -- scenario, ledger, pause.
  CREATE TABLE campaign_docs (
    campaign_id TEXT NOT NULL,
    kind        TEXT NOT NULL,
    body        TEXT NOT NULL,
    PRIMARY KEY (campaign_id, kind)
  );
  CREATE TABLE souls (
    campaign_id TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    body        TEXT NOT NULL,
    PRIMARY KEY (campaign_id, actor_id)
  );
  CREATE TABLE sheets (
    campaign_id TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    body        TEXT NOT NULL,
    PRIMARY KEY (campaign_id, actor_id)
  );

  -- A room's record: event NULL = only the id is kept (scene-hub.ts).
  CREATE TABLE room_events (
    room  TEXT NOT NULL,
    id    INTEGER NOT NULL,
    event TEXT,
    PRIMARY KEY (room, id)
  );
  `,
  // ADR-0022 #146 — 文字村规, kept like books: the rule, and its versions.
  `
  CREATE TABLE house_rules (
    id   TEXT PRIMARY KEY,
    body TEXT NOT NULL
  );
  CREATE TABLE house_rule_versions (
    rule_id TEXT NOT NULL REFERENCES house_rules (id),
    version INTEGER NOT NULL,
    body    TEXT NOT NULL,
    PRIMARY KEY (rule_id, version)
  );
  `,
  // ADR-0023 #152 — what each agent-played character remembers, per campaign.
  `
  CREATE TABLE recollections (
    campaign_id TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    body        TEXT NOT NULL,
    PRIMARY KEY (campaign_id, actor_id)
  );
  `,
];

/** Open (creating if need be) the library at `path` — `:memory:` for tests —
 *  and bring its schema up to date. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const at = db.pragma("user_version", { simple: true }) as number;
  for (let v = at; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

/** A JSON column read back, or `undefined` for no row. */
export const parsed = <T>(row: { body: string } | undefined): T | undefined =>
  row === undefined ? undefined : (JSON.parse(row.body) as T);
