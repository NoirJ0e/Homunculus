import type { Scenario } from "../../../domain/scenario.js";
import {
  type Book,
  type BookVersion,
  entryOf,
  type LibraryEntry,
  onShelfOf,
  type PrepReport,
  type ScenarioLibrary,
} from "../../../ports/scenario-store.js";
import { parsed, type Db } from "./db.js";

/**
 * The shelf (ADR-0020): one row per book (what stays the same across its
 * versions) and one per version (content, report, when). A new version is a
 * new row; nothing is overwritten.
 */
export class SqliteScenarioLibrary implements ScenarioLibrary {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private book(id: string): Book | undefined {
    return parsed<Book>(
      this.db.prepare("SELECT body FROM books WHERE id = ?").get(id) as
        | { body: string }
        | undefined,
    );
  }
  private version(id: string, n?: number): BookVersion | undefined {
    return parsed<BookVersion>(
      (n === undefined
        ? this.db
            .prepare(
              "SELECT body FROM book_versions WHERE book_id = ? ORDER BY version DESC LIMIT 1",
            )
            .get(id)
        : this.db
            .prepare("SELECT body FROM book_versions WHERE book_id = ? AND version = ?")
            .get(id, n)) as { body: string } | undefined,
    );
  }

  versions(id: string): readonly Omit<BookVersion, "scenario" | "report">[] {
    // The heads only: the scenario and report stay in the library.
    return (
      this.db
        .prepare(
          `SELECT json_remove(body, '$.scenario', '$.report') AS body
           FROM book_versions WHERE book_id = ? ORDER BY version`,
        )
        .all(id) as { body: string }[]
    ).map((r) => JSON.parse(r.body) as Omit<BookVersion, "scenario" | "report">);
  }
  list(viewer?: string): LibraryEntry[] {
    return (this.db.prepare("SELECT id FROM books").all() as { id: string }[])
      .map((r) => this.get(r.id))
      .filter((e): e is LibraryEntry => e !== undefined && onShelfOf(e, viewer))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string, version?: number): LibraryEntry | undefined {
    const book = this.book(id);
    const v = book && this.version(id, version);
    return book && v ? entryOf(book, v) : undefined;
  }
  add(book: Book, first: { scenario: Scenario; report?: PrepReport }): LibraryEntry {
    const v: BookVersion = { version: 1, updatedAt: book.createdAt, ...first };
    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO books (id, body) VALUES (?, ?)")
        .run(book.id, JSON.stringify(book));
      this.insertVersion(book.id, v);
    })();
    return { ...book, ...v };
  }
  revise(
    id: string,
    next: { scenario: Scenario; report?: PrepReport; note?: string },
  ): LibraryEntry {
    return this.db.transaction(() => {
      const book = this.book(id);
      if (!book) throw new Error(`no book ${id}`);
      const version = (this.version(id)?.version ?? 0) + 1;
      const v: BookVersion = { version, updatedAt: this.now().toISOString(), ...next };
      this.insertVersion(id, v);
      const latest = { ...book, title: next.scenario.title };
      this.db.prepare("UPDATE books SET body = ? WHERE id = ?").run(JSON.stringify(latest), id);
      return { ...latest, ...v };
    })();
  }
  private insertVersion(id: string, v: BookVersion): void {
    this.db
      .prepare("INSERT INTO book_versions (book_id, version, body) VALUES (?, ?, ?)")
      .run(id, v.version, JSON.stringify(v));
  }
}
