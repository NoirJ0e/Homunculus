import { describe, expect, test } from "vite-plus/test";
import { buildRuntimeConfig } from "../../src/runtime/config.js";

const fullEnv = {};

describe("buildRuntimeConfig — process knobs with working defaults (ADR-0014)", () => {
  test("needs no Discord vars: an empty env yields a runnable config", () => {
    const cfg = buildRuntimeConfig({});
    expect(cfg.port).toBe(8787);
    expect(cfg.humanId).toBe("player");
    expect(cfg.humanName).toBe("玩家");
    expect(cfg.lobbyCampaign).toBe("lobby");
    expect(cfg.defaultArchetype.length).toBeGreaterThan(0);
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

  test("lets the lobby campaign + default archetype be overridden by env", () => {
    const cfg = buildRuntimeConfig({
      ...fullEnv,
      HOMUNCULUS_LOBBY_CAMPAIGN: "front-desk",
      HOMUNCULUS_DEFAULT_ARCHETYPE: "法师",
    });
    expect(cfg.lobbyCampaign).toBe("front-desk");
    expect(cfg.defaultArchetype).toBe("法师");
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
});
