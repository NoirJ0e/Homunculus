import type { Envelope, RoomStore } from "../../web/scene-hub.js";
import type { Db } from "./db.js";

/**
 * A page's history across a restart: one row per published event, with the
 * event when it is part of the record, without when only its id is (so ids go
 * on past it after a restart).
 */
export class SqliteRoomStore implements RoomStore {
  constructor(private readonly db: Db) {}

  rooms(): string[] {
    return (
      this.db.prepare("SELECT DISTINCT room FROM room_events ORDER BY room").all() as {
        room: string;
      }[]
    ).map((r) => r.room);
  }

  load(room: string): { events: Envelope[]; lastId: number } {
    const rows = this.db
      .prepare("SELECT id, event FROM room_events WHERE room = ? ORDER BY id")
      .all(room) as { id: number; event: string | null }[];
    return {
      events: rows
        .filter((r) => r.event !== null)
        .map((r) => ({ id: r.id, event: JSON.parse(r.event!) as Envelope["event"] })),
      lastId: rows.at(-1)?.id ?? 0,
    };
  }

  append(room: string, id: number, event?: Envelope["event"]): void {
    this.db
      .prepare("INSERT OR REPLACE INTO room_events (room, id, event) VALUES (?, ?, ?)")
      .run(room, id, event === undefined ? null : JSON.stringify(event));
  }
}
