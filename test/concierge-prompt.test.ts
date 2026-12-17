import { describe, expect, test } from "vite-plus/test";
import { buildConciergePrompt } from "../src/adapters/agent-sdk/concierge-prompt.js";

/**
 * #26 — the concierge system prompt (ADR-0011, re-cut by ADR-0014 / #65). The
 * concierge chats a player into a CampaignSeed and registers it via genesis; the
 * Web page navigates by itself — no channels, no topics.
 *
 * IRON RULE under test: the concierge is provisioning-only. The prompt must
 * guide collecting the four seed fields and must carry NO narrate authorization
 * and NO license to speak/act as any character.
 */
describe("concierge prompt", () => {
  const prompt = buildConciergePrompt();

  test("guides the player toward the seed, and only the fields the system asks", () => {
    expect(prompt).toContain("premise");
    expect(prompt).toContain("tone");
    expect(prompt).toContain("desiredClimax");
    // #129 — a level band is D&D's; CoC asks an era, optionally.
    expect(prompt).toContain("D&D5e：等级区间");
    expect(prompt).toContain("（必填）");
    expect(prompt).toContain("CoC7：年代/背景");
    expect(prompt).toContain("别的系统的字段一概不问");
  });

  test("registers through genesis_campaign only — no Discord provisioning left (ADR-0014)", () => {
    expect(prompt).toContain("genesis_campaign");
    expect(prompt).toContain("system");
    expect(prompt).not.toMatch(/create_category|set_channel_topic|webhook|topic|Discord/i);
  });

  test("carries NO narrate authorization and NO speak-as-character license", () => {
    // The concierge must never be granted narration or character voice.
    expect(prompt).not.toMatch(/await_actors/);
    // No tool-grant of narrate (the AIDM-only power).
    expect(prompt).not.toMatch(/你可以\s*narrate|授权.*narrate|narrate\(/);
    // Explicitly forbids speaking/acting as a character somewhere in the prompt.
    expect(prompt).toMatch(/不.*(叙事|narrate)/);
    expect(prompt).toMatch(/不.*替.*角色|不.*演|不替任何角色/);
  });
});
