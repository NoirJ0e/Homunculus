import type { Book } from "../../src/ports/scenario-store.js";

/** A private CoC book of the local player's (ADR-0020), for library tests. */
export const bookOf = (id: string, title: string, over: Partial<Book> = {}): Book => ({
  id,
  title,
  premise: "p",
  system: "coc7",
  setting: {},
  ownerId: "player",
  visibility: "private",
  mode: "quick",
  createdAt: "2026-12-15T00:00:00.000Z",
  ...over,
});
