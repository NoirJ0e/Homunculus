import { describe, expect, test } from "vite-plus/test";
import { buildStagePrompt, FULL_PREP_STAGES } from "../src/adapters/agent-sdk/full-prep-plan.js";
import { prepTools } from "../src/adapters/agent-sdk/prep-mcp.js";
import { buildConciergePrompt } from "../src/adapters/agent-sdk/concierge-prompt.js";
import { ScenarioPrep } from "../src/runtime/scenario-prep.js";

// ADR-0017 / #99 — full prep: a relay of specialists on one draft.

const seed = { premise: "钢琴师失踪", tone: "上海克系", desiredClimax: "废船召唤" };
const toolsOf = (i: number) => {
  const st = FULL_PREP_STAGES[i]!;
  return prepTools(new ScenarioPrep(), () => {}, {
    only: st.sections,
    check: st.check,
    finish: st.finish,
  }).map((t) => t.name);
};

describe("the relay", () => {
  test("truth → cast → places → clues → assemble → red team → revise → editor", () => {
    expect(FULL_PREP_STAGES.map((s) => s.label)).toEqual([
      "真相与反派",
      "人物与派系",
      "地点与恐怖时刻",
      "线索设计",
      "组装与校验",
      "刁民红队推演",
      "按红队意见修订",
      "主编统稿",
    ]);
  });

  test("each specialist holds only its own tools; only the editor can hand in", () => {
    const at = (id: string) => FULL_PREP_STAGES.findIndex((s) => s.id === id);
    expect(toolsOf(at("cast"))).toEqual(["put_npcs", "remove_npcs", "read_draft"]);
    expect(toolsOf(at("redteam"))).toEqual(["read_draft"]);
    expect(toolsOf(at("truth"))).not.toContain("put_clues");
    expect(toolsOf(at("truth"))).not.toContain("check");
    expect(toolsOf(at("assemble"))).toContain("check");
    for (const s of FULL_PREP_STAGES.filter((x) => x.id !== "editor"))
      expect(toolsOf(FULL_PREP_STAGES.indexOf(s))).not.toContain("finish");
    expect(toolsOf(at("editor"))).toContain("finish");
  });

  test("every stage prompt carries the seed and the craft; the reviser gets the red team's list", () => {
    for (const st of FULL_PREP_STAGES) {
      const p = buildStagePrompt(seed, st);
      expect(p).toContain("前提：钢琴师失踪");
      expect(p).toContain("备局面，不备剧情");
    }
    const red = FULL_PREP_STAGES.find((s) => s.id === "redteam")!;
    expect(buildStagePrompt(seed, red)).toContain("一上来就把看起来最可疑的人杀了");
    expect(buildStagePrompt(seed, red)).toContain("最后输出问题清单");
    const revise = FULL_PREP_STAGES.find((s) => s.id === "revise")!;
    expect(buildStagePrompt(seed, revise, "1. 管家是独木桥")).toContain(
      "【刁民红队的问题清单】\n1. 管家是独木桥",
    );
  });
});

test("the concierge offers quick or full", () => {
  const p = buildConciergePrompt();
  expect(p).toContain("「快速」还是「完整」");
  expect(p).toContain("prepMode");
});
