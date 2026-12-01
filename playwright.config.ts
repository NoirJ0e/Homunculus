import { defineConfig } from "@playwright/test";

// Smoke only (PRD #60): the real page against scripts/web-fake.ts (echo DM, no
// LLM). Needs `vp build` first — the fake backend serves web/dist.
export default defineConfig({
  testDir: "e2e",
  use: { baseURL: "http://127.0.0.1:8799" },
  webServer: {
    command: "node --import vite-plus/register scripts/web-fake.ts",
    env: { WEB_PORT: "8799" },
    url: "http://127.0.0.1:8799/c/demo/s/main",
    reuseExistingServer: false,
  },
});
