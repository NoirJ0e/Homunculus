import { AsyncLocalStorage } from "node:async_hooks";

/**
 * reply-scope.ts — which room a command's replies go to (#107).
 *
 * The reply room used to be one module-level variable, set before each
 * command ran: while a minutes-long command (adding an AI seat) was still
 * running, any command from another page overwrote it, and the first one's
 * replies and redirects landed in the second one's room. Each command now
 * runs in its own async context carrying its room, so its awaits — however
 * long — reply where it was asked.
 */
export function createReplyScope() {
  const store = new AsyncLocalStorage<string>();
  return {
    /** Run one command with `room` as its reply room. */
    run<T>(room: string, command: () => Promise<T>): Promise<T> {
      return store.run(room, command);
    },
    /** The reply room of the command running now. */
    room(): string {
      const room = store.getStore();
      if (room === undefined) throw new Error("reply outside a command");
      return room;
    },
  };
}
