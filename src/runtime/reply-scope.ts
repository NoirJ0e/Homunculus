import { AsyncLocalStorage } from "node:async_hooks";

/**
 * reply-scope.ts — which room a command's replies go to (#107).
 *
 * The reply room used to be one module-level variable, set before each
 * command ran: while a minutes-long command (adding an AI seat) was still
 * running, any command from another page overwrote it, and the first one's
 * replies and redirects landed in the second one's room. Each command now
 * runs in its own async context carrying its room, so its awaits — however
 * long — reply where it was asked. It also knows who asked (#114), for the
 * handlers that act on "the player" (their card room, their vault).
 */
export function createReplyScope() {
  const store = new AsyncLocalStorage<{ room: string; player?: string }>();
  const now = () => {
    const s = store.getStore();
    if (s === undefined) throw new Error("reply outside a command");
    return s;
  };
  return {
    /** Run one command with `room` as its reply room, for `player` (#114). */
    run<T>(room: string, command: () => Promise<T>, player?: string): Promise<T> {
      return store.run({ room, ...(player !== undefined && { player }) }, command);
    },
    /** The reply room of the command running now. */
    room(): string {
      return now().room;
    },
    /** #114 — who invoked the command running now. */
    player(): string {
      const p = now().player;
      if (p === undefined) throw new Error("no player for this command");
      return p;
    },
  };
}
