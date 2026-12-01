import { describe, expect, test } from "vite-plus/test";
import { buildCardAssistantPrompt } from "../src/adapters/agent-sdk/card-assistant-prompt.js";
import { sceneId } from "../src/domain/ids.js";
import type { CampaignBible } from "../src/domain/campaign.js";

/** #46 live fix — the 开卡向导 must know which table it is shaping a persona
 *  for (a dungeon-crawl D&D table was offered a modern-day office worker). */

const bible: CampaignBible = {
  secretTruth: "【AIDM 底牌】市政厅地窖里的符文石板是封印。",
  system: "dnd5e",
  tone: "轻快地下城探险",
  levelBand: [1, 3],
  milestones: [
    {
      id: "m1",
      goal: "初入局",
      enterCue: "异常事件",
      scenes: [sceneId("s")],
      triggers: [],
      branchPoints: [],
    },
  ],
  npcs: [],
  worldClocks: [],
  bespokeRules: {},
};

describe("buildCardAssistantPrompt — 开卡向导拿到本团非秘密语境", () => {
  test("带 bible：prompt 含系统/基调/等级带，向导被要求贴题", () => {
    const prompt = buildCardAssistantPrompt(bible);
    expect(prompt).toContain("D&D5e");
    expect(prompt).toContain("轻快地下城探险");
    expect(prompt).toContain("1 到 3 级");
    expect(prompt).toContain("hold_card"); // arch-C2 的落草稿指令仍在
    expect(prompt).toContain("贴合");
  });

  test("blindbox（ADR-0007）：secretTruth 绝不进开卡向导的 prompt", () => {
    const prompt = buildCardAssistantPrompt(bible);
    expect(prompt).not.toContain("符文石板");
    expect(prompt).not.toContain("底牌");
  });

  test("无 bible：回退通用模板（不炸、仍带 hold_card 指令）", () => {
    const prompt = buildCardAssistantPrompt(undefined);
    expect(prompt).toContain("开卡向导");
    expect(prompt).toContain("hold_card");
    expect(prompt).not.toContain("本团语境");
  });
});
