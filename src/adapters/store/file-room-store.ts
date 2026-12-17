import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Envelope, RoomStore } from "../web/scene-hub.js";
import { readJsonFile } from "./layout.js";

/**
 * File-backed {@link RoomStore}: a page's history survives a restart.
 *
 * ```
 * <dataDir>/rooms/<campaign>/<scene>.jsonl
 * ```
 *
 * Append-only, one line per published event: `{"id":7,"event":{…}}` when it
 * is part of the record, `{"id":8}` when only its id is (so ids go on past it
 * after a restart). A line torn by a crash mid-append is skipped on reading.
 */
export class FileRoomStore implements RoomStore {
  constructor(private readonly dataDir: string) {}

  rooms(): string[] {
    const root = join(this.dataDir, "rooms");
    const dirs = (path: string) => {
      try {
        return readdirSync(path, { withFileTypes: true });
      } catch {
        return [];
      }
    };
    return dirs(root)
      .filter((c) => c.isDirectory())
      .flatMap((c) =>
        dirs(join(root, c.name))
          .filter((f) => f.isFile() && f.name.endsWith(".jsonl"))
          .map((f) => `${decodeURIComponent(c.name)}/${decodeURIComponent(f.name.slice(0, -6))}`),
      );
  }

  load(room: string): { events: Envelope[]; lastId: number } {
    const events: Envelope[] = [];
    let lastId = 0;
    for (const line of (readJsonFile(this.pathFor(room)) ?? "").split("\n")) {
      let row: { id?: unknown; event?: Envelope["event"] };
      try {
        row = JSON.parse(line) as typeof row;
      } catch {
        continue;
      }
      if (typeof row.id !== "number") continue;
      lastId = Math.max(lastId, row.id);
      if (row.event !== undefined) events.push({ id: row.id, event: row.event });
    }
    return { events, lastId };
  }

  append(room: string, id: number, event?: Envelope["event"]): void {
    const path = this.pathFor(room);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(event === undefined ? { id } : { id, event })}\n`);
  }

  /** A room is "<campaign>/<scene>"; each part becomes one safe path segment
   *  (never "..", never a separator). */
  private pathFor(room: string): string {
    const cut = room.indexOf("/");
    const part = (s: string) => encodeURIComponent(s).replace(/^\./, "%2E");
    return join(
      this.dataDir,
      "rooms",
      part(room.slice(0, cut)),
      `${part(room.slice(cut + 1))}.jsonl`,
    );
  }
}
