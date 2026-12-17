import { expect, test } from "vite-plus/test";
import { buildDmKickoff, buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";

// #120 — the DM is told about the tools its table has, in its table's dice language,
// and is not told to steer anyone back onto a plot.

test("a CoC table: scenario tools, no spine, no DC", () => {
  const k = buildDmKickoff({ system: "coc7", resume: false });
  expect(k).toContain("summon_npc");
  expect(k).toContain("hard=困难");
  expect(k).not.toContain("DC");
  expect(k).not.toContain("advance_milestone");
  expect(k).not.toContain("拽回");
});

test("a D&D table speaks DCs", () => {
  const k = buildDmKickoff({ system: "dnd5e", resume: false });
  expect(k).toContain("DC");
  expect(k).not.toContain("advance_milestone");
});

test("resuming never reopens the game", () => {
  const k = buildDmKickoff({ system: "coc7", resume: true });
  expect(k).toContain("不要重新开场");
  expect(k).toContain("gap_view");
});

test("the DM's system prompt doesn't pull players back onto a plot", () => {
  const p = buildDmSystemPrompt({ brief: "b", sceneId: "main", cast: [] });
  expect(p).not.toContain("拽回剧情");
  expect(p).not.toContain("推进剧情的事件");
  expect(p).toContain("团本里的重要人物，永远不属于第③类");
});
