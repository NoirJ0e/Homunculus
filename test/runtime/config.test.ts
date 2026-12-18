import { describe, expect, test } from "vite-plus/test";
import { buildRuntimeConfig, isLoopbackHost } from "../../src/runtime/config.js";

const fullEnv = {};

describe("buildRuntimeConfig — process knobs with working defaults (ADR-0014)", () => {
  test("needs no Discord vars: an empty env yields a runnable config", () => {
    const cfg = buildRuntimeConfig({});
    expect(cfg.port).toBe(8787);
    expect(cfg.host).toBe("127.0.0.1");
    expect(cfg.humanId).toBe("player");
    expect(cfg.humanName).toBe("玩家");
  });

  test("port and the local human's seat come from env", () => {
    const cfg = buildRuntimeConfig({
      WEB_PORT: "9000",
      HUMAN_ID: "701803840193691649",
      HUMAN_NAME: "阿乔",
    });
    expect(cfg.port).toBe(9000);
    expect(cfg.humanId).toBe("701803840193691649");
    expect(cfg.humanName).toBe("阿乔");
  });

  test("#153 dreaming knobs: defaults, and from env", () => {
    const d = buildRuntimeConfig({});
    expect([d.dreamMinNew, d.dreamIdleMs, d.dreamHardCap]).toEqual([20, 270_000, 300]);
    const e = buildRuntimeConfig({
      DREAM_MIN_NEW: "5",
      DREAM_IDLE_MS: "60000",
      DREAM_HARD_CAP: "50",
    });
    expect([e.dreamMinNew, e.dreamIdleMs, e.dreamHardCap]).toEqual([5, 60_000, 50]);
  });

  test("#73 HOST overrides the bind address (blank → loopback)", () => {
    expect(buildRuntimeConfig({ HOST: "100.64.0.7" }).host).toBe("100.64.0.7");
    expect(buildRuntimeConfig({ HOST: "  " }).host).toBe("127.0.0.1");
  });

  test("#73 isLoopbackHost tells local-only binds from exposed ones", () => {
    for (const h of ["127.0.0.1", "127.1.2.3", "localhost", "::1"])
      expect(isLoopbackHost(h)).toBe(true);
    for (const h of ["0.0.0.0", "::", "100.64.0.7", "192.168.1.5"])
      expect(isLoopbackHost(h)).toBe(false);
  });

  test("#53 applies NPC-gen timeout/retry/budget defaults when unset", () => {
    const cfg = buildRuntimeConfig(fullEnv);
    expect(cfg.npcGenTimeoutMs).toBe(30_000);
    expect(cfg.npcGenMaxAttempts).toBe(3);
    expect(cfg.npcGenTotalBudgetMs).toBe(90_000);
  });

  test("#53 parses NPC-gen timeout/retry/budget from env", () => {
    const cfg = buildRuntimeConfig({
      ...fullEnv,
      NPC_GEN_TIMEOUT_MS: "5000",
      NPC_GEN_MAX_ATTEMPTS: "2",
      NPC_GEN_TOTAL_BUDGET_MS: "12000",
    });
    expect(cfg.npcGenTimeoutMs).toBe(5_000);
    expect(cfg.npcGenMaxAttempts).toBe(2);
    expect(cfg.npcGenTotalBudgetMs).toBe(12_000);
  });

  test("#53 falls back to defaults on invalid (non-integer) NPC-gen env", () => {
    const cfg = buildRuntimeConfig({
      ...fullEnv,
      NPC_GEN_TIMEOUT_MS: "soon",
      NPC_GEN_MAX_ATTEMPTS: "",
      NPC_GEN_TOTAL_BUDGET_MS: "1.5x",
    });
    expect(cfg.npcGenTimeoutMs).toBe(30_000);
    expect(cfg.npcGenMaxAttempts).toBe(3);
    expect(cfg.npcGenTotalBudgetMs).toBe(90_000);
  });

  test("agents run on Sonnet 5.5, prep on Opus 5.5; AGENT_MODEL / PREP_MODEL override", () => {
    expect(buildRuntimeConfig(fullEnv)).toMatchObject({
      agentModel: "claude-sonnet-5-5",
      prepModel: "claude-opus-5-5",
    });
    expect(buildRuntimeConfig({ ...fullEnv, AGENT_MODEL: " claude-opus-5-5 " })).toMatchObject({
      agentModel: "claude-opus-5-5",
      prepModel: "claude-opus-5-5",
    });
    expect(buildRuntimeConfig({ ...fullEnv, PREP_MODEL: "claude-sonnet-5" }).prepModel).toBe(
      "claude-sonnet-5",
    );
  });
});
