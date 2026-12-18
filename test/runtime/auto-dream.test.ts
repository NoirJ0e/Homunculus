import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import type { RecollectionEntry } from "../../src/domain/recollection.js";
import { Referee } from "../../src/engine/referee.js";
import { FakeSubstrate } from "../../src/adapters/memory/fake-substrate.js";
import { MemoryRecollectionStore } from "../../src/adapters/store/memory.js";
import type { DreamInput } from "../../src/ports/dreamer.js";
import { autoDream, makeDreams } from "../../src/runtime/dreaming.js";

const campaign = campaignId("c1");
const tavern = sceneId("scene:tavern");
const aidm = actorId("aidm");
const ally = actorId("ai-ally");

/** A hand-cranked delay: timers fire only when the test says so. */
function manualDelay() {
  const timers: { ms: number; fire: () => void; cancelled: boolean }[] = [];
  return {
    timers,
    delay(ms: number) {
      let fire: () => void = () => {};
      const promise = new Promise<void>((r) => (fire = r));
      const t = { ms, fire, cancelled: false };
      timers.push(t);
      return { promise, cancel: () => void (t.cancelled = true) };
    },
    /** Fire the live (uncancelled) timers. */
    async elapse() {
      for (const t of timers.filter((t) => !t.cancelled)) t.fire();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

function setup(o: { minNew?: number; hardCap?: number } = {}) {
  const dreamt: DreamInput[] = [];
  const referee = new Referee({
    aidmId: aidm,
    substrate: new FakeSubstrate(),
    presentActors: [ally],
  });
  const dreams = makeDreams({
    campaign,
    record: referee,
    store: new MemoryRecollectionStore(),
    dreamer: {
      dream: async (input) => {
        dreamt.push(input);
        const entries: RecollectionEntry[] = [
          { kind: "memory", text: "记下了。", cites: input.lines.map((l) => l.seq) },
        ];
        return { entries };
      },
    },
    cast: () => [{ actor: ally, name: "周慎", kind: "investigator", persona: () => "周慎" }],
    nameOf: (id) => id,
    minNew: o.minNew ?? 1,
  });
  const clock = manualDelay();
  const auto = autoDream(dreams, {
    idleMs: 270_000,
    hardCap: o.hardCap ?? 1000,
    delay: (ms) => clock.delay(ms),
  });
  const post = async (prose: string) => {
    await referee.narrate(tavern, prose);
    auto.onPost();
  };
  return { dreams, auto, clock, post, dreamt };
}

describe("#153 自动做梦 — when the table goes quiet, before the cache goes cold (ADR-0023)", () => {
  test("a quiet table dreams once the idle time is up", async () => {
    const { clock, post, dreamt } = setup();
    await post("一");
    expect(clock.timers.at(-1)!.ms).toBe(270_000);
    expect(dreamt).toHaveLength(0);

    await clock.elapse();
    expect(dreamt).toHaveLength(1);
  });

  test("every new post restarts the wait", async () => {
    const { clock, post } = setup();
    await post("一");
    await post("二");
    expect(clock.timers.filter((t) => !t.cancelled)).toHaveLength(1);
  });

  test("too little new → the quiet passes without a dream", async () => {
    const { clock, post, dreamt } = setup({ minNew: 3 });
    await post("一");
    await clock.elapse();
    expect(dreamt).toHaveLength(0);
  });

  test("past the hard cap, a character dreams right away, warm cache or not", async () => {
    const { post, dreamt } = setup({ hardCap: 3 });
    await post("一");
    await post("二");
    expect(dreamt).toHaveLength(0);
    await post("三");
    await new Promise((r) => setTimeout(r, 0));
    expect(dreamt).toHaveLength(1);
    expect(dreamt[0]!.lines.map((l) => l.prose)).toEqual(["一", "二", "三"]);
  });

  test("stop() cancels the pending wait", async () => {
    const { auto, clock, post, dreamt } = setup();
    await post("一");
    auto.stop();
    await clock.elapse();
    expect(dreamt).toHaveLength(0);
  });

  test("pending() counts what a character witnessed since its last dream", async () => {
    const { dreams, clock, post } = setup();
    await post("一");
    await post("二");
    expect(dreams.pending(ally)).toBe(2);
    await clock.elapse();
    expect(dreams.pending(ally)).toBe(0);
  });
});
