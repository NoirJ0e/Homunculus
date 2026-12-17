import { describe, expect, test } from "vite-plus/test";
import { findSkill } from "../src/domain/skills.js";
import { RULE_SYSTEMS, ruleSystem } from "../src/rules/index.js";
import {
  ExactSkillResolver,
  JevSkillResolver,
  refusalText,
} from "../src/adapters/skills/skill-resolvers.js";
import { BcdiceDice, type BcdiceEval } from "../src/adapters/dice/bcdice-dice.js";
import type { CharacterSheet } from "../src/ports/card-store.js";
import { actorId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";
import type { SkillResolverPort } from "../src/ports/skill-resolver.js";

const COC7 = ruleSystem("coc7").checks.skills;
const DND5E = ruleSystem("dnd5e").checks.skills;

// #81 — a check names a STANDARD entry of the system; an unlisted skill rolls
// its rulebook base, and a name nothing can place is refused (never 0).

describe("standard vocabulary — exact spellings", () => {
  test("zh / en / id / sheet variants / abbreviations all find the entry", () => {
    for (const t of ["侦查", "Spot Hidden", "spot_hidden", "侦察", "侦查检定", " spot hidden "])
      expect(findSkill(COC7, t)?.id).toBe("spot_hidden");
    expect(findSkill(COC7, "图书馆")?.zh).toBe("图书馆使用");
    expect(findSkill(COC7, "跟踪")?.zh).toBe("追踪");
    expect(findSkill(COC7, "手枪")?.zh).toBe("射击（手枪）");
    expect(findSkill(COC7, "射击(手枪)")?.zh).toBe("射击（手枪）"); // NFKC
    expect(findSkill(COC7, "roll str")?.zh).toBe("力量");
    expect(findSkill(COC7, "灵感")?.zh).toBe("智力");
    expect(findSkill(DND5E, "prc")?.zh).toBe("察觉");
    expect(findSkill(DND5E, "dex save")?.zh).toBe("敏捷豁免");
  });

  test("a meaning-level synonym is NOT an exact spelling (that is the judge's job)", () => {
    expect(findSkill(COC7, "目击")).toBeUndefined();
    expect(findSkill(COC7, "")).toBeUndefined();
  });

  test("ids are unique per system", () => {
    for (const { checks } of RULE_SYSTEMS)
      expect(new Set(checks.skills.map((e) => e.id)).size).toBe(checks.skills.length);
  });
});

/** A fetch that answers like OpenRouter's Decisions API. */
function jevFetch(answer: { choice: string; confidence: number; probabilities?: object }) {
  const calls: unknown[] = [];
  const fake = (async (_url: unknown, init?: { body?: string }) => {
    calls.push(JSON.parse(init?.body ?? "{}"));
    return new Response(JSON.stringify({ answers: { skill: { type: "choice", ...answer } } }));
  }) as typeof fetch;
  return { fake, calls };
}

describe("skill resolvers", () => {
  test("exact resolver: standard names pass, anything else is refused", async () => {
    const r = new ExactSkillResolver();
    expect(await r.resolve("coc7", "聆听")).toMatchObject({ ok: true, via: "exact" });
    expect(await r.resolve("coc7", "目击")).toEqual({ ok: false, candidates: [] });
  });

  test("Jev: an exact name never reaches the network", async () => {
    const { fake, calls } = jevFetch({ choice: "listen", confidence: 1 });
    const r = new JevSkillResolver({ apiKey: "k", fetch: fake });
    expect(await r.resolve("coc7", "侦查")).toMatchObject({ ok: true, via: "exact" });
    expect(calls).toHaveLength(0);
  });

  test("Jev: the top skill is accepted on its share of the non-none doubt", async () => {
    // Measured shape for a bare 目击: much of the doubt is "is it a check at all?"
    // — which call_check already settled — so it is renormalised away.
    const { fake, calls } = jevFetch({
      choice: "spot_hidden",
      confidence: 0.51,
      probabilities: { spot_hidden: 0.51, none: 0.41, track: 0.05, listen: 0.03 },
    });
    const r = new JevSkillResolver({ apiKey: "k", fetch: fake });
    const res = await r.resolve("coc7", "目击");
    expect(res).toMatchObject({ ok: true, via: "judge" });
    expect(res.ok && res.confidence).toBeCloseTo(0.86, 2);
    expect(res.ok && res.entry.zh).toBe("侦查");
    // One Choice question: every standard entry + "none", the GM's words as state.
    const body = calls[0] as { questions: { skill: { criteria: object } }; state: string[] };
    expect(Object.keys(body.questions.skill.criteria)).toHaveLength(COC7.length + 1);
    expect(body.state).toContain("目击");
  });

  test("Jev: a split between skills → refused with its top picks", async () => {
    const { fake } = jevFetch({
      choice: "fast_talk",
      confidence: 0.5,
      probabilities: { fast_talk: 0.51, persuade: 0.31, none: 0.1, charm: 0.01 },
    });
    const res = await new JevSkillResolver({ apiKey: "k", fetch: fake }).resolve("coc7", "哄骗");
    expect(res.ok).toBe(false);
    expect(!res.ok && res.candidates.map((e) => e.zh)).toEqual(["话术", "说服"]);
    expect(refusalText("coc7", "哄骗", res)).toMatch(
      /可能是：话术、说服。.*请用标准名重新喊：.*侦查/,
    );
  });

  test("Jev: mostly 'none' (not a check at all) → refused", async () => {
    const { fake } = jevFetch({
      choice: "none",
      confidence: 0.94,
      probabilities: { none: 0.94, survival: 0.04 },
    });
    const res = await new JevSkillResolver({ apiKey: "k", fetch: fake }).resolve("coc7", "吃饭");
    expect(res.ok).toBe(false);
  });

  test("Jev: a failed call degrades to the exact resolver (refuse, report)", async () => {
    const errors: unknown[] = [];
    const down = (async () => new Response("", { status: 502 })) as typeof fetch;
    const r = new JevSkillResolver({ apiKey: "k", fetch: down, onError: (e) => errors.push(e) });
    expect(await r.resolve("coc7", "目击")).toEqual({ ok: false, candidates: [] });
    expect(errors).toHaveLength(1);
  });
});

describe("CoC7 values — an unlisted skill rolls its base, never 0", () => {
  async function thresholdFor(skill: string, sheet: CharacterSheet): Promise<string> {
    let command = "";
    const ev: BcdiceEval = {
      text: "",
      success: true,
      failure: false,
      critical: false,
      fumble: false,
      detailedRands: [],
    };
    const dice = new BcdiceDice(
      { read: () => sheet },
      {
        eval: async (_s, c) => {
          command = c;
          return ev;
        },
      },
    );
    await dice.roll({ actorId: actorId("p"), skill });
    return command;
  }
  const sheet: CharacterSheet = {
    system: "coc7",
    skills: { 侦查: 70, 图书馆: 65 },
    attributes: { 力量: 55, 敏捷: 60, 教育: 70, 意志: 45 },
    sanity: 42,
    luck: 65,
  };

  test("listed (incl. a sheet variant) → the sheet value", async () => {
    expect(await thresholdFor("侦查", sheet)).toBe("CC<=70");
    expect(await thresholdFor("图书馆使用", sheet)).toBe("CC<=65");
  });
  test("unlisted → rulebook base (fixed or derived)", async () => {
    expect(await thresholdFor("神秘学", sheet)).toBe("CC<=5");
    expect(await thresholdFor("聆听", sheet)).toBe("CC<=20");
    expect(await thresholdFor("闪避", sheet)).toBe("CC<=30"); // DEX/2
    expect(await thresholdFor("母语", sheet)).toBe("CC<=70"); // EDU
  });
  test("characteristics, sanity and luck read their own fields", async () => {
    expect(await thresholdFor("力量", sheet)).toBe("CC<=55");
    expect(await thresholdFor("理智", sheet)).toBe("CC<=42");
    expect(await thresholdFor("幸运", sheet)).toBe("CC<=65");
    const { luck: _luck, ...noLuck } = sheet;
    expect(await thresholdFor("幸运", noLuck)).toBe("CC<=50");
  });
});

describe("call_check — the DM names a standard entry or is refused", () => {
  const p = actorId("npc-tie");
  function setup(resolver: SkillResolverPort, system: "coc7" | "dnd5e" = "coc7") {
    const referee = new Referee({ aidmId: actorId("aidm"), substrate: new FakeSubstrate() });
    const tool = dmTools(referee, { system, resolver }).find((t) => t.name === "call_check")!;
    const call = (args: object) => tool.handler(args as never, undefined as never);
    return { referee, call };
  }

  test("a placeable name is registered under its standard name", async () => {
    const judge: SkillResolverPort = {
      resolve: async () => ({ ok: true, entry: findSkill(COC7, "侦查")!, via: "judge" }),
    };
    const { referee, call } = setup(judge);
    const out = await call({ actor: p, skill: "目击" });
    expect(referee.pendingCheckFor(p)?.skill).toBe("侦查");
    expect(JSON.stringify(out)).toContain("「目击」按「侦查」登记");
  });

  test("an unplaceable name is refused as a tool error and nothing is pending", async () => {
    const { referee, call } = setup(new ExactSkillResolver());
    const out = (await call({ actor: p, skill: "目击" })) as { isError?: boolean };
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out)).toContain("请用标准名重新喊");
    expect(referee.pendingCheckFor(p)).toBeUndefined();
  });

  test("attacks are not checks: the attack name passes through", async () => {
    const { referee, call } = setup(new ExactSkillResolver(), "dnd5e");
    await call({ actor: p, skill: "长剑", mode: "attack", difficulty: "13" });
    expect(referee.pendingCheckFor(p)?.skill).toBe("长剑");
  });

  test("the tool description lists the system's standard names", () => {
    const referee = new Referee({ aidmId: actorId("aidm"), substrate: new FakeSubstrate() });
    const tool = dmTools(referee, { system: "coc7", resolver: new ExactSkillResolver() }).find(
      (t) => t.name === "call_check",
    )!;
    expect(tool.description).toContain("神秘学");
  });
});
