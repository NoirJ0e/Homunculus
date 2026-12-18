import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import type { Post } from "../src/domain/post.js";
import type { TurnContext } from "../src/domain/agent.js";
import { AgentNpc } from "../src/adapters/agent-sdk/agent-npc.js";
import {
  buildNpcSystemPrompt,
  buildNpcTurnPrompt,
  type NpcRequest,
} from "../src/adapters/agent-sdk/npc-prompt.js";

const scene = sceneId("scene-tavern");
const npc = actorId("npc-merc");
const transcript: Post[] = [
  { sceneId: scene, actorId: actorId("aidm"), prose: "酒馆的门被一脚踹开。" },
];
const ctx = (over: Partial<TurnContext> = {}): TurnContext => ({
  sceneId: scene,
  actorId: npc,
  transcript,
  ...over,
});

describe("#21 AgentNpc — single-turn NPC backed by a generate() seam", () => {
  test("takeTurn returns the generated prose as a speak", async () => {
    const seen: NpcRequest[] = [];
    const sut = new AgentNpc({
      system: "coc7",
      persona: "你是一名老练佣兵，话少、刀快。",
      nameOf: (id) => (id === "aidm" ? "地下城主" : id),
      generate: async (req) => {
        seen.push(req);
        return "  哼，下次踹门我就拔刀。  ";
      },
    });

    const turn = await sut.takeTurn(ctx());
    expect(turn).toEqual({ kind: "speak", prose: "哼，下次踹门我就拔刀。" }); // trimmed

    // The system prompt ends in who they are; the turn carries the scene, by name.
    expect(seen[0]!.system).toMatch(/## 这是你的角色身份\n你是一名老练佣兵，话少、刀快。$/);
    expect(seen[0]!.prompt).toContain("地下城主：酒馆的门被一脚踹开。");
  });

  test("empty / whitespace generation maps to an explicit pass (nothing to add)", async () => {
    const sut = new AgentNpc({
      system: "coc7",
      persona: "沉默的守卫。",
      generate: async () => "   ",
    });
    expect(await sut.takeTurn(ctx())).toEqual({ kind: "pass" });
  });
  test("a literal 「空」 (the prompt's own word for nothing) is a pass too, not a line", async () => {
    for (const reply of ["空", " （空） ", "(空)"]) {
      const sut = new AgentNpc({ system: "coc7", persona: "x", generate: async () => reply });
      expect(await sut.takeTurn(ctx())).toEqual({ kind: "pass" });
    }
  });

  test("shouldSpeak is always true in v1 (wake-gate deferred, ADR-0010)", async () => {
    const sut = new AgentNpc({ system: "coc7", persona: "x", generate: async () => "y" });
    expect(await sut.shouldSpeak!(ctx())).toBe(true);
  });
});

describe("the actor's prompts — craft and format, then who they are", () => {
  test("the system prompt: format and rules, the identity last", () => {
    const sys = buildNpcSystemPrompt("coc7", "character", "你是「沈管家」。");
    expect(sys).toContain("动作、神态写在全角括号（）里");
    expect(sys).toContain("不替 DM 宣布你行动的结果");
    expect(sys).toContain("守住你的秘密");
    expect(sys.endsWith("## 这是你的角色身份\n你是「沈管家」。")).toBe(true);
    const inv = buildNpcSystemPrompt("coc7", "investigator", "你是周慎。");
    expect(inv).toContain("你是调查员");
    expect(inv).not.toContain("守住你的秘密");
  });

  test("the turn: the scene by name, and what was asked of them", () => {
    const p = buildNpcTurnPrompt({
      transcript,
      nameOf: () => "地下城主",
      extraInstructions: ["周慎 对你说：你盯着门"],
    });
    expect(p).toContain("地下城主：酒馆的门被一脚踹开。");
    expect(p).toContain("- 周慎 对你说：你盯着门");
    expect(p.endsWith("现在轮到你。")).toBe(true);
  });
});

test("#105 an English note-to-self in front of the line never reaches the table", async () => {
  const { dropNoteToSelf } = await import("../src/adapters/agent-sdk/agent-npc.js");
  expect(dropNoteToSelf("I need to stay in character.\n\n「我不知道。」")).toBe("「我不知道。」");
  expect(dropNoteToSelf("「我不知道。」\nI won't say.")).toBe("「我不知道。」\nI won't say.");
  expect(dropNoteToSelf("Good evening, gentlemen.")).toBe("Good evening, gentlemen.");
});

test("#108 spokenLine and dropNoteToSelf share one rule", async () => {
  const { spokenLine, dropNoteToSelf } = await import("../src/adapters/agent-sdk/spoken-text.js");
  const reply = "I need to stay in character.\n我不知道你在说什么。";
  expect(dropNoteToSelf(reply)).toBe("我不知道你在说什么。");
  expect(spokenLine(reply)).toBe("我不知道你在说什么。");
  expect(dropNoteToSelf("Good evening.")).toBe("Good evening.");
  expect(spokenLine("Good evening.")).toBe("");
});

// ADR-0022 #140 — the character decides whether to spend its 暂存的大成功.
test("choose: one turn of the same agent, the scene and the question; only a clear 「用」 is yes", async () => {
  const seen: NpcRequest[] = [];
  const answers = ["用。", "不用", "「用掉它」", "嗯……再说吧"];
  const sut = new AgentNpc({
    system: "coc7",
    persona: "你是老赵。",
    generate: async (req) => (seen.push(req), answers.shift()!),
  });
  const q = "你存着一个暂存的大成功。用不用？";
  expect(await sut.choose(ctx(), q)).toBe(true);
  expect(await sut.choose(ctx(), q)).toBe(false);
  expect(await sut.choose(ctx(), q)).toBe(true);
  expect(await sut.choose(ctx(), q)).toBe(false);
  expect(seen[0]!.system).toContain("你是老赵。");
  expect(seen[0]!.prompt).toContain("酒馆的门被一脚踹开。");
  expect(seen[0]!.prompt).toContain(q);
});

describe("#152 what they remember rides the stable prompt", () => {
  test("memories and beliefs, with where a belief came from, after who they are", () => {
    const sys = buildNpcSystemPrompt("coc7", "investigator", "你是周慎。", undefined, {
      entries: [
        { kind: "memory", text: "赵铁替我挡过一刀。", cites: [3] },
        {
          kind: "belief",
          text: "沈老板那晚不在船行。",
          cites: [7],
          source: "阿彩说的",
          confidence: "五成",
        },
        { kind: "belief", text: "管家在撒谎。", cites: [9] },
      ],
      cursor: 10,
    });
    expect(sys.indexOf("你是周慎。")).toBeLessThan(sys.indexOf("## 你记得的事"));
    expect(sys).toContain("- 赵铁替我挡过一刀。");
    expect(sys).toContain("- 我相信：沈老板那晚不在船行。（阿彩说的，五成）");
    expect(sys.endsWith("- 我相信：管家在撒谎。")).toBe(true);
  });

  test("no recollection → no section", () => {
    expect(buildNpcSystemPrompt("coc7", "investigator", "你是周慎。")).not.toContain("你记得的事");
  });

  test("AgentNpc passes the turn's recollection into its system prompt", async () => {
    let system = "";
    const npc = new AgentNpc({
      persona: "你是周慎。",
      system: "coc7",
      generate: async (req) => {
        system = req.system;
        return "（点头）";
      },
    });
    await npc.takeTurn({
      sceneId: sceneId("s"),
      actorId: actorId("a"),
      transcript: [],
      recollection: { entries: [{ kind: "memory", text: "雨夜。", cites: [1] }], cursor: 2 },
    });
    expect(system).toContain("- 雨夜。");
  });
});

describe("#159 the campaigns before this one, in the stable prompt", () => {
  test("each past campaign: its book, how it ended, what they kept", () => {
    const sys = buildNpcSystemPrompt("coc7", "investigator", "你是周慎。", undefined, {
      entries: [],
      cursor: 0,
      past: [
        {
          campaign: "c0",
          title: "雾港账本",
          ending: "救下会计，灯塔崩塌",
          endedAt: "2026-12-01T00:00:00.000Z",
          entries: [
            { kind: "memory", text: "赵铁替我挡过一刀。" },
            { kind: "belief", text: "灯塔里的东西没死透。", source: "我自己猜的" },
          ],
        },
      ],
    });
    expect(sys).toContain("## 你以前跑过的团");
    expect(sys).toContain("《雾港账本》（救下会计，灯塔崩塌）");
    expect(sys).toContain("- 赵铁替我挡过一刀。");
    expect(sys).toContain("- 我相信：灯塔里的东西没死透。（我自己猜的）");
    expect(sys).not.toContain("## 你记得的事");
  });
});
