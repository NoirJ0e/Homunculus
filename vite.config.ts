import { defineConfig } from "vite-plus";

export default defineConfig({
  // Bare `vp dev` / `vp build` at the root target the SPA.
  defaultPackage: "web",
  test: {
    include: ["test/**/*.test.ts"],
    // Deterministic, headless: no network, no real timers.
    environment: "node",
    // Vitest v4 compatibility: preserve mock call history.
    // Remove after tests no longer rely on calls from setup or earlier tests.
    // https://viteplus.dev/guide/vitest-v5#remove-unneeded-compatibility-settings
    clearMocks: false,
  },
  // Docs, ADRs and live-acceptance evidence are prose/archives — never reformat.
  fmt: { ignorePatterns: ["**/*.md", "**/*.html"] },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
