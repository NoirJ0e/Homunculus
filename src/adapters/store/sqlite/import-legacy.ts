import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Scenario } from "../../../domain/scenario.js";
import type { Book, BookVersion, PrepReport } from "../../../ports/scenario-store.js";
import type { Db } from "./db.js";

/** The directories the JSON stores kept (ADR-0012, ADR-0016, ADR-0020). */
const LEGACY = ["campaigns", "players", "devices", "scenarios", "rooms"] as const;

/** Where they are moved once imported. */
export const LEGACY_BACKUP = ".pre-sqlite";

/**
 * ADR-0021 — bring a data dir from before the library into it: every JSON
 * the file stores wrote goes into its table, then the directories move to
 * `<dataDir>/.pre-sqlite/`. Safe to run on every start: nothing left to
 * import is a no-op, and a row already in the library is left as it is.
 * Traces stay where they are (they were never a store).
 */
export function importLegacy(dataDir: string, db: Db, owner: string): void {
  const present = LEGACY.filter((d) => existsSync(join(dataDir, d)));
  if (present.length === 0) return;
  migrateShelf(dataDir, owner);
  db.transaction(() => {
    importPlayers(dataDir, db);
    importDevices(dataDir, db);
    importShelf(dataDir, db);
    importCampaigns(dataDir, db);
    importRooms(dataDir, db);
  })();
  const backup = join(dataDir, LEGACY_BACKUP);
  mkdirSync(backup, { recursive: true });
  for (const d of present) {
    const to = existsSync(join(backup, d)) ? join(backup, `${d}-${Date.now()}`) : join(backup, d);
    renameSync(join(dataDir, d), to);
  }
}

function importPlayers(dataDir: string, db: Db): void {
  const player = db.prepare("INSERT OR IGNORE INTO players (id, body) VALUES (?, ?)");
  const claim = db.prepare("UPDATE players SET claim_code = ? WHERE id = ? AND claim_code IS NULL");
  const card = db.prepare(
    `INSERT OR IGNORE INTO cards (owner_id, id, created_at, meta, soul, sheet)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const job = db.prepare(
    "INSERT OR IGNORE INTO writing_jobs (id, owner_id, since, body) VALUES (?, ?, ?, ?)",
  );
  for (const id of dirs(join(dataDir, "players"))) {
    const root = join(dataDir, "players", id);
    const profile = read(join(root, "profile.json"));
    if (profile !== undefined) player.run(id, profile);
    const code = read(join(root, "claim-code"))?.trim();
    if (code) claim.run(code, id);
    for (const cid of dirs(join(root, "cards"))) {
      const at = join(root, "cards", cid);
      const [meta, soul, sheet] = ["meta", "soul", "sheet"].map((f) => read(join(at, `${f}.json`)));
      if (meta === undefined || soul === undefined || sheet === undefined) continue;
      const { createdAt } = JSON.parse(meta) as { createdAt: string };
      card.run(id, cid, createdAt, meta, soul, sheet);
    }
    for (const f of files(join(root, "writing"), ".json")) {
      const body = read(join(root, "writing", f))!;
      const j = JSON.parse(body) as { id: string; owner: string; since: string };
      job.run(j.id, j.owner, j.since, body);
    }
  }
}

function importDevices(dataDir: string, db: Db): void {
  const device = db.prepare("INSERT OR IGNORE INTO devices (token_hash, player_id) VALUES (?, ?)");
  for (const f of files(join(dataDir, "devices"), ".json")) {
    const { player } = JSON.parse(read(join(dataDir, "devices", f))!) as { player: string };
    device.run(f.slice(0, -5), player);
  }
}

function importShelf(dataDir: string, db: Db): void {
  const book = db.prepare("INSERT OR IGNORE INTO books (id, body) VALUES (?, ?)");
  const version = db.prepare(
    "INSERT OR IGNORE INTO book_versions (book_id, version, body) VALUES (?, ?, ?)",
  );
  for (const id of dirs(join(dataDir, "scenarios"))) {
    const root = join(dataDir, "scenarios", id);
    const body = read(join(root, "book.json"));
    if (body === undefined) continue;
    book.run(id, body);
    for (const f of files(root, ".json")) {
      const n = /^v(\d+)\.json$/.exec(f)?.[1];
      if (n !== undefined) version.run(id, Number(n), read(join(root, f))!);
    }
  }
}

/** A campaign dir's documents, by file → kind. */
const DOCS: Readonly<Record<string, string>> = {
  "bible.json": "setup",
  "meta.json": "meta",
  "roster.json": "roster",
  "exceptions.json": "exceptions",
  "prep.json": "prep",
  "scenario.json": "scenario",
  "ledger.json": "ledger",
  "pause.json": "pause",
};

function importCampaigns(dataDir: string, db: Db): void {
  const doc = db.prepare(
    "INSERT OR IGNORE INTO campaign_docs (campaign_id, kind, body) VALUES (?, ?, ?)",
  );
  const soul = db.prepare(
    "INSERT OR IGNORE INTO souls (campaign_id, actor_id, body) VALUES (?, ?, ?)",
  );
  const sheet = db.prepare(
    "INSERT OR IGNORE INTO sheets (campaign_id, actor_id, body) VALUES (?, ?, ?)",
  );
  for (const c of dirs(join(dataDir, "campaigns"))) {
    const root = join(dataDir, "campaigns", c);
    for (const [file, kind] of Object.entries(DOCS)) {
      const body = read(join(root, file));
      if (body === undefined) continue;
      doc.run(c, kind, kind === "setup" ? setupOf(body) : body);
    }
    for (const f of files(join(root, "souls"), ".json")) {
      const body = read(join(root, "souls", f))!;
      soul.run(c, (JSON.parse(body) as { id: string }).id, body);
    }
    for (const f of files(join(root, "sheets"), ".json"))
      sheet.run(c, f.slice(0, -5), read(join(root, "sheets", f))!);
  }
}

/** A bible from before ADR-0020 also carries the old spine and secret: only
 *  the setup is kept. */
function setupOf(body: string): string {
  const { system, tone, era, levelBand, bespokeRules } = JSON.parse(body) as Record<
    string,
    unknown
  >;
  return JSON.stringify({ system, tone, era, levelBand, bespokeRules });
}

function importRooms(dataDir: string, db: Db): void {
  const event = db.prepare("INSERT OR IGNORE INTO room_events (room, id, event) VALUES (?, ?, ?)");
  for (const c of dirs(join(dataDir, "rooms"))) {
    for (const f of files(join(dataDir, "rooms", c), ".jsonl")) {
      const room = `${decodeURIComponent(c)}/${decodeURIComponent(f.slice(0, -6))}`;
      for (const line of read(join(dataDir, "rooms", c, f))!.split("\n")) {
        let row: { id?: unknown; event?: unknown };
        try {
          row = JSON.parse(line) as typeof row;
        } catch {
          continue; // a line torn by a crash mid-append
        }
        if (typeof row.id !== "number") continue;
        event.run(room, row.id, row.event === undefined ? null : JSON.stringify(row.event));
      }
    }
  }
}

/**
 * ADR-0020 #135 — move a pre-versioning data dir onto the shelf: each
 * `scenarios/<id>/{meta,scenario}.json` becomes a private CoC book of
 * `owner`'s at version 1, and every campaign copied from one records that it
 * runs version 1. Runs on the JSON, before the import reads it.
 */
export function migrateShelf(dataDir: string, owner: string): void {
  const root = join(dataDir, "scenarios");
  for (const id of dirs(root)) {
    const meta = read(join(root, id, "meta.json"));
    const scenario = read(join(root, id, "scenario.json"));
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
    writeFileSync(join(root, id, "v1.json"), JSON.stringify(v1));
    writeFileSync(join(root, id, "book.json"), JSON.stringify(book));
    rmSync(join(root, id, "scenario.json"));
    rmSync(join(root, id, "meta.json"));
  }
  for (const c of dirs(join(dataDir, "campaigns"))) {
    const path = join(dataDir, "campaigns", c, "prep.json");
    const json = read(path);
    if (json === undefined) continue;
    const st = JSON.parse(json) as { state: string; version?: number };
    if ((st.state === "ready" || st.state === "adapting") && st.version === undefined)
      writeFileSync(path, JSON.stringify({ ...st, version: 1 }));
  }
}

function read(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

function dirs(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function files(path: string, ext: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(ext))
      .map((e) => e.name);
  } catch {
    return [];
  }
}
