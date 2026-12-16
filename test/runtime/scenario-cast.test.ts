import { describe, expect, test } from "vite-plus/test";
import { assembleTable } from "../../src/runtime/table-assembly.js";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import type { Post, Speaker } from "../../src/domain/post.js";
import type { Scenario } from "../../src/domain/scenario.js";
import { MemoryCampaignScenarioStore } from "../../src/adapters/store/file-scenario-store.js";
import { SCENARIO } from "../fixtures/scenario.js";

// ADR-0018 / #110 — key scenario characters are their own agents: the DM
// calls them on stage, nominates them outside the round, sends them off.

const CAMP = campaignId("camp-1");
const MAIN = sceneId("main");
const HUMAN = actorId("player");
const ZHOU = actorId("npc-zhoushen");

function table(scenario: Scenario = SCENARIO, generate = async (_p: string) => "我在家睡觉。") {
  const store = new MemoryCampaignScenarioStore();
  store.setScenario(CAMP, scenario);
  const posts: Array<Post & { name: string | undefined }> = [];
  const speakers = new Map<string, Speaker>();
  const prompts: string[] = [];
  const t = assembleTable({
    scene: MAIN,
    campaign: CAMP,
    rosterStore: {
      get: () => [
        { actorId: HUMAN, kind: "human", approved: true },
        { actorId: ZHOU, kind: "ai", approved: true },
      ],
      set() {},
      markApproved() {},
    },
    soulStore: {
      load: (id) =>
        id === ZHOU ? createSoul(ZHOU, { name: "周慎", temperament: "谨慎" }) : undefined,
      save() {},
    },
    makeSubstrate: (initial) => {
      for (const s of initial) speakers.set(s.actorId, s);
      return {
        emit: async (p) => void posts.push({ ...p, name: speakers.get(p.actorId)?.name }),
        addSpeaker: (s) => void speakers.set(s.actorId, s),
      };
    },
    generate: async (p) => {
      prompts.push(p);
      return generate(p);
    },
    scenario,
    scenarioStore: store,
  });
  return { t, store, posts, prompts };
}

describe("#110 key characters on stage", () => {
  test("summon → nominate: the character's own agent answers, under their name, outside the round", async () => {
    const { t, posts, prompts } = table();
    const cast = t.scenario!.cast;
    expect(cast.summon(MAIN, "butler")).toMatchObject({ ok: true });

    const r = await t.referee.nominate(MAIN, actorId("butler"), "沈管家，探长问你那晚在哪。");
    expect(r).toMatchObject({ kind: "acted", prose: "我在家睡觉。" });
    expect(prompts.at(-1)).toContain("你是「沈管家」");
    expect(prompts.at(-1)).toContain("你的说法是：我在码头干了二十年");
    expect(posts.at(-1)).toMatchObject({ actorId: "butler", name: "沈管家" });

    // A guest never opens a round: the table still owes everyone.
    const next = await t.referee.nominate(MAIN, ZHOU);
    expect(next).toMatchObject({ kind: "acted", remaining: [HUMAN] });
  });

  test("a guest doesn't count toward the round", async () => {
    const { t } = table();
    t.scenario!.cast.summon(MAIN, "butler");
    // ZHOU acts → remaining is just the (silent) human; the butler is never owed.
    const z = await t.referee.nominate(MAIN, ZHOU);
    expect(z.remaining).toEqual([HUMAN]);
    const b = await t.referee.nominate(MAIN, actorId("butler"));
    expect(b.remaining).toEqual([HUMAN]);
  });

  test("only key characters, alive, may come on stage", () => {
    const minor: Scenario = {
      ...SCENARIO,
      npcs: [
        ...SCENARIO.npcs,
        { ...SCENARIO.npcs[0]!, id: "vendor", name: "卖馄饨的", lies: [], tier: "minor" },
      ],
    };
    const { t, store } = table(minor);
    expect(t.scenario!.cast.summon(MAIN, "vendor")).toMatchObject({ ok: false });
    expect(t.scenario!.cast.summon(MAIN, "vendor").text).toContain("次要人物");
    expect(t.scenario!.cast.summon(MAIN, "nobody")).toMatchObject({ ok: false });
    store.setLedger(CAMP, { discovered: [], lost: ["butler"] });
    expect(t.scenario!.cast.summon(MAIN, "butler").text).toContain("已经死了");
  });

  test("dismissed, they can't be nominated; the table's own seats can't be summoned", async () => {
    const { t } = table();
    const cast = t.scenario!.cast;
    cast.summon(MAIN, "butler");
    expect(cast.dismiss("butler")).toMatchObject({ ok: true });
    expect(cast.dismiss("butler")).toMatchObject({ ok: false });
    expect(await t.referee.nominate(MAIN, actorId("butler"))).toMatchObject({ kind: "rejected" });
    expect(t.referee.summon(MAIN, ZHOU)).toMatchObject({ ok: false });
  });

  test("a guest in another scene can't be nominated here", async () => {
    const { t } = table();
    t.scenario!.cast.summon(sceneId("dock"), "butler");
    expect(await t.referee.nominate(MAIN, actorId("butler"))).toMatchObject({ kind: "rejected" });
    expect(t.referee.guestsIn(sceneId("dock"))).toEqual([actorId("butler")]);
  });

  test("no scenario store → no scenario tools, no stage", () => {
    const t = assembleTable({
      scene: MAIN,
      campaign: CAMP,
      rosterStore: { get: () => [], set() {}, markApproved() {} },
      soulStore: { load: () => undefined, save() {} },
      makeSubstrate: () => ({ emit: async () => {} }),
      generate: async () => "",
    });
    expect(t.scenario).toBeUndefined();
  });
});
