import { defineConfig, devices } from "@playwright/test";

// Smoke only (PRD #60): the real page against scripts/web-fake.ts (echo DM, no
// LLM). Needs `vp build` first — the fake backend serves web/dist.
// #76 — every flow runs on a desktop and on a phone (touch, 393×851, Chromium).
// The flows mutate campaign state (roster, 开场, pause), so each project gets its
// own fake backend.
const fake = (port: number) => ({
  command: "node --import vite-plus/register scripts/web-fake.ts",
  env: { WEB_PORT: String(port) },
  url: `http://127.0.0.1:${port}/c/demo/s/main`,
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: "e2e",
  // Tests in one project share its backend: run them one at a time.
  workers: 1,
  webServer: [fake(8799), fake(8798)],
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:8799" },
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 5"], baseURL: "http://127.0.0.1:8798" },
    },
  ],
});
