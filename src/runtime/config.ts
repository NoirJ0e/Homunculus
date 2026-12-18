/**
 * config.ts — the composition-root config (ADR-0014: local Web substrate).
 *
 * Nothing campaign-specific lives here: campaigns are chosen by URL. This only
 * reads process-level knobs, each with a working default, so a bare `npm start`
 * (plus Agent-SDK auth, read separately by `resolveAuth`) runs.
 */
export interface RuntimeConfig {
  /** Port the Web substrate serves the SPA + API on. */
  readonly port: number;
  /** Address the server binds. Loopback by default; set HOST to a Tailscale IP
   *  (or 0.0.0.0) to reach the table from a phone (#73). There is NO auth. */
  readonly host: string;
  /** The local human's actor id (single-user v1). */
  readonly humanId: string;
  /** The local human's display name at the table. */
  readonly humanName: string;
  /** #81 OpenRouter key for the Jev skill judge; absent → exact names only. */
  readonly openrouterKey?: string;
  /** The model every agent runs on (DM, NPCs, assistants, verifier). The
   *  SDK's own default is claude-sonnet-4-6, which wrote look-alike-character
   *  typos into long Chinese text (泊位 → 泸位). Full ids only: the `sonnet`
   *  alias still means 4.6. */
  readonly agentModel: string;
  /** ADR-0017 the scenario-prep agent's model. Prep writes each book (and adapts it) and
   *  is the heart of the game, so it gets the best model: Opus 5.5 matched
   *  Sonnet 5.5's speed (~6–10 min) and wrote clocks that react to what the
   *  players did ("if X was protected, take Y instead"). */
  readonly prepModel: string;
  /** #53 一次 NPC 生成尝试的超时上限 (ms) — wraps AgentNpc.generate. */
  readonly npcGenTimeoutMs: number;
  /** #53 NPC 生成的总尝试次数 = 1 次初次 + N 次重试. */
  readonly npcGenMaxAttempts: number;
  /** #53 所有尝试合计的墙钟预算 (ms) — caps total wall time. */
  readonly npcGenTotalBudgetMs: number;
  /** ADR-0023 #153 — fewer new posts than this since a character's last
   *  dream → no dream. */
  readonly dreamMinNew: number;
  /** #153 — the table quiet this long → its characters dream. Just under the
   *  prompt cache's life: the cache was going cold anyway. */
  readonly dreamIdleMs: number;
  /** #153 — this many undreamt posts → a character dreams at once (spends a
   *  warm cache: keep it high). */
  readonly dreamHardCap: number;
}

/** Parse a positive-int env var; fall back to `fallback` on missing/invalid. */
function intEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined) return fallback;
  // Number() (not parseInt) so "1.5x" is rejected whole rather than read as 1.
  const n = Number(raw);
  // NaN / non-integer / non-positive → not a usable threshold; use the default.
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function buildRuntimeConfig(env: NodeJS.ProcessEnv): RuntimeConfig {
  return {
    port: intEnv(env, "WEB_PORT", 8787),
    host: env.HOST?.trim() || "127.0.0.1",
    humanId: env.HUMAN_ID || "player",
    humanName: env.HUMAN_NAME || "玩家",
    ...(env.OPENROUTER_KEY?.trim() && { openrouterKey: env.OPENROUTER_KEY.trim() }),
    agentModel: env.AGENT_MODEL?.trim() || "claude-sonnet-5-5",
    prepModel: env.PREP_MODEL?.trim() || "claude-opus-5-5",
    npcGenTimeoutMs: intEnv(env, "NPC_GEN_TIMEOUT_MS", 30_000),
    npcGenMaxAttempts: intEnv(env, "NPC_GEN_MAX_ATTEMPTS", 3),
    npcGenTotalBudgetMs: intEnv(env, "NPC_GEN_TOTAL_BUDGET_MS", 90_000),
    dreamMinNew: intEnv(env, "DREAM_MIN_NEW", 20),
    dreamIdleMs: intEnv(env, "DREAM_IDLE_MS", 270_000),
    dreamHardCap: intEnv(env, "DREAM_HARD_CAP", 300),
  };
}

/** Whether a bind address only accepts connections from this machine. */
export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}
