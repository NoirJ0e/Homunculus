import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import type { RecollectionEntry } from "../../src/domain/recollection.js";
import { Referee } from "../../src/engine/referee.js";
import { FakeSubstrate } from "../../src/adapters/memory/fake-substrate.js";
import { MemoryRecollectionStore } from "../../src/adapters/store/memory.js";
import type { DreamInput, DreamResult, Dreamer } from "../../src/ports/dreamer.js";
import type { PersonaChangeProposal } from "../../src/engine/reflection.js";
import { createSoul, type PersonaCore } from "../../src/domain/soul.js";
import { makeDreams } from "../../src/runtime/dreaming.js";

const campaign = campaignId("c1");
const tavern = sceneId("scene:tavern");
const cellar = sceneId("scene:cellar");
const aidm = actorId("aidm");
const ally = actorId("ai-ally");
const butler = actorId("butler");

const NAMES: Record<string, string> = { aidm: "地下城主", "ai-ally": "周慎", butler: "管家" };

/** A dreamer that records what it was given and answers from a script. */
class ScriptedDreamer implements Dreamer {
  readonly inputs: DreamInput[] = [];
  constructor(private readonly answer: (input: DreamInput) => RecollectionEntry[] | Error) {}
  async dream(input: DreamInput): Promise<DreamResult> {
    this.inputs.push(input);
    const a = this.answer(input);
    if (a instanceof Error) throw a;
    return { entries: a };
  }
}

const citeAll = (input: DreamInput): RecollectionEntry[] => [
  ...input.previous,
  { kind: "memory", text: "我记下了今晚。", cites: input.lines.map((l) => l.seq) },
];

function setup(dreamer: Dreamer, minNew = 1) {
  const referee = new Referee({
    aidmId: aidm,
    substrate: new FakeSubstrate(),
    scenes: { [tavern]: [ally], [cellar]: [] },
  });
  const store = new MemoryRecollectionStore();
  const dreams = makeDreams({
    campaign,
    record: referee,
    store,
    dreamer,
    cast: () => [
      { actor: ally, name: "周慎", kind: "investigator", persona: () => "周慎，谨慎的医生。" },
      { actor: butler, name: "管家", kind: "character", persona: () => "管家，藏着秘密。" },
    ],
    nameOf: (id) => NAMES[id] ?? id,
    minNew,
  });
  return { referee, store, dreams };
}

describe("#152 做梦 — digesting what they witnessed into their recollection (ADR-0023)", () => {
  test("a dream is given who they are and only what they witnessed, by name, with who was there", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer);
    await referee.narrate(cellar, "地窖里，管家把一封信塞进炉子。"); // ally isn't there
    await referee.narrate(tavern, "酒馆里，老板说管家昨晚不在家。");

    await dreams.dream(ally);

    const input = dreamer.inputs[0]!;
    expect(Object.keys(input).sort()).toEqual(["kind", "lines", "name", "persona", "previous"]);
    expect(input.persona).toBe("周慎，谨慎的医生。");
    expect(input.lines).toEqual([
      {
        seq: 1,
        speaker: "地下城主",
        prose: "酒馆里，老板说管家昨晚不在家。",
        present: ["周慎", "地下城主"],
      },
    ]);
  });

  test("what cites nothing is dropped; the rest is kept and the cursor moves past what was read", async () => {
    const dreamer = new ScriptedDreamer(() => [
      { kind: "belief", text: "管家昨晚不在家。", cites: [0], source: "老板说的" },
      { kind: "memory", text: "我好像梦到过地窖。", cites: [] },
    ]);
    const { referee, store, dreams } = setup(dreamer);
    await referee.narrate(tavern, "老板说管家昨晚不在家。");

    const outcome = await dreams.dream(ally);

    expect(outcome).toMatchObject({ kind: "dreamt", rejected: 1 });
    expect(store.load(campaign, ally)).toEqual({
      entries: [{ kind: "belief", text: "管家昨晚不在家。", cites: [0], source: "老板说的" }],
      cursor: 1,
    });
  });

  test("the next dream reads only what came after, and is given what they remembered", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");
    await dreams.dream(ally);
    await referee.narrate(tavern, "二");
    await dreams.dream(ally);

    const second = dreamer.inputs[1]!;
    expect(second.lines.map((l) => l.prose)).toEqual(["二"]);
    expect(second.previous.map((e) => e.text)).toEqual(["我记下了今晚。"]);
  });

  test("nothing new (or too little) → no dream", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer, 2);
    await referee.narrate(tavern, "只有一句。");

    expect(await dreams.dream(ally)).toEqual({ actor: ally, kind: "skipped" });
    expect(dreamer.inputs).toEqual([]);
  });

  test("a character already dreaming isn't started twice", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const dreamer: Dreamer = {
      dream: async (input) => {
        await gate;
        return { entries: citeAll(input) };
      },
    };
    const { referee, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");

    const first = dreams.dream(ally);
    expect(await dreams.dream(ally)).toEqual({ actor: ally, kind: "busy" });
    release();
    expect(await first).toMatchObject({ kind: "dreamt" });
  });

  test("a failed dream, or one that keeps nothing, leaves the old recollection alone", async () => {
    let answer: RecollectionEntry[] | Error = [];
    const dreamer = new ScriptedDreamer((input) =>
      answer instanceof Error || answer.length > 0 ? answer : citeAll(input),
    );
    const { referee, store, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");
    await dreams.dream(ally);
    const before = store.load(campaign, ally);

    await referee.narrate(tavern, "二");
    answer = new Error("model down");
    expect(await dreams.dream(ally)).toMatchObject({ kind: "failed" });
    answer = [{ kind: "memory", text: "瞎编的。", cites: [99] }];
    expect(await dreams.dream(ally)).toMatchObject({ kind: "failed" });

    expect(store.load(campaign, ally)).toEqual(before);
  });

  test("dreamAll dreams everyone in the cast who has something new", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, store, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");

    const outcomes = await dreams.dreamAll();

    expect(outcomes.map((o) => [o.actor, o.kind])).toEqual([
      [ally, "dreamt"],
      [butler, "skipped"],
    ]);
    expect(store.load(campaign, butler)).toBeUndefined();
  });
});

describe("#154 结团梦", () => {
  test("an ending dream runs on any new post (minNew aside) and says it is the end", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer, 50);
    await referee.narrate(tavern, "灯塔塌了，雾散了。");

    expect(await dreams.dream(ally)).toMatchObject({ kind: "skipped" });
    const outcomes = await dreams.dreamAll({ ending: true });

    expect(outcomes.find((o) => o.actor === ally)).toMatchObject({ kind: "dreamt" });
    expect(dreamer.inputs[0]!.ending).toBe(true);
  });

  test("an ordinary dream doesn't carry the ending flag", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");
    await dreams.dream(ally);
    expect("ending" in dreamer.inputs[0]!).toBe(false);
  });
});

describe("#156 人格演化 — a dream may change who a teammate is, only on what they lived (ADR-0004)", () => {
  function evolving(changes: (input: DreamInput) => PersonaChangeProposal[]) {
    const referee = new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      presentActors: [ally],
    });
    let core: PersonaCore = createSoul(ally, {
      name: "周慎",
      temperament: "冷淡多疑",
      goals: ["查清沈鹤年的下落"],
    }).personaCore;
    const inputs: DreamInput[] = [];
    const store = new MemoryRecollectionStore();
    const dreams = makeDreams({
      campaign,
      record: referee,
      store,
      dreamer: {
        dream: async (input) => {
          inputs.push(input);
          return { entries: citeAll(input), changes: changes(input) };
        },
      },
      cast: () => [
        {
          actor: ally,
          name: "周慎",
          kind: "investigator",
          persona: () => `周慎，${core.temperament}`,
          core: { get: () => core, set: (c) => void (core = c) },
        },
      ],
      nameOf: (id) => id,
    });
    return { referee, dreams, store, inputs, core: () => core };
  }

  test("the dream is shown who they are now", async () => {
    const h = evolving(() => []);
    await h.referee.narrate(tavern, "一");
    await h.dreams.dream(ally);
    expect(h.inputs[0]!.core?.temperament).toBe("冷淡多疑");
  });

  test("a cited change is applied and logged; an uncited or under-evidenced one is not", async () => {
    const h = evolving(() => [
      { kind: "relationship", subject: "赵铁", to: "欠他一条命", citedEvents: [1] },
      { kind: "goal", to: "报答赵铁", citedEvents: [] },
      { kind: "temperament", to: "开始信任同伴", citedEvents: [1] },
    ]);
    await h.referee.narrate(tavern, "雨夜。");
    await h.referee.narrate(tavern, "赵铁替周慎挡了一刀。");

    const outcome = await h.dreams.dream(ally);

    expect(outcome).toMatchObject({ kind: "dreamt", changed: 1 });
    expect(h.core().relationships).toEqual({ 赵铁: "欠他一条命" });
    expect(h.core().goals).toEqual(["查清沈鹤年的下落"]);
    expect(h.core().temperament).toBe("冷淡多疑");
    expect(h.store.load(campaign, ally)?.changelog).toEqual([
      { kind: "relationship", subject: "赵铁", to: "欠他一条命", cites: [1], at: 2 },
    ]);
  });

  test("temperament shifts only on several lived events (inertia)", async () => {
    const h = evolving((input) => [
      { kind: "temperament", to: "开始信任同伴", citedEvents: input.lines.map((l) => l.seq) },
    ]);
    await h.referee.narrate(tavern, "赵铁替周慎挡了一刀。");
    await h.referee.narrate(tavern, "赵铁又把周慎从水里拖了上来。");
    await h.dreams.dream(ally);
    expect(h.core().temperament).toBe("开始信任同伴");
    expect(h.store.load(campaign, ally)?.changelog?.[0]).toMatchObject({
      kind: "temperament",
      from: "冷淡多疑",
      to: "开始信任同伴",
    });
  });

  test("a change citing what they didn't witness is refused", async () => {
    const h = evolving(() => [{ kind: "goal", to: "去吴淞", citedEvents: [42] }]);
    await h.referee.narrate(tavern, "一");
    expect(await h.dreams.dream(ally)).toMatchObject({ kind: "dreamt", changed: 0 });
    expect(h.core().goals).toEqual(["查清沈鹤年的下落"]);
  });

  test("a character with no persona core (a key NPC) gets no core and changes nothing", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, dreams } = setup(dreamer);
    await referee.narrate(tavern, "一");
    await dreams.dream(ally);
    expect(dreamer.inputs[0]!.core).toBeUndefined();
  });
});

describe("#158 死亡封存 — the dead keep what they lived, and live no more of it", () => {
  test("sealing dreams one last time (whatever the minimum), then the recollection is read-only", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, store, dreams } = setup(dreamer, 50);
    await referee.narrate(tavern, "刀刺进了他的胸口。");

    await dreams.seal(ally);

    const sealed = store.load(campaign, ally)!;
    expect(sealed.entries).toHaveLength(1);
    expect(sealed.sealed).toEqual({ at: 1 });

    await referee.narrate(tavern, "他们把他埋在了码头边。");
    expect(await dreams.dream(ally)).toEqual({ actor: ally, kind: "skipped" });
    expect(store.load(campaign, ally)).toEqual(sealed);
  });

  test("someone with nothing to dream is sealed all the same", async () => {
    const { store, dreams } = setup(new ScriptedDreamer(citeAll));
    await dreams.seal(ally);
    expect(store.load(campaign, ally)).toEqual({ entries: [], cursor: 0, sealed: { at: 0 } });
  });
});

describe("#159 往团 — the campaigns before this one stay as they were", () => {
  test("a dream rewrites this campaign's recollection, never the past it came with", async () => {
    const dreamer = new ScriptedDreamer(citeAll);
    const { referee, store, dreams } = setup(dreamer);
    const past = [
      {
        campaign: "c0",
        title: "雾港账本",
        endedAt: "2026-12-01T00:00:00.000Z",
        entries: [{ kind: "memory" as const, text: "赵铁替我挡过一刀。" }],
      },
    ];
    store.save(campaign, ally, { entries: [], cursor: 0, past });
    await referee.narrate(tavern, "一");
    await dreams.dream(ally);
    expect(store.load(campaign, ally)?.past).toEqual(past);
  });
});
