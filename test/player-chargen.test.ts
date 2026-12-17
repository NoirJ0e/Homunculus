import { describe, expect, test } from "vite-plus/test";
import { Coc7Chargen } from "../src/runtime/coc7-chargen.js";
import { actorId, campaignId } from "../src/domain/ids.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
  type CardDrafts,
} from "../src/runtime/card-creation-session.js";
import { createChargenDiceHandler } from "../src/runtime/commands/chargen-dice-handler.js";
import {
  createCreateCharacterCardHandler,
  STAGED_ONBOARDING_MESSAGE,
} from "../src/runtime/commands/create-character-card-handler.js";
import { playerChargenTools } from "../src/adapters/agent-sdk/player-chargen-mcp.js";
import { buildPlayerChargenPrompt } from "../src/adapters/agent-sdk/card-assistant-prompt.js";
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
    expect(c.snapshot().missing).toEqual(["人设"]);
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
    expect(c.snapshot().skills).toEqual({ 侦查: 35, 摄影: 25 });
    expect(c.snapshot().persona?.name).toBe("沈言");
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
    expect(c.snapshot()).toMatchObject({
      rolls: [],
      rollsLeft: 3,
      missing: ["人设", "属性", "技能"],
    });
    c.rollCharacteristics();
    c.rollCharacteristics();
    expect(c.snapshot()).toMatchObject({ path: "roll", rollsLeft: 1 });
    expect(c.snapshot().rolls).toHaveLength(2);
    c.chooseCharacteristics(2);
    const s = c.snapshot();
    expect(s.rollsLeft).toBe(0);
    expect(s.characteristics).toEqual(s.rolls[1]);
    expect(s.budgets).toEqual({ occupation: s.rolls[1]!.教育 * 4, interest: s.rolls[1]!.智力 * 2 });
    expect(s.sanity).toBe(s.rolls[1]!.意志);
    expect(s.luck).toBeGreaterThanOrEqual(15);

    const bought = new Coc7Chargen(rng(), "player");
    bought.assignCharacteristics(ASSIGNED);
    expect(bought.snapshot()).toMatchObject({ path: "assign", rollsLeft: 0 });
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
    deliver: (t) => delivered.push(t),
    chargen: new Coc7Chargen(rng(), "player"),
  });
  table.bind(session);
  return { table, session, pushed, delivered };
}

const cmd = (name: string, options: Record<string, string> = {}): CommandEvent => ({
  name,
  invokerId: "player",
  channelId: "card-room",
  options,
});

describe("the card session — a staged card's drafts are the builder's state", () => {
  test("drafts grow as the stages land; the sheet carries luck and sanity", () => {
    const { session } = room();
    expect(session.drafts.soul).toBeUndefined();
    expect(session.drafts.sheet).toBeUndefined();
    session.chargen!.draftPersona(PERSONA);
    session.chargen!.assignCharacteristics(ASSIGNED);
    session.chargen!.allocateSkills(SKILLS);
    const d = session.drafts;
    expect(d.soul?.personaCore).toMatchObject({ name: "沈默言", voice: "说话简短，爱用反问。" });
    expect(d.sheet).toMatchObject({
      system: "coc7",
      occupation: "记者",
      attributes: ASSIGNED,
      skills: { 侦查: 65 },
      sanity: 60,
    });
    expect(d.sheet?.system === "coc7" && d.sheet.luck).toBeGreaterThanOrEqual(15);
    expect(d.chargen?.missing).toEqual([]);
  });
});

describe("the dice buttons (chargen-roll / chargen-choose)", () => {
  test("a roll is posted as dice, told to the assistant, and pushed to the panel", async () => {
    const { table, pushed, delivered } = room();
    const posts: string[] = [];
    const replies: string[] = [];
    const handler = createChargenDiceHandler({
      sessionTable: table,
      post: async (_r, t) => void posts.push(t),
      reply: async (t) => void replies.push(t),
    });
    await handler(cmd("chargen-roll"));
    expect(posts[0]).toMatch(/^🎲 第 1 版：力量 \d+/);
    expect(delivered[0]).toMatch(/^【掷骰】第 1 版/);
    expect(pushed.at(-1)?.chargen?.rolls).toHaveLength(1);

    await handler(cmd("chargen-choose", { version: "1" }));
    expect(posts[1]).toContain("属性落定");
    expect(pushed.at(-1)?.chargen?.characteristics).toBeDefined();

    // Refusals go back to the player, not into the record or the assistant.
    await handler(cmd("chargen-roll"));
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
    await handler(cmd("chargen-roll"));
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
      startAssistant: () => () => {},
      postOnboarding: async (_r, t) => void onboard.push(t),
      chargenFor: () => new Coc7Chargen(rng(), "player"),
    })(cmd("create-character-card"));
    expect(table.get("card-room")?.chargen).toBeDefined();
    expect(pushed[0]?.chargen?.rollsLeft).toBe(3);
    expect(onboard).toEqual([STAGED_ONBOARDING_MESSAGE]);
  });
});

describe("the assistant's tools — no dice among them", () => {
  test("it can write persona / point-buy / skills, never roll", async () => {
    const { session, pushed } = room();
    const tools = playerChargenTools(() => session);
    expect(tools.map((t) => t.name)).toEqual([
      "draft_persona",
      "assign_characteristics",
      "allocate_skills",
    ]);
    const call = (name: string, args: unknown) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined);
    expect(await call("draft_persona", PERSONA)).not.toHaveProperty("isError");
    expect(pushed.at(-1)?.soul?.personaCore.name).toBe("沈默言");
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
    expect(session.drafts.chargen?.path).toBe("assign");
  });

  test("a closed room is refused, not crashed", async () => {
    const [draft] = playerChargenTools(() => undefined);
    expect(await draft!.handler(PERSONA as never, undefined)).toMatchObject({ isError: true });
  });

  test("the prompt hands the dice to the player and asks before writing", () => {
    const p = buildPlayerChargenPrompt();
    expect(p).toContain("「掷属性」");
    expect(p).toContain("你不能替他掷");
    expect(p).toContain("没确认不要写");
    expect(p).toContain("【掷骰】");
  });
});
