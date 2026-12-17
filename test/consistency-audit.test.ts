import { expect, test } from "vite-plus/test";
import {
  auditFound,
  buildConsistencyAuditPrompt,
  consistencyFixBrief,
} from "../src/adapters/agent-sdk/consistency-audit.js";
import { buildStagePrompt, fullPrepStages } from "../src/adapters/agent-sdk/full-prep-plan.js";
import { buildImportFixPrompt } from "../src/adapters/agent-sdk/import-prompt.js";

// ADR-0017 — the checker reads structure; the audit reads the text against
// the hard facts (a live DM read out an imported clue that contradicted one).

test("the auditor gets the whole draft, knows covers are meant to lie, and changes nothing", () => {
  const p = buildConsistencyAuditPrompt("coc7", "DRAFT JSON");
  expect(p).toContain("DRAFT JSON");
  expect(p).toContain("硬事实是唯一标准");
  expect(p).toContain("不算矛盾");
  expect(p).toContain("【KP注】");
  expect(p).toContain("无矛盾");
});

test("an empty or clean audit finds nothing", () => {
  expect(auditFound("无矛盾")).toBe(false);
  expect(auditFound("  ")).toBe(false);
  expect(auditFound("Hmm, need careful check.无矛盾")).toBe(false);
  expect(auditFound("- [c_unpub] 写的是「全家同时病倒」；但 [f_macario] 说「住了一年」")).toBe(
    true,
  );
});

test("the fixer keeps a misreporting document, with a note for the DM", () => {
  const brief = consistencyFixBrief("coc7", "- [c_unpub] …").join("\n");
  expect(brief).toContain("- [c_unpub] …");
  expect(brief).toContain("保留它的说法");
  expect(brief).toContain("硬事实本身不改");
  const imp = buildImportFixPrompt("coc7", "SOURCE TEXT", "- [c_unpub] …");
  expect(imp).toContain("SOURCE TEXT");
  expect(imp).toContain("翻译走样");
  expect(imp).toContain("finish");
});

test("full prep's editor can be handed the audit", () => {
  const editor = fullPrepStages("coc7").find((s) => s.id === "editor")!;
  const seed = {
    system: "coc7" as const,
    premise: "钢琴师失踪",
    tone: "上海克系",
    desiredClimax: "废船召唤",
  };
  const p = buildStagePrompt(
    seed,
    editor,
    undefined,
    consistencyFixBrief("coc7", "- [c1] 年份不对"),
  );
  expect(p).toContain("【校对发现的矛盾】\n- [c1] 年份不对");
  expect(buildStagePrompt(seed, editor)).not.toContain("【校对发现的矛盾】");
});
