import { readdirSync } from "node:fs";
import { join } from "node:path";
import { deserializeSoul, serializeSoul } from "../../domain/soul.js";
import type { CardVault, VaultCard } from "../../ports/card-vault.js";
import { readJsonFile, writeFileEnsuringDir } from "./layout.js";
import { readSheet } from "../../rules/index.js";

/**
 * File-backed {@link CardVault}: `<dataDir>/players/<playerId>/cards/<cardId>/`
 * holds `meta.json` (id, system, createdAt, origin), `soul.json` and
 * `sheet.json` (ADR-0016) — the same soul/sheet shapes a campaign stores.
 */
export class FileCardVault implements CardVault {
  private readonly root: string;

  constructor(dataDir: string, playerId: string) {
    this.root = join(dataDir, "players", playerId, "cards");
  }

  list(): VaultCard[] {
    let ids: string[];
    try {
      ids = readdirSync(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    return ids
      .map((id) => this.get(id))
      .filter((c): c is VaultCard => c !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): VaultCard | undefined {
    const dir = join(this.root, id);
    const meta = readJsonFile(join(dir, "meta.json"));
    const soul = readJsonFile(join(dir, "soul.json"));
    const sheet = readJsonFile(join(dir, "sheet.json"));
    if (meta === undefined || soul === undefined || sheet === undefined) return undefined;
    // #131 — the sheet read through its system (an unreadable one: no card).
    const read = readSheet(JSON.parse(sheet));
    if (read === undefined) return undefined;
    return {
      ...(JSON.parse(meta) as Omit<VaultCard, "soul" | "sheet">),
      soul: deserializeSoul(soul),
      sheet: read,
    };
  }

  save(card: VaultCard): void {
    const dir = join(this.root, card.id);
    const { soul, sheet, ...meta } = card;
    writeFileEnsuringDir(join(dir, "meta.json"), JSON.stringify(meta));
    writeFileEnsuringDir(join(dir, "soul.json"), serializeSoul(soul));
    writeFileEnsuringDir(join(dir, "sheet.json"), JSON.stringify(sheet));
  }
}

/** In-memory {@link CardVault} (tests, the echo fake). */
export class MemoryCardVault implements CardVault {
  private readonly cards = new Map<string, VaultCard>();
  list(): VaultCard[] {
    return [...this.cards.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string): VaultCard | undefined {
    return this.cards.get(id);
  }
  save(card: VaultCard): void {
    this.cards.set(card.id, card);
  }
}
