import { describe, expect, test } from "vite-plus/test";
import { Coc7Chargen, MAX_ROLLS } from "../src/rules/coc7/chargen.js";
import { ruleSystem } from "../src/rules/index.js";
import { chargenTools } from "../src/adapters/agent-sdk/chargen-mcp.js";
import { buildNpcPersona } from "../src/runtime/aidm-cast.js";
import { parseRevisedCard, renderCard } from "../src/adapters/agent-sdk/card-verifier-prompt.js";
import { createSoul } from "../src/domain/soul.js";
import { actorId } from "../src/domain/ids.js";
import { addAiSeat } from "../src/runtime/ai-seat.js";
import type { VerifiableCard } from "../src/runtime/card-verifier.js";
import { FakeSoulStore } from "../src/adapters/memory/fake-soul-store.js";

// #82 — CoC7 character creation as a one-way DAG of stages.

/** A deterministic rng cycling through d6 faces 1..6 (as [0,1) values). */
const cyclingRng = () => {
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

/** Stage ① done: the persona draft exists, numbers may begin. */
function drafted(rng: () => number = Math.random): Coc7Chargen {
  const c = new Coc7Chargen(rng);
  expect(c.draftPersona(PERSONA).ok).toBe(true);
  return c;
}

function assigned(): Coc7Chargen {
  const c = drafted(cyclingRng());
  expect(c.assignCharacteristics(ASSIGNED).ok).toBe(true);
  return c;
}

describe("① persona first — the numbers wait for a draft", () => {
  test("no characteristics before a persona draft", () => {
    const c = new Coc7Chargen(Math.random);
    expect(c.rollCharacteristics()).toMatchObject({
      ok: false,
      text: expect.stringContaining("draft_persona"),
    });
    expect(c.assignCharacteristics(ASSIGNED).ok).toBe(false);
  });

  test("a draft needs every field and is written once", () => {
    const c = new Coc7Chargen(Math.random);
    expect(c.draftPersona({ ...PERSONA, voice: " " }).ok).toBe(false);
    expect(c.draftPersona({ ...PERSONA, goals: [] }).ok).toBe(false);
    expect(c.draftPersona(PERSONA).ok).toBe(true);
    expect(c.draftPersona(PERSONA).ok).toBe(false);
  });
});

describe("② characteristics — roll (≤3, choose one) XOR assign, then locked", () => {
  test("rolls follow the rulebook ranges and are reported per version", () => {
    const c = drafted();
    const r = c.rollCharacteristics();
    expect(r.ok && r.text).toMatch(/^第 1 版：力量 \d+/);
    const nums = [...r.text.matchAll(/(力量|体质|敏捷|外貌|意志|体型|智力|教育) (\d+)/g)];
    for (const [, k, v] of nums) {
      const n = Number(v);
      expect(n % 5).toBe(0);
      if (["体型", "智力", "教育"].includes(k!)) expect(n).toBeGreaterThanOrEqual(40);
      else expect(n).toBeGreaterThanOrEqual(15);
      expect(n).toBeLessThanOrEqual(90);
    }
  });

  test(`at most ${MAX_ROLLS} rolls, then one version is chosen and the stage locks`, () => {
    const c = drafted();
    for (let i = 0; i < MAX_ROLLS; i++) expect(c.rollCharacteristics().ok).toBe(true);
    expect(c.rollCharacteristics()).toMatchObject({ ok: false });
    expect(c.chooseCharacteristics(4)).toMatchObject({ ok: false });
    const chosen = c.chooseCharacteristics(2);
    expect(chosen.ok && chosen.text).toMatch(/属性落定.*职业点 \d+（教育×4），兴趣点 \d+/);
    expect(c.rollCharacteristics()).toMatchObject({ ok: false });
    expect(c.chooseCharacteristics(1)).toMatchObject({ ok: false });
  });

  test("rolling once forbids assigning (the paths are exclusive)", () => {
    const c = drafted();
    c.rollCharacteristics();
    expect(c.assignCharacteristics(ASSIGNED)).toMatchObject({
      ok: false,
      text: expect.stringContaining("不能再手动指定"),
    });
  });

  test("choosing before any roll is refused", () => {
    expect(drafted().chooseCharacteristics(1)).toMatchObject({ ok: false });
  });

  test("point-buy: total 460, multiples of 5, ranges per characteristic", () => {
    const c = () => drafted();
    expect(c().assignCharacteristics({ ...ASSIGNED, 力量: 55 })).toMatchObject({
      ok: false,
      text: expect.stringContaining("总和须为 460"),
    });
    expect(c().assignCharacteristics({ ...ASSIGNED, 力量: 52, 体质: 53 }).ok).toBe(false);
    expect(c().assignCharacteristics({ ...ASSIGNED, 智力: 35, 力量: 85 }).ok).toBe(false);
    const { 教育: _, ...missing } = ASSIGNED;
    expect(c().assignCharacteristics(missing).ok).toBe(false);
    expect(assigned().assignCharacteristics(ASSIGNED).ok).toBe(false); // locked
  });
});

describe("③ skills — one allocation within the budgets", () => {
  const occ = { 侦查: 60, 图书馆使用: 50, 话术: 40, 心理学: 40, 信用评级: 30 }; // 220 ≤ 240
  const int = { 摄影: 60, 外语: 40 }; // 100 ≤ 140

  test("needs the characteristics first", () => {
    const c = drafted();
    expect(
      c.allocateSkills({ occupation: "记者", occupationSkills: occ, interestSkills: int }).ok,
    ).toBe(false);
  });

  test("final value = base + points; reported; then locked", () => {
    const c = assigned();
    const r = c.allocateSkills({ occupation: "记者", occupationSkills: occ, interestSkills: int });
    expect(r.ok && r.text).toContain("侦查 85"); // 25 + 60
    expect(r.ok && r.text).toContain("摄影 65"); // 5 + 60
    expect(
      c.allocateSkills({ occupation: "记者", occupationSkills: {}, interestSkills: {} }).ok,
    ).toBe(false);
  });

  test("budgets, the 8-skill limit, the cap, standard names and 克苏鲁神话 are enforced", () => {
    const go = (o: Record<string, number>, i: Record<string, number> = {}) =>
      assigned().allocateSkills({ occupation: "记者", occupationSkills: o, interestSkills: i });
    expect(go({ 侦查: 50, 聆听: 50, 话术: 50, 心理学: 50, 说服: 41 }).text).toContain("职业点超支");
    expect(go({}, { 摄影: 80, 外语: 61 }).text).toContain("兴趣点超支");
    const nine = Object.fromEntries(
      ["侦查", "聆听", "话术", "心理学", "说服", "摄影", "外语", "历史", "法律"].map((k) => [k, 5]),
    );
    expect(go(nine).text).toContain("最多 8 项");
    expect(go({ 侦查: 70 }).text).toContain("超过开卡上限"); // 25 + 70 = 95
    expect(go({ 目击: 10 }).text).toContain("不认识的技能");
    expect(go({}, { 克苏鲁神话: 10 }).text).toContain("克苏鲁神话");
  });
});

describe("④ revise persona (optional, once, after the numbers) + ⑤ finish", () => {
  test("revise only after the numbers, only once, numbers untouched", () => {
    const c = assigned();
    expect(c.revisePersona({ voice: "x" })).toMatchObject({
      ok: false,
      text: expect.stringContaining("数值"),
    });
    c.allocateSkills({ occupation: "记者", occupationSkills: { 侦查: 40 }, interestSkills: {} });
    expect(c.revisePersona({ background: " " }).ok).toBe(false); // still must be complete
    const r = c.revisePersona({ background: "当过兵，膝盖受过伤。", voice: undefined });
    expect(r.ok && r.text).toContain("background");
    expect(c.revisePersona({ voice: "又改" }).ok).toBe(false); // once
    const done = c.finish();
    expect(done.ok && done.persona).toMatchObject({
      name: "沈默言",
      background: "当过兵，膝盖受过伤。",
      voice: "说话简短，爱用反问。",
    });
  });

  test("finish lists what is missing; revising is optional; the card carries persona and sheet", () => {
    const c = assigned();
    expect(c.finish()).toMatchObject({ ok: false, reason: expect.stringContaining("技能") });
    c.allocateSkills({ occupation: "记者", occupationSkills: { 侦查: 40 }, interestSkills: {} });
    const done = c.finish();
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.persona).toMatchObject({ name: "沈默言", voice: "说话简短，爱用反问。" });
    expect(done.sheet).toMatchObject({
      system: "coc7",
      occupation: "记者",
      attributes: ASSIGNED,
      sanity: 60,
      skills: { 侦查: 65 },
    });
    // Luck is its own field, not a skill (the verifier rejects it in skills).
    expect(done.sheet.skills["幸运"]).toBeUndefined();
    expect(done.sheet.luck).toBeGreaterThanOrEqual(15);
  });
});

describe("the agent's surface", () => {
  test("tools: a refusal is a tool error; finish hands over the result", async () => {
    const c = new Coc7Chargen(Math.random);
    let handed: unknown;
    const tools = chargenTools(c, { mode: "agent", onFinish: (r) => (handed = r) });
    const call = (name: string, args: object = {}) =>
      tools.find((t) => t.name === name)!.handler(args as never, undefined as never);
    expect(await call("roll_characteristics")).toMatchObject({ isError: true }); // persona first
    await call("draft_persona", PERSONA);
    expect(await call("choose_characteristics", { version: 1 })).toMatchObject({ isError: true });
    // API property names must be ASCII: the tool takes str/con/… abbreviations.
    expect(
      await call("assign_characteristics", {
        str: 50,
        con: 55,
        dex: 60,
        app: 45,
        pow: 60,
        siz: 60,
        int: 70,
        edu: 60,
      }),
    ).not.toHaveProperty("isError");
    await call("allocate_skills", {
      occupation: "记者",
      occupationSkills: { 侦查: 40 },
      interestSkills: {},
    });
    await call("revise_persona", { voice: "慢条斯理" });
    expect(await call("finish")).not.toHaveProperty("isError");
    expect(handed).toBeDefined();
  });

  test("prompt: genre facts and the player's wish in; no plot hook; both stat paths explained", () => {
    const coc7 = ruleSystem("coc7").chargen!;
    const p = coc7.prompt({
      mode: "agent",
      vault: false,
      era: "1925 年上海",
      tone: "黑色悬疑",
      request: "我想要个多金的记者",
    });
    expect(p).toContain("1925 年上海");
    expect(p).toContain("黑色悬疑");
    expect(p).toContain("【玩家的要求】我想要个多金的记者");
    expect(p).toContain("多金就把信用评级加到这个职业区间的高处");
    expect(p).toContain("不能突破下面的规则");
    expect(p).toContain("不要写任何和某一场具体剧情");
    expect(p).toMatch(/最多掷 3 次.*choose_characteristics/);
    // Order: persona draft → characteristics → skills → optional revise → finish.
    const order = [
      "draft_persona",
      "roll_characteristics",
      "allocate_skills",
      "revise_persona",
      "finish",
    ];
    const at = order.map((t) => p.indexOf(t));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(p).toContain("只要掷过一次，就不能再手动指定");
    expect(p).toContain("信用评级（基础值 0）必须落在这个职业");
    const open = coc7.prompt({ mode: "agent", vault: false });
    expect(open).toContain("【玩家的要求】（没有特别要求）");
    expect(open).toContain("由你决定");
    expect(open).toContain("1920 年代");
  });

  test("background and voice reach the NPC's persona, the verifier and the reviser", () => {
    const soul = createSoul(actorId("ai-1"), PERSONA);
    expect(buildNpcPersona(soul)).toContain("背景：出身药铺");
    expect(buildNpcPersona(soul)).toContain("说话方式：说话简短");
    const card = { soul, sheet: { system: "coc7" as const, skills: {} } };
    expect(renderCard(card)).toContain("背景：出身药铺");
    const revised = parseRevisedCard("VOICE: 慢条斯理\nBACKGROUND: 当过兵", card);
    expect(revised.soul.personaCore).toMatchObject({
      voice: "慢条斯理",
      background: "当过兵",
      name: "沈默言",
    });
  });

  test("addAiSeat uses the chargen draft, falling back to the preset when it yields nothing", async () => {
    const base = {
      campaignId: "c" as never,
      archetype: "调查员",
      sheet: { system: "coc7" as const, skills: {} },
      legality: { bespokeRules: {}, exceptions: [] },
      verifierLlm: { adjudicate: async () => ({ passed: true, feedback: "ok" }) },
      reviser: async (c: VerifiableCard) => c,
      cardWriter: { write: () => {} },
      rosterStore: { markApproved: () => {} } as never,
      notifyOwner: async () => {},
    };
    const souls = new FakeSoulStore();
    await addAiSeat({
      ...base,
      actorId: actorId("ai-a"),
      soulStore: souls,
      draft: async () => ({ soul: createSoul(actorId("ai-a"), PERSONA), sheet: base.sheet }),
    });
    expect(souls.load(actorId("ai-a"))?.personaCore.name).toBe("沈默言");
    await addAiSeat({
      ...base,
      actorId: actorId("ai-b"),
      soulStore: souls,
      draft: async () => undefined,
    });
    expect(souls.load(actorId("ai-b"))?.personaCore.name).toBe("周慎"); // preset
  });
});

describe("#156 the persona block carries the relationship ledger", () => {
  test("each relationship, by who", () => {
    const soul = createSoul(actorId("z"), {
      name: "周慎",
      temperament: "谨慎",
      relationships: { 赵铁: "欠他一条命", 阿彩: "不信她" },
    });
    expect(buildNpcPersona(soul)).toContain("和别人的关系：赵铁：欠他一条命；阿彩：不信她");
  });
});
