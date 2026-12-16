import { query, type Options } from "@anthropic-ai/claude-agent-sdk";

/**
 * run-query.ts — one agent call, the same way everywhere (#108).
 *
 * Each agent used to build its own options, collect its own text and decide
 * on its own whether an error throws, is swallowed, or whether there is a
 * deadline at all. The NPC timeout raced a call and walked away from it: the
 * abandoned query kept running and kept billing. Here a call has a deadline
 * that really aborts it, errors throw (callers that want to degrade say so),
 * and an abort comes back as `aborted` with whatever text arrived.
 */
/**
 * Every query() runs isolated from the host machine: no filesystem settings (the
 * SDK otherwise loads ~/.claude — CLAUDE.md, hooks, memory, skills — which leaked
 * into an NPC's lines in the #64 live run) and no built-in tools (bypassPermissions
 * would let any agent run Bash; allowedTools does NOT restrict under bypass). Only
 * the MCP servers a call passes are reachable.
 */
export const ISOLATED: Pick<Options, "settingSources" | "tools" | "model"> = {
  settingSources: [],
  tools: [],
};

/**
 * The model every agent runs on (set once at startup from config). Unset, the
 * SDK picks its own default — claude-sonnet-4-6, an older model that wrote
 * look-alike-character typos into long Chinese text (ADR-0017 prep runs). A
 * call that passes its own `model` after spreading ISOLATED still wins.
 */
export function useAgentModel(model: string): void {
  ISOLATED.model = model;
}

export interface RunOnceOptions {
  readonly prompt: string;
  readonly systemPrompt?: string;
  readonly mcpServers?: Options["mcpServers"];
  /** Documentation only under bypassPermissions — registering a server is
   *  what makes its tools reachable (see ISOLATED). */
  readonly allowedTools?: string[];
  readonly maxTurns: number;
  readonly model?: string;
  /** Carry on an earlier conversation. */
  readonly resume?: string;
  readonly thinking?: boolean;
  /** Cancels the call from outside. */
  readonly signal?: AbortSignal;
  /** Past this the call is aborted. */
  readonly timeoutMs?: number;
  readonly onMessage?: (message: unknown) => void;
  /** Stop reading once true (a tool callback already has what it needs). */
  readonly until?: () => boolean;
}

export interface RunOnceResult {
  readonly text: string;
  readonly session?: string;
  /** Cut short by the deadline or the caller's signal. */
  readonly aborted: boolean;
}

/** The SDK's `query`, injectable so the loop is testable. */
export type QueryFn = (args: { prompt: string; options?: Options }) => AsyncIterable<unknown>;

export async function runOnce(
  o: RunOnceOptions,
  run: QueryFn = query as QueryFn,
): Promise<RunOnceResult> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  if (o.signal?.aborted) stop();
  o.signal?.addEventListener("abort", stop, { once: true });
  const timer = o.timeoutMs !== undefined ? setTimeout(stop, o.timeoutMs) : undefined;
  timer?.unref?.();

  let text = "";
  let session: string | undefined;
  try {
    for await (const raw of run({
      prompt: o.prompt,
      options: {
        ...ISOLATED,
        permissionMode: "bypassPermissions",
        maxTurns: o.maxTurns,
        abortController: abort,
        ...(o.systemPrompt !== undefined && { systemPrompt: o.systemPrompt }),
        ...(o.mcpServers !== undefined && { mcpServers: o.mcpServers }),
        ...(o.allowedTools !== undefined && { allowedTools: o.allowedTools }),
        ...(o.model !== undefined && { model: o.model }),
        ...(o.resume !== undefined && { resume: o.resume }),
        ...(o.thinking === true && { thinking: { type: "enabled" } }),
      },
    })) {
      o.onMessage?.(raw);
      const m = raw as {
        type: string;
        subtype?: string;
        session_id?: string;
        error?: string;
        message?: { content?: Array<{ type: string; text?: string }> };
      };
      if (m.type === "system" && m.subtype === "init") session = m.session_id;
      if (m.type === "assistant") {
        if (m.error) throw new Error(`agent query error: ${m.error}`);
        for (const b of m.message?.content ?? []) if (b.type === "text") text += b.text ?? "";
      }
      if (o.until?.()) break;
    }
  } catch (e) {
    if (!abort.signal.aborted) throw e;
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", stop);
  }
  return { text, ...(session !== undefined && { session }), aborted: abort.signal.aborted };
}
