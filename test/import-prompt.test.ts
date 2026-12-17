import { expect, test } from "vite-plus/test";
import {
  buildFaithfulImportPrompt,
  buildImportPrompt,
} from "../src/adapters/agent-sdk/import-prompt.js";

// ADR-0017 import — the faithful pass leaves gaps for the checker to measure;
// the patch pass is handed what it found.

test("faithful pass copies only, no patches, no check", () => {
  const p = buildFaithfulImportPrompt("coc7", "SOURCE TEXT");
  expect(p).toContain("SOURCE TEXT");
  expect(p).toContain("一个字都不补");
  expect(p).toContain("不要标【补】");
  expect(p).not.toContain("finish");
});

test("patch pass gets the baseline and patches it, marked 【补】", () => {
  const p = buildImportPrompt("coc7", "SOURCE TEXT", "1. [three-clues] 结论 r1 只有一条线索");
  expect(p).toContain("结论 r1 只有一条线索");
  expect(p).toContain("标【补】");
  expect(p).toContain("finish");
  // Single-pass still works, and finds its own gaps by check.
  expect(buildImportPrompt("coc7", "SOURCE TEXT")).toContain("第一次 check");
});
