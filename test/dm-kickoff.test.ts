import { expect, test } from "vite-plus/test";
import { buildDmKickoff, buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import { Referee } from "../src/engine/referee.js";
import { actorId } from "../src/domain/ids.js";

// #120 — the DM is told about the tools its table has, in its table's dice language,
// and a scenario table is not told to steer anyone back onto a plot.

test("a CoC scenario table: scenario tools, no spine, no DC", () => {
  const k = buildDmKickoff({ scenario: true, spine: false, system: "coc7", resume: false });
  expect(k).toContain("summon_npc");
  expect(k).toContain("hard=困难");
  expect(k).not.toContain("DC");
  expect(k).not.toContain("advance_milestone");
  expect(k).not.toContain("拽回");
});

test("a D&D template table still has its spine and DCs", () => {
  const k = buildDmKickoff({ scenario: false, spine: true, system: "dnd5e", resume: false });
  expect(k).toContain("mcp__engine__advance_milestone");
  expect(k).toContain("DC");
});

test("resuming never reopens the game", () => {
  const k = buildDmKickoff({ scenario: true, spine: false, system: "coc7", resume: true });
  expect(k).toContain("不要重新开场");
  expect(k).toContain("gap_view");
});

test("a scenario DM's system prompt doesn't pull players back onto a plot", () => {
  const p = buildDmSystemPrompt({ brief: "b", sceneId: "main", cast: [], scenario: true });
  expect(p).not.toContain("拽回剧情");
  expect(p).not.toContain("推进剧情的事件");
  expect(p).toContain("团本里的重要人物，永远不属于第③类");
});

test("spine tools are registered only when asked", () => {
  const referee = new Referee({ aidmId: actorId("aidm"), substrate: { emit: async () => {} } });
  const names = (spine: boolean) =>
    dmTools(referee, undefined, undefined, spine).map((t) => t.name);
  expect(names(false)).not.toContain("advance_milestone");
  expect(names(true)).toContain("advance_milestone");
});
