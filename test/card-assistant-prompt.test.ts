import { describe, expect, test } from "vite-plus/test";
import { buildCardAssistantPrompt } from "../src/adapters/agent-sdk/card-assistant-prompt.js";
import type { CampaignSetup } from "../src/domain/campaign.js";

/** #46 live fix — the 开卡向导 must know which table it is shaping a persona
 *  for (a dungeon-crawl D&D table was offered a modern-day office worker). */

const setup: CampaignSetup = {
  system: "dnd5e",
  tone: "轻快地下城探险",
  levelBand: [1, 3],
};

describe("buildCardAssistantPrompt — 开卡向导拿到本团非秘密语境", () => {
  test("带本团设定：prompt 含系统/基调/等级带，向导被要求贴题", () => {
    const prompt = buildCardAssistantPrompt(setup);
    expect(prompt).toContain("D&D5e");
    expect(prompt).toContain("轻快地下城探险");
    expect(prompt).toContain("1 到 3 级");
    expect(prompt).toContain("hold_card"); // arch-C2 的落草稿指令仍在
    expect(prompt).toContain("贴合");
  });

  test("无设定：回退通用模板（不炸、仍带 hold_card 指令）", () => {
    const prompt = buildCardAssistantPrompt(undefined);
    expect(prompt).toContain("开卡向导");
    expect(prompt).toContain("hold_card");
    expect(prompt).not.toContain("本团语境");
  });
});
