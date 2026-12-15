/**
 * dm-driver.ts — the DM's long-lived self-driving loop (ADR-0009/0010).
 *
 * The DM is an Agent-SDK `query()` that autonomously calls the engine's MCP
 * tools (narrate / await_actors / …). Because `await_actors` blocks (gateway-
 * awaiting the table), one `query()` can run a whole session. The risk is the
 * model ending its turn prematurely; the restart net here simply re-invokes
 * `query()` to continue while the session is still active.
 *
 * `runQuery` is the DI seam: production passes a thunk that starts the real
 * `query({ mcpServers: { engine: createDmMcpServer(referee) }, … })`; tests pass
 * a stub async-iterable. The driver only manages the lifecycle — tool calls
 * happen inside the SDK, against the shared referee.
 */
export interface DmDriverDeps {
  /** Start one DM query turn; the returned stream is drained until it ends.
   *  `resume` is the session of the previous turn (absent on the first): a
   *  restarted DM must carry on from where it was, not open the game again —
   *  a #101 bench run opened the same scene fourteen times without it. */
  readonly runQuery: (resume?: string) => AsyncIterable<unknown>;
  /** Whether the table is still live — gates each (re)start. */
  readonly isSessionActive: () => boolean;
  /** Observe a query that threw; the loop then re-checks `isSessionActive`. */
  readonly onError?: (error: unknown) => void;
  /** Tap each streamed message (observability — feeds the trace sink). The loop
   *  used to discard these; now they can be recorded for debugging + eval. */
  readonly onMessage?: (message: unknown) => void;
}

/** The SDK session id a stream announces (its init message), if any. */
export function sessionIdOf(message: unknown): string | undefined {
  const m = message as { type?: string; subtype?: string; session_id?: string };
  return m?.type === "system" && m.subtype === "init" ? m.session_id : undefined;
}

export async function runDmDriver(deps: DmDriverDeps): Promise<void> {
  let session: string | undefined;
  while (deps.isSessionActive()) {
    try {
      for await (const message of deps.runQuery(session)) {
        session = sessionIdOf(message) ?? session;
        // The model's tool calls drive the table via the in-process MCP server;
        // we tap each message for the trace (or drop it if no observer).
        deps.onMessage?.(message);
      }
    } catch (error) {
      deps.onError?.(error);
      // Fall through to the loop guard — restart iff still active.
    }
  }
}
