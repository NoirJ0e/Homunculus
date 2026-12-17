import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CampaignId } from "../../domain/ids.js";

/**
 * On-disk layout for campaign persistence (ADR-0012):
 *
 * ```
 * <dataDir>/campaigns/<campaignId>/
 *   bible.json          (the campaign setup, ADR-0020)
 *   exceptions.json
 *   roster.json
 *   souls/<actorId>.json
 *   sheets/<actorId>.json
 * ```
 *
 * Everything is keyed by campaignId so the directory can later be wrapped by
 * git for ADR-0004 canonicity without rework.
 */
export function campaignDir(dataDir: string, campaign: CampaignId): string {
  return join(dataDir, "campaigns", campaign);
}

/** Read a UTF-8 file, or `undefined` if it does not exist (missing → undefined). */
export function readJsonFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** Write a UTF-8 file, creating parent directories as needed. Atomic (#119):
 *  a crash mid-write leaves the old file, never half a JSON that breaks the
 *  next start. */
export function writeFileEnsuringDir(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, contents, "utf8");
  renameSync(tmp, path);
}
