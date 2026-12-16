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
  test("truth → cast → places → clues → assemble → red team → rehearsal → revise → editor", () => {
    expect(FULL_PREP_STAGES.map((s) => s.label)).toEqual([
      "真相与反派",
      "人物与派系",
      "地点与恐怖时刻",
      "线索设计",
      "组装与校验",
      "刁民红队推演",
      "人物自演检验",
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

describe("#103 the red team as a swarm", () => {
  test("one agent per 刁民 playstyle", async () => {
    const { RED_TEAM_ROLES } = await import("../src/adapters/agent-sdk/full-prep-plan.js");
    expect(RED_TEAM_ROLES.map((r) => r.label)).toEqual([
      "杀人者",
      "纵火者",
      "分头行动",
      "死磕无关处",
      "无视引子",
      "提前破坏",
      "投靠反派",
    ]);
  });

  test("each plays one style to the end and reports with ids", async () => {
    const { RED_TEAM_ROLES, buildRedTeamPrompt } =
      await import("../src/adapters/agent-sdk/full-prep-plan.js");
    const p = buildRedTeamPrompt(seed, RED_TEAM_ROLES[0]!);
    expect(p).toContain("【你是刁民红队里的「杀人者」】");
    expect(p).toContain("一上来就把看起来最可疑的人杀了");
    expect(p).toContain("一步一步推演你这种玩法");
    expect(p).toContain("涉及哪些 id");
    expect(p).toContain("没有问题就说没有，不要编");
  });

  test("the reports merge into one list for the reviser", async () => {
    const { RED_TEAM_ROLES, mergeRedTeam } =
      await import("../src/adapters/agent-sdk/full-prep-plan.js");
    const merged = mergeRedTeam([
      { role: RED_TEAM_ROLES[0]!, report: "1. 杀了管家后 r1 只剩一条路（c3）" },
      { role: RED_TEAM_ROLES[1]!, report: "  " },
    ]);
    expect(merged).toContain("## 杀人者（");
    expect(merged).toContain("1. 杀了管家后 r1 只剩一条路（c3）");
    expect(merged).toContain("## 纵火者（");
    expect(merged).toContain("（没有提出问题）");
  });
});

describe("#104 the truth tournament", () => {
  test("three angles; the judge sees every draft and names its pick", async () => {
    const { TRUTH_DRAFTS, TRUTH_ANGLES, buildTruthJudgePrompt } =
      await import("../src/adapters/agent-sdk/full-prep-plan.js");
    expect(TRUTH_DRAFTS).toBe(3);
    expect(TRUTH_ANGLES).toHaveLength(3);
    const p = buildTruthJudgePrompt(seed, ["稿一", "稿二"]);
    expect(p).toContain("===== 第 1 稿 =====\n稿一");
    expect(p).toContain("===== 第 2 稿 =====\n稿二");
    expect(p).toContain("「选第 N 稿」（N 为 1–2）");
  });

  test("the pick is read off the verdict; anything unreadable falls back to the first", async () => {
    const { parseTruthPick } = await import("../src/adapters/agent-sdk/full-prep-plan.js");
    expect(parseTruthPick("选第 2 稿\n因为……", 3)).toBe(2);
    expect(parseTruthPick("选第3稿", 3)).toBe(3);
    expect(parseTruthPick("选第 9 稿", 3)).toBe(1);
    expect(parseTruthPick("都不错", 3)).toBe(1);
  });

  test("the winning draft becomes the shared one", async () => {
    const { SCENARIO } = await import("./fixtures/scenario.js");
    const winner = new ScenarioPrep();
    winner.write("title", "胜出稿");
    winner.write("truth", SCENARIO.truth);
    const shared = new ScenarioPrep();
    shared.write("title", "旧稿");
    shared.write("tone", "旧基调");
    shared.adopt(winner);
    expect(shared.render()).toContain("胜出稿");
    expect(shared.render()).not.toContain("旧基调");
  });
});

describe("#105 NPC rehearsal", () => {
  test("the actor knows its secret and lies and when to give way; the questioner holds the evidence", async () => {
    const { buildNpcActorPrompt, buildInterrogatorPrompt, buildRehearsalJudgePrompt } =
      await import("../src/adapters/agent-sdk/full-prep-plan.js");
    const { SCENARIO } = await import("./fixtures/scenario.js");
    const actor = buildNpcActorPrompt(SCENARIO, "butler");
    expect(actor).toContain("你是「沈管家」");
    expect(actor).toContain("你藏着的事：收了教团的钱");
    expect(actor).toContain(
      "被问到「沈管家收了教团的钱」时，你的说法是：我在码头干了二十年，教团的人我一个不认识，那天夜里我在家睡觉。（因为怕丢命）。只有对方拿出这些证据时才松口：管家袖口里的银元",
    );
    expect(actor).toContain("遇到「被问到账本」时，你会：去灯塔报信");
    const asker = buildInterrogatorPrompt(SCENARIO, "butler");
    expect(asker).toContain("你想从他那里得到的：管家说漏嘴提到账本；管家袖口里的银元");
    expect(asker).toContain("可以在合适的时候拿出来对质：管家袖口里的银元");
    const judge = buildRehearsalJudgePrompt(
      SCENARIO,
      "butler",
      "调查员：账本呢？\n沈管家：什么账本。",
    );
    expect(judge).toContain("c2（core）管家说漏嘴提到账本");
    expect(judge).toContain("沈管家：什么账本。");
    expect(judge).toContain("没有问题就只回答「无问题」");
  });
});

test("#105 only the spoken line is kept — an English note-to-self in front is dropped", async () => {
  const { spokenLine } = await import("../src/adapters/agent-sdk/full-prep-plan.js");
  expect(
    spokenLine(
      "I need to stay in character and reply in one or two lines.\n\n「账本？什么账本。」",
    ),
  ).toBe("「账本？什么账本。」");
  expect(spokenLine("「我不知道。」\n他别过脸去。")).toBe("「我不知道。」\n他别过脸去。");
  expect(spokenLine("OK.")).toBe("");
});
