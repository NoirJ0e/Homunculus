import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import type { RecollectionEntry } from "../../src/domain/recollection.js";
import { Referee } from "../../src/engine/referee.js";
import { FakeSubstrate } from "../../src/adapters/memory/fake-substrate.js";
import { MemoryRecollectionStore } from "../../src/adapters/store/memory.js";
import type { DreamInput, Dreamer } from "../../src/ports/dreamer.js";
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
  async dream(input: DreamInput): Promise<readonly RecollectionEntry[]> {
    this.inputs.push(input);
    const a = this.answer(input);
    if (a instanceof Error) throw a;
    return a;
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
        return citeAll(input);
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
