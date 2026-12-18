import { describe, expect, test } from "vite-plus/test";
import { buildDmKickoff, buildDmSystemPrompt } from "../src/adapters/agent-sdk/dm-prompt.js";
import { buildNpcSystemPrompt } from "../src/adapters/agent-sdk/npc-prompt.js";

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

// #144 (PRD #58) — when to roll and how to carry on from the result.
describe("the DM's check rules", () => {
  const coc = buildDmSystemPrompt({ brief: "b", sceneId: "main", cast: [], system: "coc7" });
  const dnd = buildDmSystemPrompt({ brief: "b", sceneId: "main", cast: [], system: "dnd5e" });

  test("when to roll and when not to", () => {
    expect(coc).toContain("## 什么时候掷骰、结果怎么接");
    expect(coc).toMatch(/\*\*掷\*\*：有危险或代价的行动.*对重要人物施压.*核心线索之外的附加信息/);
    expect(coc).toMatch(/\*\*不掷\*\*：调查员找对地方、用对方法拿核心线索.*没有风险的日常动作/);
  });

  test("a social contest with a key character: the engine's difficulty, the result to their actor", () => {
    expect(coc).toContain("**对重要人物的社交对抗**：照掷，结果交给他自己的扮演者去演");
    // CoC's words: the evidence ladder, ending in criticals in a row.
    expect(coc).toContain("填 `npc`（人物 id）和 `against`");
    expect(coc).toContain("全部在手 → 不用掷");
    expect(coc).toContain("连续 N 次大成功（N = 相关线索的条数）");
    expect(coc).toContain("空口白话 → `critical`（需要大成功）");
    expect(coc).toContain("在 `direction` 里告诉他结果");
    expect(coc).toContain("只交出他身上带着的线索");
    // …and the character's actor plays the result it is handed.
    expect(buildNpcSystemPrompt("coc7", "character", "I")).toContain("DM 点你时会告诉你检定结果");
  });

  test("dead ends: a critical confirms there's nothing and points at a real clue, invents none", () => {
    expect(coc).toContain("**死胡同**");
    expect(coc).toContain("为了不让「喊不喊骰」泄底，也可以照掷");
    expect(coc).toContain("失败 = 花了时间或付出一点小代价");
    expect(coc).toContain("成功 = 确认这里确实没有");
    expect(coc).toContain("大成功 = 确认这里没有，再用 `gap_view`");
    expect(coc).toContain("绝不为犒赏大成功编一条团本里没有的线索");
    expect(coc).toContain("绝不把调查员不在场的地方的线索当场交给他");
  });

  test("diaomin and the floor", () => {
    expect(coc).toContain("**刁民**：暴力、威逼、欺骗照常掷");
    expect(coc).toContain("先调 `lose_carrier` 再叙述");
    expect(coc).toContain("用 `discover_clue` 记下");
    expect(coc).toContain("不因为一次检定交出核心结论");
    expect(coc).toContain("**底线**：不编团本里没有的事实");
    expect(coc).toContain("`note_fact` 记下，且不得与硬事实矛盾");
  });

  test("a D&D table gets the rules in its words, without CoC's evidence ladder", () => {
    expect(dnd).toContain("## 什么时候掷骰、结果怎么接");
    expect(dnd).toContain("难度按本团规则系统的惯例定");
    expect(dnd).not.toContain("连续 N 次大成功");
    expect(dnd).not.toContain("`against`");
    expect(dnd).toContain("绝不把冒险者不在场的地方的线索当场交给他");
  });
});
