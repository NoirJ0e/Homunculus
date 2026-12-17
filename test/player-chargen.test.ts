import { describe, expect, test } from "vite-plus/test";
import { Coc7Chargen } from "../src/rules/coc7/chargen.js";
import { ruleSystem } from "../src/rules/index.js";
import { actorId, campaignId } from "../src/domain/ids.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
  type CardDrafts,
} from "../src/runtime/card-creation-session.js";
import { createChargenDiceHandler } from "../src/runtime/commands/chargen-dice-handler.js";
import { createCreateCharacterCardHandler } from "../src/runtime/commands/create-character-card-handler.js";
import { chargenTools } from "../src/adapters/agent-sdk/chargen-mcp.js";
import type { CommandEvent } from "../src/runtime/commands/command-router.js";

// #84 — a HUMAN's CoC7 card: the same staged builder, driven by the player.

const rng = () => {
  let i = 0;
  return () => (i++ % 6) / 6 + 0.01;
};
const ASSIGNED = { 力量: 50, 体质: 55, 敏捷: 60, 外貌: 45, 意志: 60, 体型: 60, 智力: 70, 教育: 60 };
const PERSONA = {
  name: "沈默言",
  background: "出身药铺，后在报馆跑社会版。",
  temperament: "冷静多疑，却对孩子心软。",
  goals: ["查清父亲失踪的真相"],
  voice: "说话简短，爱用反问。",
};
const SKILLS = { occupation: "记者", occupationSkills: { 侦查: 40 }, interestSkills: { 摄影: 20 } };

describe("player mode — the order is the player's, only the dice are one-way", () => {
  test("numbers may come before the persona", () => {
    const c = new Coc7Chargen(rng(), "player");
    expect(c.rollCharacteristics().ok).toBe(true);
    expect(c.chooseCharacteristics(1).ok).toBe(true);
    expect(c.allocateSkills(SKILLS).ok).toBe(true);
    expect(c.state().missing).toEqual(["人设"]);
    expect(c.draftPersona(PERSONA).ok).toBe(true);
    expect(c.finish().ok).toBe(true);
  });

  test("persona and skills stay editable; the characteristics don't", () => {
    const c = new Coc7Chargen(rng(), "player");
    c.draftPersona(PERSONA);
    expect(c.draftPersona({ ...PERSONA, name: "沈言" }).ok).toBe(true);
    expect(c.assignCharacteristics(ASSIGNED).ok).toBe(true);
    c.allocateSkills(SKILLS);
    expect(c.allocateSkills({ ...SKILLS, occupationSkills: { 侦查: 10 } }).ok).toBe(true);
    // a re-allocation replaces the old one, it doesn't stack on it
    expect(c.state().skills).toEqual({ 侦查: 35, 摄影: 25 });
    expect(c.state().persona?.name).toBe("沈言");
    expect(c.assignCharacteristics(ASSIGNED).ok).toBe(false);
    expect(c.rollCharacteristics().ok).toBe(false);
  });

  test("the agent keeps its rails", () => {
    const c = new Coc7Chargen(rng());
    expect(c.rollCharacteristics().ok).toBe(false);
    c.draftPersona(PERSONA);
    expect(c.draftPersona(PERSONA).ok).toBe(false);
  });

  test("the snapshot tracks the dice path for the panel", () => {
    const c = new Coc7Chargen(rng(), "player");
    expect(c.state()).toMatchObject({
      rolls: [],
      rollsLeft: 3,
      missing: ["人设", "属性", "技能"],
    });
    c.rollCharacteristics();
    c.rollCharacteristics();
    expect(c.state()).toMatchObject({ path: "roll", rollsLeft: 1 });
    expect(c.state().rolls).toHaveLength(2);
    c.chooseCharacteristics(2);
    const s = c.state();
    expect(s.rollsLeft).toBe(0);
    expect(s.characteristics).toEqual(s.rolls[1]);
    expect(s.budgets).toEqual({ occupation: s.rolls[1]!.教育 * 4, interest: s.rolls[1]!.智力 * 2 });
    expect(s.sanity).toBe(s.rolls[1]!.意志);
    expect(s.luck).toBeGreaterThanOrEqual(15);

    const bought = new Coc7Chargen(rng(), "player");
    bought.assignCharacteristics(ASSIGNED);
    expect(bought.state()).toMatchObject({ path: "assign", rollsLeft: 0 });
  });
});

function room() {
  const pushed: CardDrafts[] = [];
  const delivered: string[] = [];
  const table = new CardCreationSessionTable((_r, d) => pushed.push(d));
  const session = new CardCreationSession({
    threadId: "card-room",
    actorId: actorId("player"),
    campaignId: campaignId("c1"),
    system: "coc7",
    deliver: (t) => delivered.push(t),
    chargen: new Coc7Chargen(rng(), "player"),
  });
  table.bind(session);
  return { table, session, pushed, delivered, coc: session.chargen as Coc7Chargen };
}

const cmd = (name: string, options: Record<string, string> = {}): CommandEvent => ({
  name,
  invokerId: "player",
  channelId: "card-room",
  options,
});

describe("the card session — a staged card's drafts are the builder's state", () => {
  test("drafts grow as the stages land; the finished card carries luck and sanity", () => {
    const { session, coc } = room();
    expect(session.drafts.chargen.persona).toBeUndefined();
    expect(session.drafts.chargen.title).toBe("未命名调查员");
    expect(session.finish()).toEqual({ ok: false, reason: "还没完成：人设、属性、技能。" });
    coc.draftPersona(PERSONA);
    coc.assignCharacteristics(ASSIGNED);
    coc.allocateSkills(SKILLS);
    const d = session.drafts;
    expect(d.chargen).toMatchObject({ title: "沈默言", headline: "记者", missing: [] });
    const done = session.finish();
    if (!done.ok) throw new Error(done.reason);
    expect(done.card.soul.id).toBe("player");
    expect(done.card.soul.personaCore).toMatchObject({
      name: "沈默言",
      voice: "说话简短，爱用反问。",
    });
    expect(done.card.sheet).toMatchObject({
      system: "coc7",
      occupation: "记者",
      attributes: ASSIGNED,
      skills: { 侦查: 65 },
      sanity: 60,
    });
    expect(done.card.sheet.system === "coc7" && done.card.sheet.luck).toBeGreaterThanOrEqual(15);
  });

  test("the page's snapshot is generic: sections, candidates, buttons, hints — no CoC fields", () => {
    const { session, coc } = room();
    const fresh = session.drafts.chargen;
    expect(fresh.buttons).toEqual([{ action: "roll", label: "掷属性（还剩 3 次）" }]);
    expect(fresh.hints).toEqual(["不想掷骰的话，可以让向导帮你手动分配属性（总和 460）。"]);
    coc.rollCharacteristics();
    coc.rollCharacteristics();
    const rolled = session.drafts.chargen;
    expect(rolled.candidates.map((c) => [c.label, c.choose])).toEqual([
      ["第 1 版", { action: "choose", arg: "1", label: "选第 1 版" }],
      ["第 2 版", { action: "choose", arg: "2", label: "选第 2 版" }],
    ]);
    expect(rolled.candidates[0]?.summary).toMatch(/^力量 \d+ · 体质 \d+ · 体型/);
    expect(rolled.hints).toEqual([]);
    coc.chooseCharacteristics(2);
    coc.allocateSkills(SKILLS);
    coc.draftPersona(PERSONA);
    const done = session.drafts.chargen;
    expect(done.candidates).toEqual([]);
    expect(done.buttons).toEqual([]);
    expect(done.sections.map((s) => s.label)).toEqual(["人设", "属性", "技能"]);
    expect(done.sections[2]?.lines).toEqual(["侦查 65 · 摄影 25"]);
    // The wire carries the generic shape only: nothing the page would have to
    // know CoC7 to read.
    const generic = [
      "persona",
      "title",
      "headline",
      "sections",
      "candidates",
      "buttons",
      "hints",
      "missing",
    ];
    for (const snap of [fresh, rolled, done])
      expect(Object.keys(snap).filter((k) => !generic.includes(k))).toEqual([]);
    expect(Object.keys(session.drafts)).toEqual(["chargen"]);
  });
});

describe("the dice buttons (chargen {action, arg})", () => {
  test("a roll is posted as dice, told to the assistant, and pushed to the panel", async () => {
    const { table, pushed, delivered } = room();
    const posts: string[] = [];
    const replies: string[] = [];
    const handler = createChargenDiceHandler({
      sessionTable: table,
      post: async (_r, t) => void posts.push(t),
      reply: async (t) => void replies.push(t),
    });
    await handler(cmd("chargen", { action: "roll" }));
    expect(posts[0]).toMatch(/^🎲 第 1 版：力量 \d+/);
    expect(delivered[0]).toMatch(/^【掷骰】第 1 版/);
    expect(pushed.at(-1)?.chargen.candidates).toHaveLength(1);

    await handler(cmd("chargen", { action: "choose", arg: "1" }));
    expect(posts[1]).toContain("属性落定");
    expect(pushed.at(-1)?.chargen.sections.map((s) => s.label)).toContain("属性");

    // Refusals go back to the player, not into the record or the assistant.
    await handler(cmd("chargen", { action: "roll" }));
    expect(replies).toEqual(["属性已经落定，不能再掷。"]);
    expect(posts).toHaveLength(2);
    expect(delivered).toHaveLength(2);
  });

  test("outside a staged card room it says so", async () => {
    const replies: string[] = [];
    const handler = createChargenDiceHandler({
      sessionTable: new CardCreationSessionTable(),
      post: async () => {},
      reply: async (t) => void replies.push(t),
    });
    await handler(cmd("chargen", { action: "roll" }));
    expect(replies).toEqual(["这里没有进行中的开卡。"]);
  });
});

describe("opening a CoC7 card room", () => {
  test("binds the builder, shows the empty card at once, and onboards with the dice", async () => {
    const pushed: CardDrafts[] = [];
    const onboard: string[] = [];
    const table = new CardCreationSessionTable((_r, d) => pushed.push(d));
    await createCreateCharacterCardHandler({
      sessionTable: table,
      createThread: async () => "card-room",
      resolveActor: () => actorId("player"),
      resolveCampaign: () => campaignId("c1"),
      systemFor: () => "coc7",
      startAssistant: () => () => {},
      postOnboarding: async (_r, t) => void onboard.push(t),
      reply: async () => {},
      rng: rng(),
    })(cmd("create-character-card"));
    expect(table.get("card-room")?.chargen).toBeInstanceOf(Coc7Chargen);
    expect(pushed[0]?.chargen.buttons[0]?.label).toBe("掷属性（还剩 3 次）");
    expect(onboard).toEqual([ruleSystem("coc7").chargen!.onboarding.campaign]);
  });

  test("a system without card creation opens no room and says so plainly", async () => {
    const replies: string[] = [];
    const threads: string[] = [];
    const table = new CardCreationSessionTable();
    await createCreateCharacterCardHandler({
      sessionTable: table,
      createThread: async () => (threads.push("card-room"), "card-room"),
      resolveActor: () => actorId("player"),
      resolveCampaign: () => campaignId("c1"),
      systemFor: () => "dnd5e",
      startAssistant: () => () => {},
      postOnboarding: async () => {},
      reply: async (t) => void replies.push(t),
    })(cmd("create-character-card"));
    expect(ruleSystem("dnd5e").chargen).toBeUndefined();
    expect(replies).toEqual(["这个系统（D&D5e）还不能开卡。"]);
    expect(threads).toEqual([]);
    expect(table.get("card-room")).toBeUndefined();
  });
});

describe("the assistant's tools — built from the system's actions, no dice among them", () => {
  test("it can write persona / point-buy / skills, never roll", async () => {
    const { session, pushed, coc } = room();
    const tools = chargenTools(session.chargen, {
      mode: "player",
      onChange: () => session.changed(),
    });
    expect(tools.map((t) => t.name)).toEqual([
      "draft_persona",
      "assign_characteristics",
      "allocate_skills",
    ]);
    const call = (name: string, args: unknown) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined);
    expect(await call("draft_persona", PERSONA)).not.toHaveProperty("isError");
    expect(pushed.at(-1)?.chargen.persona?.name).toBe("沈默言");
    const r = await call("assign_characteristics", {
      str: 50,
      con: 55,
      dex: 60,
      app: 45,
      pow: 60,
      siz: 60,
      int: 70,
      edu: 60,
    });
    expect(r).not.toHaveProperty("isError");
    expect(coc.state().path).toBe("assign");
  });

  test("an AI teammate's agent gets every action (agentOnly too) and finish", () => {
    const c = ruleSystem("coc7").chargen!.create(rng(), "agent");
    expect(c.actions.filter((a) => a.agentOnly).map((a) => a.name)).toEqual([
      "roll_characteristics",
      "choose_characteristics",
      "revise_persona",
    ]);
    expect(chargenTools(c, { mode: "agent" }).map((t) => t.name)).toEqual([
      ...c.actions.map((a) => a.name),
      "finish",
    ]);
  });

  test("the adapter knows no system: any builder's actions become its tools", async () => {
    const calls: unknown[] = [];
    const fake = {
      panel: () => ({ ok: true as const, text: "" }),
      actions: [
        {
          name: "pick_class",
          description: "选职业",
          params: {},
          run: (a: unknown) => (calls.push(a), { ok: true as const, text: "好" }),
        },
        {
          name: "roll_abilities",
          description: "掷属性",
          params: {},
          agentOnly: true,
          run: () => ({ ok: false as const, text: "不行" }),
        },
      ],
      snapshot: () => ({
        title: "",
        sections: [],
        candidates: [],
        buttons: [],
        hints: [],
        missing: [],
      }),
      missing: () => [],
      finish: () => ({ ok: false as const, reason: "没完" }),
    };
    const player = chargenTools(fake, { mode: "player" });
    expect(player.map((t) => t.name)).toEqual(["pick_class"]);
    expect(await player[0]!.handler({ x: 1 } as never, undefined)).toEqual({
      content: [{ type: "text", text: "好" }],
    });
    expect(calls).toEqual([{ x: 1 }]);
    const agent = chargenTools(fake, { mode: "agent" });
    expect(agent.map((t) => t.name)).toEqual(["pick_class", "roll_abilities", "finish"]);
    expect(await agent[1]!.handler({} as never, undefined)).toMatchObject({ isError: true });
    expect(await agent[2]!.handler({} as never, undefined)).toMatchObject({
      isError: true,
      content: [{ text: "没完" }],
    });
  });

  test("a closed room is refused, not crashed", async () => {
    const { session } = room();
    const [draft] = chargenTools(session.chargen, { mode: "player", live: () => false });
    expect(await draft!.handler(PERSONA as never, undefined)).toMatchObject({ isError: true });
    expect(session.drafts.chargen.persona).toBeUndefined();
  });

  test("the prompt hands the dice to the player and asks before writing", () => {
    const p = ruleSystem("coc7").chargen!.prompt({ mode: "player", vault: true });
    expect(p).toContain("「掷属性」");
    expect(p).toContain("你不能替他掷");
    expect(p).toContain("没确认不要写");
    expect(p).toContain("【掷骰】");
  });
});
