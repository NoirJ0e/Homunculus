import { describe, expect, test } from "vite-plus/test";
import { assembleTable } from "../../src/composition/table-assembly.js";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import type { RosterStore } from "../../src/ports/roster-store.js";
import type { SoulStore } from "../../src/ports/soul-store.js";
import type { Speaker } from "../../src/domain/post.js";
import type { TraceEvent } from "../../src/ports/trace-sink.js";
import { MemoryRecollectionStore, MemoryResourceStore } from "../../src/adapters/store/memory.js";
import type { Dreamer } from "../../src/ports/dreamer.js";
import { FakeCardStore } from "../../src/adapters/memory/fake-card-store.js";
import { FakeDice } from "../../src/adapters/memory/fake-dice.js";
import { stashedCritical } from "../../src/rules/house/stashed-critical.js";

/** arch-C1 — the one table-opening recipe. These tests are the wiring's test
 *  surface: the exact assembly that used to live untested in runAidmQuery's
 *  closure (and drift-copied into every live script). */

const CAMP = campaignId("camp-1");
const SCENE = sceneId("chan-1");
const HUMAN = actorId("player");
const ZHOU = actorId("npc-zhoushen");
const TIE = actorId("npc-tiequan");

function stores(): { rosterStore: RosterStore; soulStore: SoulStore } {
  const souls = {
    [ZHOU]: createSoul(ZHOU, { name: "周慎", temperament: "谨慎" }),
    [TIE]: createSoul(TIE, { name: "铁拳·冈", temperament: "鲁莽" }),
  } as const;
  return {
    rosterStore: {
      get: () => [
        { actorId: HUMAN, kind: "human", approved: true },
        { actorId: ZHOU, kind: "ai", approved: true },
        { actorId: TIE, kind: "ai", approved: true },
      ],
      set() {},
      markApproved() {},
    },
    soulStore: {
      load: (id) => (souls as Record<string, ReturnType<typeof createSoul>>)[id],
      save() {},
    },
  };
}

function base(over: Partial<Parameters<typeof assembleTable>[0]> = {}) {
  return assembleTable({
    scene: SCENE,
    campaign: CAMP,
    ...stores(),
    makeSubstrate: () => ({ emit: async () => {} }),
    generate: async () => "……",
    ...over,
  });
}

describe("assembleTable — 牌桌装配 deep module", () => {
  test("装配出完整牌桌：referee + 独立 NPC + 真名带 system 的 DM prompt", () => {
    const table = base();
    expect(table.teammates.map((t) => t.personaCore.name)).toEqual(["周慎", "铁拳·冈"]);
    expect(table.degraded).toBe(false);
    // #46 live fix: the human seat's engine id IS the roster actorId (the
    // `/check` handler resolves the invoker to it) — never a made-up "player".
    expect(table.humanId).toBe(HUMAN);
    // The prompt carries the cast by REAL name (#58) and the scene id.
    expect(table.systemPrompt).toContain("周慎");
    expect(table.systemPrompt).toContain("铁拳·冈");
    expect(table.systemPrompt).toContain("chan-1");
    expect(table.systemPrompt).toContain("真人玩家");
  });

  test("修生产断环：DM call_check 后，NPC 被点名的 takeTurn 返回 roll（不再只会 speak/pass）", async () => {
    const table = base();
    await table.referee.callCheck(ZHOU, "侦查");
    const turn = await tableNpc(table, ZHOU).takeTurn({
      sceneId: SCENE,
      actorId: ZHOU,
      transcript: [],
    });
    expect(turn).toEqual({ kind: "roll" });
  });

  test("无 pending 时 NPC 正常走 generate（speak）", async () => {
    const table = base({ generate: async () => "我观察四周。" });
    const npc = tableNpc(table, ZHOU);
    const turn = await npc.takeTurn({ sceneId: SCENE, actorId: ZHOU, transcript: [] });
    expect(turn).toEqual({ kind: "speak", prose: "我观察四周。" });
  });

  test("每 NPC 独立 port（#51 绝不共脑）", () => {
    const table = base();
    expect(tableNpc(table, ZHOU)).not.toBe(tableNpc(table, TIE));
  });

  test("substrate 拿到 DM + 真人 + 队友的说话人；inbox 的等待信号接到 onAwaiting", async () => {
    let speakers: readonly Speaker[] = [];
    const waits: Array<string | undefined> = [];
    const table = base({
      makeSubstrate: (s) => {
        speakers = s;
        return { emit: async () => {} };
      },
      onAwaiting: (a) => waits.push(a),
    });
    expect(speakers.map((s) => [s.name, s.kind])).toEqual([
      ["地下城主", "dm"],
      ["玩家", "human"],
      ["周慎", "ai"],
      ["铁拳·冈", "ai"],
    ]);
    const pending = table.inbox.poll(HUMAN, SCENE);
    table.inbox.deliverTurn({ kind: "pass" });
    await pending;
    expect(waits).toEqual([HUMAN, undefined]);
  });

  test("等待信号附带该席位的待掷检定（页面据此出检定卡片）；没有待掷则不带", async () => {
    const waits: Array<[string | undefined, unknown]> = [];
    const table = base({ onAwaiting: (a, _scene, check) => void waits.push([a, check]) });
    const first = table.inbox.poll(HUMAN, SCENE);
    table.inbox.deliverTurn({ kind: "pass" });
    await first;
    await table.referee.callCheck(HUMAN, "感知", "13");
    const second = table.inbox.poll(HUMAN, SCENE);
    table.inbox.deliverTurn({ kind: "roll" });
    await second;
    expect(waits).toEqual([
      [HUMAN, undefined],
      [undefined, undefined],
      [HUMAN, { actor: HUMAN, skill: "感知", difficulty: "13" }],
      [undefined, undefined],
    ]);
  });

  test("#149 自动投掷：等到该玩家的检定就直接替他掷；没开的照样等他点；没有检定的等待不掷", async () => {
    const table = base({ autoRoll: (a) => a === HUMAN });
    const talk = table.inbox.poll(HUMAN, SCENE);
    await Promise.resolve();
    table.inbox.deliverTurn({ kind: "pass" });
    expect(await talk).toEqual({ kind: "pass" });
    await table.referee.callCheck(HUMAN, "感知", "13");
    expect(await table.inbox.poll(HUMAN, SCENE)).toEqual({ kind: "roll" });

    const manual = base({ autoRoll: () => false });
    await manual.referee.callCheck(HUMAN, "感知", "13");
    const waiting = manual.inbox.poll(HUMAN, SCENE);
    const settled = await Promise.race([
      waiting,
      new Promise((r) => setTimeout(() => r("still"), 20)),
    ]);
    expect(settled).toBe("still");
  });

  test("#140 机制村规：启用后 DM 多一个发放工具，掷骰结果停在玩家手里时等待信号带上选择", async () => {
    const resources = new MemoryResourceStore();
    resources.set(CAMP, { [HUMAN]: { "stashed-critical": 1 } });
    const waits: unknown[] = [];
    const table = base({
      houseRules: [
        {
          id: "stashed-critical",
          version: 1,
          label: "暂存的大成功",
          text: stashedCritical.text,
          mechanical: true,
        },
      ],
      resources,
      cards: new FakeCardStore({ [HUMAN]: { system: "coc7", skills: { 侦查: 60 } } }),
      dice: new FakeDice([
        { actorId: HUMAN, skill: "侦查", total: 70, success: false, tier: "fail", detail: "70" },
      ]),
      onAwaiting: (a, _scene, _check, choice) => void waits.push(a && choice),
    });
    expect(table.houseTools.map((t) => t.name)).toEqual(["grant_stashed_critical"]);
    expect(table.systemPrompt).toContain("grant_stashed_critical");
    // The tool targets the characters at this table, by their real names.
    expect(table.houseTools[0]!.run({ actor: ZHOU }).text).toContain("周慎");
    await table.referee.callCheck(HUMAN, "侦查");
    const beat = table.referee.nominate(SCENE, HUMAN);
    await new Promise((r) => setTimeout(r, 0));
    table.inbox.deliverTurn({ kind: "roll" }, HUMAN);
    await new Promise((r) => setTimeout(r, 0));
    table.inbox.deliverTurn({ kind: "choose", take: true }, HUMAN);
    expect(await beat).toMatchObject({ kind: "checked", success: true });
    expect(waits).toContainEqual({
      rule: "暂存的大成功",
      take: "用掉它：失败 → 成功",
      decline: "不用",
    });
    // No 机制村规 enabled: no tools, the default flow.
    expect(base({ resources }).houseTools).toEqual([]);
  });

  test("#46 检定环身份：真人席 id 从 roster 派生，显式 seat.id 可覆盖", async () => {
    const uid = actorId("701803840193691649"); // set-roster 登记的真实形态
    const table = base({
      rosterStore: {
        get: () => [
          { actorId: uid, kind: "human", approved: true },
          { actorId: ZHOU, kind: "ai", approved: true },
        ],
        set() {},
        markApproved() {},
      },
    });
    // 引擎席位 = roster actorId → DM 的 call_check 与 /check handler 查的是同一个 id。
    expect(table.humanId).toBe(uid);
    await table.referee.callCheck(uid, "调查", "12");
    expect(table.referee.pendingCheckFor(uid)).toBeDefined();
    expect(table.systemPrompt).toContain(uid);

    const overridden = base({ humanSeat: { id: actorId("custom-id") } });
    expect(overridden.humanId).toBe(actorId("custom-id"));
  });

  test('humanSeat:"none" 的全 AI 诊断桌：真人不在场（点名真人被拒）、prompt 无真人席', async () => {
    const table = base({ humanSeat: "none" });
    expect(table.humanId).toBeUndefined();
    expect(table.systemPrompt).not.toContain("真人玩家");
    const r = await table.referee.nominate(SCENE, HUMAN);
    expect(r.kind).toBe("rejected");
  });

  test("trace sink 提供时，NPC 的 generate 拿到 onMessage tap；不提供则拿不到", async () => {
    const taps: Array<unknown> = [];
    const events: TraceEvent[] = [];
    const traced = base({
      traceSink: { record: (e) => events.push(e) },
      runId: "t1",
      generate: async (_p, onMessage) => {
        taps.push(onMessage);
        return "x";
      },
    });
    await tableNpc(traced, ZHOU).takeTurn({ sceneId: SCENE, actorId: ZHOU, transcript: [] });
    expect(typeof taps[0]).toBe("function");
    expect(typeof traced.observe).toBe("function");

    const bare = base({
      generate: async (_p, onMessage) => {
        taps.push(onMessage);
        return "x";
      },
    });
    await tableNpc(bare, ZHOU).takeTurn({ sceneId: SCENE, actorId: ZHOU, transcript: [] });
    expect(taps[1]).toBeUndefined();
    expect(bare.observe).toBeUndefined();
  });

  test("#57 协商内核已接：队友 prose 点到另一队友真名 → 下轮注入定向指令", async () => {
    const prompts: string[] = [];
    let zhouLine = "铁拳·冈，你盯着门，我来看这封信。";
    const table = base({
      generate: async (req) => {
        const p = `${req.system}\n${req.prompt}`;
        prompts.push(p);
        return p.includes("铁拳·冈") && prompts.length > 1 ? "好。" : zhouLine;
      },
    });
    await table.referee.nominate(SCENE, ZHOU); // 周慎发言，点到铁拳·冈
    zhouLine = "……";
    await table.referee.nominate(SCENE, TIE); // 轮到铁拳：注入应进它的 prompt
    const tiePrompt = prompts[prompts.length - 1]!;
    expect(tiePrompt).toContain("对你说");
    expect(tiePrompt).toContain("你盯着门");
  });

  test("空 roster：degraded 且 AIDM 可独自开场", () => {
    const table = base({
      rosterStore: { get: () => [], set() {}, markApproved() {} },
    });
    expect(table.degraded).toBe(true);
    expect(table.teammates).toEqual([]);
    expect(table.systemPrompt).toContain("独自开场");
  });
});

/** Resolve a teammate's NpcPort off the assembled table's seam. */
function tableNpc(table: ReturnType<typeof assembleTable>, actor: ReturnType<typeof actorId>) {
  const npc = table.npcFor(actor);
  if (!npc) throw new Error(`no NpcPort for ${actor}`);
  return npc;
}

describe("#152 做梦接到牌桌上 (ADR-0023)", () => {
  test("a teammate dreams what it witnessed; its next turn carries the recollection and only what came after", async () => {
    const prompts: { system: string; prompt: string }[] = [];
    const dreamer: Dreamer = {
      dream: async (input) => ({
        entries: [
          {
            kind: "memory",
            text: `我记得：${input.lines[0]!.prose}`,
            cites: [input.lines[0]!.seq],
          },
        ],
      }),
    };
    const recollections = new MemoryRecollectionStore();
    const table = base({
      recollections,
      dreamer,
      generate: async (req) => {
        prompts.push(req);
        return "（点头）";
      },
    });
    await table.referee.narrate(SCENE, "雨夜，码头上漂着一具尸体。");

    const outcomes = await table.dreams!.dreamAll();
    expect(outcomes.find((o) => o.actor === ZHOU)).toMatchObject({ kind: "dreamt" });
    expect(recollections.load(CAMP, ZHOU)?.entries[0]?.text).toBe(
      "我记得：雨夜，码头上漂着一具尸体。",
    );

    await table.referee.narrate(SCENE, "天亮了。");
    await table.referee.nominate(SCENE, ZHOU);
    const last = prompts.at(-1)!;
    expect(last.system).toContain("- 我记得：雨夜，码头上漂着一具尸体。");
    expect(last.prompt).toContain("天亮了。");
    expect(last.prompt).not.toContain("码头上漂着");
  });

  test("without a store or a dreamer, the table has no dreams", () => {
    expect(base().dreams).toBeUndefined();
    expect(base({ recollections: new MemoryRecollectionStore() }).dreams).toBeUndefined();
  });
});

describe("#153 自动做梦接到牌桌上", () => {
  test("a quiet table dreams on its own; stopDreaming cancels the wait", async () => {
    const waits: { ms: number; fire: () => void; cancelled: boolean }[] = [];
    const clock = {
      now: () => 0,
      delay: (ms: number) => {
        let fire: () => void = () => {};
        const promise = new Promise<void>((r) => (fire = r));
        const w = { ms, fire, cancelled: false };
        waits.push(w);
        return { promise, cancel: () => void (w.cancelled = true) };
      },
    };
    const recollections = new MemoryRecollectionStore();
    const table = base({
      recollections,
      dreamer: {
        dream: async (input) => ({
          entries: [{ kind: "memory", text: "记下了。", cites: input.lines.map((l) => l.seq) }],
        }),
      },
      autoDream: { idleMs: 1000, hardCap: 1000 },
      clock,
    });

    await table.referee.narrate(SCENE, "雨夜。");
    expect(waits.at(-1)!.ms).toBe(1000);
    for (const w of waits.filter((w) => !w.cancelled)) w.fire();
    await new Promise((r) => setTimeout(r, 0));
    expect(recollections.load(CAMP, ZHOU)?.cursor).toBe(1);

    await table.referee.narrate(SCENE, "天亮了。");
    table.stopDreaming();
    expect(waits.at(-1)!.cancelled).toBe(true);
  });
});

describe("#156 a teammate's persona is read fresh, relationships and all", () => {
  test("a change to its soul reaches its next turn", async () => {
    const souls = new Map([[ZHOU, createSoul(ZHOU, { name: "周慎", temperament: "谨慎" })]]);
    const prompts: string[] = [];
    const table = base({
      soulStore: { load: (id) => souls.get(id), save: (s) => void souls.set(s.id, s) },
      rosterStore: {
        get: () => [{ actorId: ZHOU, kind: "ai", approved: true }],
        set() {},
        markApproved() {},
      },
      generate: async (req) => {
        prompts.push(req.system);
        return "（点头）";
      },
    });
    const z = souls.get(ZHOU)!;
    souls.set(ZHOU, {
      ...z,
      personaCore: { ...z.personaCore, relationships: { 赵铁: "欠他一条命" } },
    });
    await table.referee.nominate(SCENE, ZHOU);
    expect(prompts.at(-1)).toContain("赵铁：欠他一条命");
  });
});

describe("#157 体力 on a CoC table", () => {
  test("the table's referee keeps HP from the cards and reports deaths", () => {
    const dead: string[] = [];
    const cards = new FakeCardStore({
      [ZHOU]: { system: "coc7", skills: {}, attributes: { 体质: 50, 体型: 50 } },
    });
    const table = base({ cards, system: "coc7", onDeath: (a) => void dead.push(a) });
    expect(table.referee.vitalsOf(ZHOU)).toEqual({ hp: 10, max: 10, status: "ok" });
    table.referee.damage(ZHOU, 11);
    expect(dead).toEqual([ZHOU]);
  });

  test("without cards there is nothing to keep", () => {
    expect(base({ system: "coc7" }).referee.vitalsOf(ZHOU)).toBeUndefined();
  });
});

describe("#158 a teammate's death seals its recollection", () => {
  test("the engine's death → a last dream → sealed", async () => {
    const recollections = new MemoryRecollectionStore();
    const cards = new FakeCardStore({
      [ZHOU]: { system: "coc7", skills: {}, attributes: { 体质: 50, 体型: 50 } },
    });
    const table = base({
      cards,
      system: "coc7",
      recollections,
      dreamer: {
        dream: async (input) => ({
          entries: [{ kind: "memory", text: "最后的事。", cites: input.lines.map((l) => l.seq) }],
        }),
      },
    });
    await table.referee.narrate(SCENE, "刀光一闪。");
    table.referee.damage(ZHOU, 11);
    await new Promise((r) => setTimeout(r, 0));
    expect(recollections.load(CAMP, ZHOU)).toMatchObject({
      entries: [{ text: "最后的事。" }],
      sealed: { at: 1 },
    });
  });
});
