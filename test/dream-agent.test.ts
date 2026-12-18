import { describe, expect, test } from "vite-plus/test";
import {
  agentDreamer,
  buildDreamRequest,
  parseDream,
  parseDreamChanges,
} from "../src/adapters/agent-sdk/dream-agent.js";
import type { DreamInput } from "../src/ports/dreamer.js";

const input: DreamInput = {
  name: "周慎",
  persona: "周慎，谨慎的医生，不轻信人。",
  kind: "investigator",
  previous: [{ kind: "memory", text: "我们在码头见过阿彩。", cites: [2] }],
  lines: [
    { seq: 7, speaker: "阿彩", prose: "沈老板那晚根本不在船行。", present: ["周慎", "阿彩"] },
    { seq: 8, speaker: "地下城主", prose: "雨下大了。", present: ["周慎", "阿彩"] },
    { seq: 9, speaker: "赵铁", prose: "我回来了。", present: ["周慎", "阿彩", "赵铁"] },
  ],
};

describe("#152 the dream prompt", () => {
  test("is in their own voice, from their identity, with what they remembered and witnessed by #seq", () => {
    const { system, prompt } = buildDreamRequest(input);
    expect(system).toContain("你是「周慎」");
    expect(system).toContain("周慎，谨慎的医生，不轻信人。");
    expect(system).toContain("你不知道真相");
    expect(system).toContain("和人的关系是怎么来的");
    expect(prompt).toContain('"text":"我们在码头见过阿彩。"');
    expect(prompt).toContain("#7 阿彩：沈老板那晚根本不在船行。");
    // Who was there is said when it changes, not on every line.
    expect(prompt.match(/此时在场/g)).toHaveLength(2);
    expect(prompt).toContain("（此时在场：周慎、阿彩、赵铁）");
  });
});

describe("#152 reading a dream back", () => {
  test("takes the JSON out of whatever surrounds it, keeping source and confidence", () => {
    const text =
      '好的：\n{"entries":[{"kind":"belief","text":"沈老板那晚不在船行。","cites":[7],"source":"阿彩说的","confidence":"五成"}]}';
    expect(parseDream(text)).toEqual([
      {
        kind: "belief",
        text: "沈老板那晚不在船行。",
        cites: [7],
        source: "阿彩说的",
        confidence: "五成",
      },
    ]);
  });

  test("drops malformed entries and non-integer cites", () => {
    const text =
      '{"entries":[{"kind":"dream","text":"x","cites":[1]},{"kind":"memory","cites":[1]},{"kind":"memory","text":"y","cites":[1,"2",3.5]}]}';
    expect(parseDream(text)).toEqual([{ kind: "memory", text: "y", cites: [1] }]);
  });

  test("no JSON → an error (the dream failed)", () => {
    expect(() => parseDream("我睡不着。")).toThrow();
  });
});

describe("#152 the agent dreamer", () => {
  test("one call with no tools; a timeout is a failure", async () => {
    const calls: unknown[] = [];
    const ok = agentDreamer({}, async (o) => {
      calls.push(o);
      return {
        text: '{"entries":[{"kind":"memory","text":"雨夜。","cites":[8]}]}',
        aborted: false,
      };
    });
    expect(await ok.dream(input)).toEqual({
      entries: [{ kind: "memory", text: "雨夜。", cites: [8] }],
      changes: [],
    });
    expect(calls[0]).toMatchObject({ maxTurns: 1 });
    expect(calls[0]).not.toHaveProperty("mcpServers");

    const late = agentDreamer({}, async () => ({ text: "", aborted: true }));
    await expect(late.dream(input)).rejects.toThrow();
  });
});

describe("#154 the ending dream", () => {
  test("asks to fold the whole campaign down, keeping how each bond began", () => {
    const { system } = buildDreamRequest({ ...input, ending: true });
    expect(system).toContain("这一团结束了");
    expect(system).toContain("往团");
    expect(buildDreamRequest(input).system).not.toContain("这一团结束了");
  });
});

describe("#156 who they are, and how it may change", () => {
  const core = {
    name: "周慎",
    temperament: "冷淡多疑",
    goals: ["查清沈鹤年的下落"],
    relationships: { 赵铁: "搭档" },
    plotSummary: "",
  };

  test("an investigator's dream sees its core and may propose changes, each cited", () => {
    const { system } = buildDreamRequest({ ...input, core });
    expect(system).toContain("性格：冷淡多疑");
    expect(system).toContain("赵铁：搭档");
    expect(system).toContain('"changes"');
    expect(system).toContain("性格要好几件事");
    expect(buildDreamRequest(input).system).not.toContain('"changes"');
  });

  test("changes are read back as proposals; malformed ones dropped", () => {
    const text =
      '{"entries":[],"changes":[{"kind":"relationship","subject":"赵铁","to":"欠他一条命","cites":[9]},{"kind":"mood","to":"x","cites":[1]},{"kind":"goal","to":"报答赵铁","cites":[9,"x"]}]}';
    expect(parseDreamChanges(text)).toEqual([
      { kind: "relationship", subject: "赵铁", to: "欠他一条命", citedEvents: [9] },
      { kind: "goal", to: "报答赵铁", citedEvents: [9] },
    ]);
    expect(parseDreamChanges('{"entries":[]}')).toEqual([]);
  });
});
