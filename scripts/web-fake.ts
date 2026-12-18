/**
 * web-fake.ts — the Web substrate driven by a scripted echo DM (no LLM).
 *
 * The e2e smoke's backend, and a zero-credential way to click around the page:
 *
 *   vp build && node --import vite-plus/register scripts/web-fake.ts
 *   open http://127.0.0.1:8787/c/demo/s/main
 *
 * Real wiring (PushInbox → waiting events, WebSubstrate → SSE, server → inbox,
 * check/roll commands → roll turns); only the DM is fake: it opens, answers each
 * turn, and calls a 侦查 check after every action (a fixed "roll" of 42). The
 * lobby's fake writing assistant "writes" book s1 on the first thing you say
 * and sends the page to its success page (ADR-0020 #137);
 * 开卡 opens a CoC7 card room (#84): the real staged builder and dice buttons,
 * with a fake assistant that names the persona after what you say and, once
 * the characteristics are chosen, writes a fixed 记者 skill allocation. The
 * home page's 「开一张卡」 opens the same kind of room in the (in-memory) card
 * vault (ADR-0016). The 村规 page (ADR-0022 #146) runs on the real actions
 * over an in-memory store holding one public rule of someone else's; the demo
 * campaign has it enabled, and 「用这本开团」 on the shelf (with the 村规
 * ticked there, #147) opens a fresh campaign, `fresh`, whose 村规 its owner
 * can still change — the demo's lock once it has opened. The demo also has
 * the 机制村规 「暂存的大成功」 (#140) and the player holds one: saying 「翻找」
 * calls a 图书馆使用 check whose fixed miss (70/60) waits on 「用掉它」 / 「不用」,
 * through the real rule and resource store.
 */
import { fileURLToPath } from "node:url";
import { actorId, campaignId, sceneId } from "../src/domain/ids.js";
import { SceneHub, WebSubstrate, roomOf, type Speaker } from "../src/adapters/web/scene-hub.js";
import { startWebServer } from "../src/adapters/web/server.js";
import { vaultCardView } from "../src/adapters/web/card-view.js";
import { checkView } from "../src/adapters/web/check-view.js";
import { LOBBY } from "../src/adapters/web/protocol.js";
import { RULE_SYSTEMS, ruleSystem } from "../src/rules/index.js";

import { PushInbox } from "../src/runtime/push-inbox.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
} from "../src/runtime/card-creation-session.js";
import { createChargenDiceHandler } from "../src/runtime/commands/chargen-dice-handler.js";
import {
  createNewCardHandler,
  createSaveCardHandler,
  createVaultOnPass,
} from "../src/runtime/commands/vault-card-handlers.js";
import {
  MemoryCardVault,
  MemoryHouseRuleStore,
  MemoryResourceStore,
} from "../src/adapters/store/memory.js";
import { createHouseMechanics, resourcesView } from "../src/runtime/house-mechanics.js";
import type { OfferView, ThrownDice } from "../src/adapters/web/protocol.js";
import { createHouseRules, parseRuleIds } from "../src/runtime/house-rules.js";
import type { CampaignHouseRule } from "../src/domain/campaign.js";
import { houseRulesApi } from "../src/adapters/web/house-rule-view.js";
import { createSeatCardHandler } from "../src/runtime/commands/seat-card-handler.js";
import { RULES_LOCKED } from "../src/runtime/commands/set-house-rules-handler.js";
import { VAULT } from "../src/adapters/web/protocol.js";
import { SCENARIO } from "../test/fixtures/scenario.js";

const camp = campaignId("demo");
const scene = sceneId("main");
const human: Speaker = { actorId: actorId("player"), name: "玩家", kind: "human" };
const dm: Speaker = { actorId: actorId("aidm"), name: "地下城主", kind: "dm" };

const hub = new SceneHub();
const zhao: Speaker = { actorId: actorId("ai:老赵"), name: "老赵", kind: "ai" };
const substrate = new WebSubstrate(hub, camp, [dm, human, zhao]);
const cardScene = sceneId("card-player");
const cardRoom = roomOf(camp, cardScene);
const cardHelper: Speaker = {
  actorId: actorId("card-assistant"),
  name: "开卡向导",
  kind: "system",
};
const verifier: Speaker = { actorId: actorId("verifier"), name: "审卡官", kind: "system" };
const roster: Array<{ actorId: string; name: string; kind: "human" | "ai"; approved: boolean }> = [
  { actorId: "player", name: "玩家", kind: "human", approved: false },
  { actorId: "ai:老赵", name: "老赵", kind: "ai", approved: true },
];
const cardSessions = new CardCreationSessionTable((room, drafts) =>
  hub.publish(room, { kind: "draft", drafts }),
);
/** Dice that land the same every run, so the e2e can read them. */
const seededRng = () => {
  let i = 0;
  return () => ((i++ * 7) % 6) / 6 + 0.01;
};
const cardSay = (prose: string, room: string = cardRoom) =>
  hub.publish(room, { kind: "post", speaker: cardHelper, prose });
/** The room the command in flight came from (its replies go there). */
let cmdRoom = cardRoom;
const chargenDice = createChargenDiceHandler({
  sessionTable: cardSessions,
  post: async (room, prose) =>
    void hub.publish(room, {
      kind: "post",
      speaker: { actorId: actorId("system:骰子"), name: "骰子", kind: "system" },
      prose,
    }),
  reply: async (prose) => void cardSay(prose, cmdRoom),
});
const vault = new MemoryCardVault();
let vaultRooms = 0;
const newCard = createNewCardHandler({
  sessionTable: cardSessions,
  newRoom: () => roomOf(VAULT.campaign, `card-v${++vaultRooms}`),
  goto: (room) =>
    void hub.publish(cmdRoom, {
      kind: "goto",
      campaign: VAULT.campaign,
      scene: room.slice(room.indexOf("/") + 1),
    }),
  rng: seededRng(),
  startAssistant: () => () => {},
  post: async (room, prose) => void cardSay(prose, room),
  reply: async (prose) => void cardSay(prose, cmdRoom),
});
const seatCard = createSeatCardHandler({
  sessionTable: cardSessions,
  vault,
  createThread: async () => {
    hub.publish(roomOf(camp, scene), { kind: "goto", campaign: camp, scene: cardScene });
    return cardRoom;
  },
  resolveActor: () => human.actorId,
  resolveCampaign: () => camp,
  systemFor: () => "coc7",
  startAssistant: () => () => {},
  postOnboarding: async (room, prose) => void cardSay(prose, room),
  reply: async (prose) => void system(prose),
});
const vaultOnPass = createVaultOnPass({
  sessionFor: (room) => cardSessions.get(room),
  vault,
  newId: () => `c${vault.list().length + 1}`,
  now: () => new Date(),
  systemFor: () => "coc7",
  campaignOf: () => camp,
});
const saveCard = createSaveCardHandler({
  sessionTable: cardSessions,
  vault,
  newId: () => `c${vault.list().length + 1}`,
  now: () => new Date(),
  closeAssistant: () => {},
  goHome: (room) => void hub.publish(room, { kind: "goto", ...LOBBY }),
  reply: async (prose) => void cardSay(prose, cmdRoom),
});
// ADR-0022 #146 — someone else's public rule, on everyone's 村规 page.
const houseRuleStore = new MemoryHouseRuleStore();
houseRuleStore.add(
  {
    id: "hr-sample",
    label: "理智检定失败要描述幻觉",
    systems: ["coc7"],
    ownerId: "keeper",
    visibility: "public",
    createdAt: "2026-12-17T00:00:00.000Z",
  },
  { text: { dm: "调查员理智检定失败时，用一两句话描述他看见或听见的幻觉。" } },
);
let houseRuleIds = 0;
const houseRules = createHouseRules({
  store: houseRuleStore,
  newId: () => `hr-${++houseRuleIds}`,
  now: () => new Date(),
});
// #147 — the 村规 each fake campaign enabled (copies, as a real one keeps them);
// #140 — the demo has 「暂存的大成功」 too, and the player holds one.
const demoRules = houseRules.enable("player", "coc7", ["hr-sample", "stashed-critical"]);
if (!demoRules.ok) throw new Error(demoRules.reason);
const enabled: Record<string, readonly CampaignHouseRule[]> = { [camp]: demoRules.rules };
const resources = new MemoryResourceStore();
resources.set(camp, { player: { "stashed-critical": 1 } });
const mechanics = createHouseMechanics({
  campaign: camp,
  system: "coc7",
  houseRules: enabled[camp],
  resources,
  // The player's card, as far as the fake's one offered roll reads it.
  sheetOf: () => ({ system: "coc7", skills: { 图书馆使用: 60 } }),
  nameOf: (a) => roster.find((e) => e.actorId === a)?.name,
});
/** The roll the fake's 图书馆使用 check always lands: a miss that one step lifts. */
const LIBRARY_ROLL = {
  actorId: human.actorId,
  skill: "图书馆使用",
  total: 70,
  success: false,
  tier: "fail",
  detail: "CC<=60 → 70 → 失败（图书馆使用，假骰）",
};
/** #140 — the choice the player's roll waits on, while it does. */
let offer: OfferView | undefined;
const ruleViews = (c: string) =>
  (enabled[c] ?? []).map((r) => ({ id: r.id, label: r.label, version: r.version }));
/** #159 — the player's own AI teammates, as the server sorts them. */
const FAKE_AIS = [
  {
    id: "ai-bai",
    name: "白秋",
    occupation: "医生",
    last: { title: "鬼屋", at: new Date(Date.now() - 3 * 86_400_000).toISOString() },
  },
  { id: "ai-alice", name: "Alice", occupation: "记者" },
];
/** The campaign 「用这本开团」 opens (again, fresh, every time). */
const fresh = campaignId("fresh");
let started = false;
let paused = false;
// The check the fake DM called (#145: a 逼问 is one that needs criticals in a row).
let pending: { skill: string; difficulty?: string; expr?: string } | undefined;
const inbox = new PushInbox((a) =>
  hub.publish(roomOf(camp, scene), {
    kind: "waiting",
    actors: a === undefined ? [] : [a],
    ...(a !== undefined &&
      pending !== undefined && { check: checkView("coc7", { actor: a, ...pending }) }),
    ...(a !== undefined && offer !== undefined && { offer }),
  }),
);
const system = (prose: string, dice?: ThrownDice) =>
  hub.publish(roomOf(camp, scene), {
    kind: "post",
    speaker: { actorId: actorId("system:骰子"), name: "骰子", kind: "system" },
    prose,
    ...(dice && { dice }),
  });
/** #149 — the fake's free roll always lands 3 + 4 on two six-siders. */
const FREE_DICE: ThrownDice = [
  [
    { sides: 6, face: "3" },
    { sides: 6, face: "4" },
  ],
];

const server = await startWebServer(
  {
    hub,
    humanFor: () => human,
    onInbound: (route, turn) => {
      if (route.campaign === LOBBY.campaign) {
        const lobby = roomOf(LOBBY.campaign, route.scene);
        const writer: Speaker = { actorId: actorId("writer"), name: "写本助手", kind: "system" };
        hub.publish(lobby, {
          kind: "post",
          speaker: writer,
          prose: "（假写本助手）《雾港账本》写好了。",
        });
        hub.publish(lobby, { kind: "open", path: "/written/s1" });
        return;
      }
      if (route.scene.startsWith("card-")) {
        const room = roomOf(route.campaign, route.scene);
        const session = cardSessions.get(room);
        if (turn.kind !== "prose" || !session) return;
        const name = turn.text.slice(0, 4);
        // The fake assistant calls the builder's own tools, as the real one does.
        const call = (tool: string, args: Record<string, unknown>) =>
          session.chargen.actions.find((a) => a.name === tool)?.run(args);
        call("draft_persona", {
          name,
          background: "报馆跑社会版的记者。",
          temperament: "沉默",
          goals: ["找到弟弟"],
          voice: "话少。",
        });
        if (!session.chargen.missing().includes("属性"))
          call("allocate_skills", {
            occupation: "记者",
            occupationSkills: { 侦查: 35 },
            interestSkills: {},
          });
        session.changed();
        // Markdown, as the real assistant writes it — CJK-edged bold and a table.
        cardSay(`草稿已落：**「${name}」**记者。\n\n| 技能 | 最终 |\n|--|--|\n| 侦查 | 60 |`, room);
        return;
      }
      inbox.deliverTurn(turn.kind === "pass" ? turn : { kind: "prose", prose: turn.text });
    },
    listSystems: () =>
      RULE_SYSTEMS.map((s) => ({
        id: s.id,
        label: s.label,
        shortLabel: s.shortLabel,
        vault: s.capabilities.vault,
      })),
    listCampaigns: () => [
      { id: camp, title: "雾中矿坑" },
      ...(enabled[fresh] ? [{ id: fresh, title: "雾港账本" }] : []),
    ],
    // #116 — a scene the player is not in, to see the page refuse it.
    canSee: (route) => route.scene !== "locked",
    // #137 — one book that failed to be written, to retry from the shelf.
    listWriting: () => [
      {
        id: "j1",
        premise: "灯塔守夜人的日记",
        systemLabel: "CoC7",
        mode: "full" as const,
        since: "2026-12-17T00:00:00.000Z",
        state: "failed" as const,
        reason: "没能写出通过校验的模组。",
      },
    ],
    // ADR-0020 #136 — the shelf: one book; 「用这本开团」 lands on a fresh campaign.
    listShelf: () => [
      {
        id: "s1",
        title: "雾港账本",
        premise: "会计失踪，账本上全是不该有的名字",
        system: "coc7",
        systemLabel: "CoC7",
        version: 2,
        updatedAt: "2026-12-17T00:00:00.000Z",
        visibility: "private" as const,
        mine: true,
        // #148 — it recommends the sample 村规 (the real visibility / system check).
        houseRules: houseRules
          .recommended("player", "coc7", ["hr-sample"])
          .map((r) => ({ id: r.id, label: r.label })),
      },
    ],
    // #159 — the player's own AI teammates (one came through 《鬼屋》 3 days ago).
    aiTeammates: (c) =>
      c === camp ? FAKE_AIS.filter((t) => !roster.some((e) => e.actorId === t.id)) : undefined,
    // #155 — what 老赵 remembers (the demo's owner may look).
    memoriesView: (c) =>
      c === camp
        ? [
            {
              actorId: "ai:老赵",
              name: "老赵",
              entries: [
                {
                  kind: "belief" as const,
                  text: "管家那晚不在家。",
                  source: "码头老板说的",
                  confidence: "五成",
                  cites: [{ seq: 3, speaker: "地下城主", prose: "码头老板说管家那晚不在家。" }],
                },
              ],
            },
          ]
        : undefined,
    // #100 — the demo owner chose spoilers: the fixture scenario, one clue found.
    scenarioView: (c) =>
      c === camp
        ? {
            scenario: SCENARIO,
            ledger: { discovered: ["c1"], lost: ["dock"] },
            report: {
              stages: [
                { label: "真相与反派", seconds: 600 },
                { label: "主编统稿", seconds: 300 },
              ],
              notes: ["真相评审没有给出选择，默认用了第 1 稿。"],
              review: "1. 管家是独木桥：杀了他，结论 r1 就断了。",
              audit: "无矛盾",
            },
          }
        : undefined,
    listCards: () => vault.list().map(vaultCardView),
    houseRules: houseRulesApi(houseRules),
    campaignState: (c) =>
      c === camp
        ? {
            id: camp,
            title: "雾中矿坑",
            system: "coc7",
            prep: { state: "ready" as const, title: "雾港账本", from: "s1", version: 1 },
            spoiler: true,
            isOwner: true,
            seated: true,
            started,
            paused,
            scenes: ["main", "cellar"],
            // #157 — once open, the engine keeps 体力: 老赵 took a bad hit.
            roster: started
              ? roster.map((e) =>
                  e.actorId === "ai:老赵"
                    ? { ...e, vitals: { hp: 4, max: 12, status: "重伤" } }
                    : e,
                )
              : roster,
            exceptions: [],
            houseRules: ruleViews(camp),
            rulesLocked: started,
            resources: resourcesView(enabled[camp], resources.get(camp), roster),
          }
        : c === fresh && enabled[fresh]
          ? {
              id: fresh,
              title: "雾港账本",
              system: "coc7",
              prep: { state: "ready" as const, title: "雾港账本", from: "s1", version: 2 },
              spoiler: false,
              isOwner: true,
              seated: true,
              started: false,
              paused: false,
              scenes: ["main"],
              roster: [
                { actorId: "player", name: "玩家", kind: "human" as const, approved: false },
              ],
              exceptions: [],
              houseRules: ruleViews(fresh),
              rulesLocked: false,
            }
          : undefined,
    onCommand: async (route, cmd) => {
      cmdRoom = roomOf(route.campaign, route.scene);
      const event = {
        name: cmd.name,
        options: cmd.options ?? {},
        invokerId: "player",
        channelId: cmdRoom,
        threadId: cmdRoom,
      };
      if (cmd.name === "new-card") return newCard(event);
      // #147 — the real checks (visible to the opener, the book's system), copied in.
      if (cmd.name === "open-campaign" || cmd.name === "set-house-rules") {
        const picked = houseRules.enable("player", "coc7", parseRuleIds(cmd.options["houseRules"]));
        const say = (prose: string) =>
          void hub.publish(cmdRoom, {
            kind: "post",
            speaker: { actorId: actorId("system:系统"), name: "系统", kind: "system" },
            prose,
          });
        if (cmd.name === "set-house-rules" && route.campaign === camp && started)
          return say(RULES_LOCKED);
        if (!picked.ok) return say(picked.reason);
        const target = cmd.name === "open-campaign" ? fresh : route.campaign;
        enabled[target] = picked.rules;
        if (cmd.name === "open-campaign")
          hub.publish(cmdRoom, { kind: "goto", campaign: fresh, scene });
        return;
      }
      if (cmd.name === "save-card") return saveCard(event);
      if (cmd.name === "seat-card") return seatCard(event);
      if (cmd.name === "create-character-card") {
        hub.publish(roomOf(camp, scene), { kind: "goto", campaign: camp, scene: cardScene });
        const session = new CardCreationSession({
          threadId: cardRoom,
          actorId: human.actorId,
          campaignId: camp,
          system: "coc7",
          deliver: () => {},
          chargen: ruleSystem("coc7").chargen!.create(seededRng(), "player"),
        });
        cardSessions.bind(session);
        session.changed();
        cardSay("在这聊你的角色。");
        return;
      }
      if (cmd.name === "chargen") {
        await chargenDice(event);
        return;
      }
      if (cmd.name === "verify-card") {
        const done = cardSessions.get(cardRoom)?.finish();
        if (done?.ok) vaultOnPass(event, done.card);
        hub.publish(cardRoom, { kind: "post", speaker: verifier, prose: "✅ 审卡通过。" });
        roster[0]!.approved = true;
        return;
      }
      if (cmd.name === "pause") {
        paused = true;
        system("⏸ 本场已暂停——今晚到此为止，随时回来继续。");
        return;
      }
      // #159 — bring back one of the player's AI teammates (no review in the fake).
      if (cmd.name === "add-ai-seat" && cmd.options["card"]) {
        const t = FAKE_AIS.find((a) => a.id === cmd.options["card"]);
        if (t) roster.push({ actorId: t.id, name: t.name, kind: "ai", approved: true });
        return;
      }
      if (cmd.name === "start-game") {
        if (roster.some((e) => !e.approved)) system("还差这些席位过审，暂不能开场：玩家");
        else started = true;
        return;
      }
      if (cmd.name === "close-card") {
        hub.publish(
          cmdRoom,
          route.campaign === VAULT.campaign
            ? { kind: "goto", ...LOBBY }
            : { kind: "goto", campaign: camp, scene },
        );
        return;
      }
      if (cmd.name === "check") {
        // #140 — the roll waits on the player's choice: `use` answers it.
        if (offer !== undefined) {
          inbox.deliverTurn({ kind: "choose", take: cmd.options["use"] === "yes" });
          return;
        }
        if (pending === undefined) {
          system("你当前没有待掷的检定。");
          return;
        }
        const modifier = cmd.options["modifier"];
        inbox.deliverTurn({ kind: "roll", ...(modifier && { modifier }) });
      } else if (cmd.name === "roll")
        system(`${cmd.options["expr"] ?? "?"} → 7（假骰）`, FREE_DICE);
    },
    staticDir: fileURLToPath(new URL("../web/dist", import.meta.url)),
  },
  Number(process.env.WEB_PORT ?? 8787),
  process.env.HOST?.trim() || "127.0.0.1",
);
console.log(`[web-fake] ${server.url}/c/demo/s/main`);

const say = (prose: string) => substrate.emit({ sceneId: scene, actorId: dm.actorId, prose });

// A second scene with its own record (the scene list / switching e2e).
await substrate.emit({
  sceneId: sceneId("cellar"),
  actorId: dm.actorId,
  prose: "（假 DM）地窖里只有滴水声。",
});
await say("（假 DM）雾从矿坑口漫出来，你们的火把只照得见三步远。你打算怎么做？");
for (;;) {
  const turn = await inbox.poll(human.actorId, scene);
  if (turn?.kind === "prose" && turn.prose.includes("炸")) {
    // A runner failure, surfaced the way main.ts reports one.
    hub.publish(roomOf(camp, scene), { kind: "error", message: "aidm 出错：假 DM 故意炸了" });
  } else if (turn?.kind === "prose" && turn.prose.includes("老赵")) {
    // A mention: the named teammate answers first (the #57 mention semantics).
    await substrate.emit({ sceneId: scene, actorId: zhao.actorId, prose: "老赵：我在，看见了。" });
  } else if (turn?.kind === "prose" && turn.prose.includes("逼问")) {
    await say(`（假 DM）你说「${turn.prose}」。你手里一条证据都没有——硬逼他开口。`);
    pending = { skill: "说服", difficulty: "critical:3" };
  } else if (turn?.kind === "prose" && turn.prose.includes("尸体")) {
    // #150 — plain dice the DM asks for: not a check, a 理智损失.
    await say(`（假 DM）你说「${turn.prose}」。那张脸已经不像人了——掷理智损失。`);
    pending = { skill: "理智损失", expr: "1D4" };
  } else if (turn?.kind === "prose" && turn.prose.includes("翻找")) {
    await say(`（假 DM）你说「${turn.prose}」。旧报纸堆成了山——掷一次图书馆使用。`);
    pending = { skill: "图书馆使用" };
  } else if (turn?.kind === "prose") {
    await say(`（假 DM）你说「${turn.prose}」。黑暗里有什么动了一下——掷一次侦查。`);
    pending = { skill: "侦查" };
  } else if (turn?.kind === "roll" && pending?.expr !== undefined) {
    await substrate.emit({
      sceneId: scene,
      actorId: human.actorId,
      prose: `${pending.skill}：(1D4) ＞ 3（假骰）`,
      dice: [[{ sides: 4, face: "3" }]],
    });
    pending = undefined;
    await say("（假 DM）你扣掉 3 点理智，手一直在抖。");
  } else if (turn?.kind === "roll" && pending?.difficulty !== undefined) {
    await substrate.emit({
      sceneId: scene,
      actorId: human.actorId,
      prose: `${pending.skill} ×3 → 1 / 42 → 失败（假骰，需要连续 3 次大成功，第 2 次没掷出）`,
    });
    pending = undefined;
    await say("（假 DM）他咬紧了牙关，一个字也没说。");
  } else if (turn?.kind === "roll" && pending?.skill === "图书馆使用") {
    // #140 — the real 村规 at work: the player holds a 暂存的大成功, so the
    // miss waits on them; only their choice goes on to the (fake) DM.
    pending = undefined;
    let result = LIBRARY_ROLL;
    await substrate.emit({ sceneId: scene, actorId: human.actorId, prose: result.detail });
    const choice = mechanics?.afterRoll(
      human.actorId,
      { actorId: human.actorId, skill: result.skill },
      result,
    );
    if (choice) {
      offer = { rule: choice.rule, take: choice.take, decline: choice.decline };
      let answer = await inbox.poll(human.actorId, scene);
      while (answer?.kind === "roll") answer = await inbox.poll(human.actorId, scene);
      offer = undefined;
      if (answer?.kind === "choose" && answer.take) {
        choice.commit();
        result = { ...LIBRARY_ROLL, ...choice.result };
        await substrate.emit({ sceneId: scene, actorId: human.actorId, prose: choice.note });
      }
    }
    await say(
      result.success
        ? "（假 DM）你在旧报纸堆里找到了那篇报道。"
        : "（假 DM）你翻了一下午，一无所获。",
    );
  } else if (turn?.kind === "roll" && pending !== undefined) {
    const declared = ruleSystem("coc7").checks.modifiers.find((m) => m.id === turn.modifier);
    const how = declared ? `，${declared.label}` : "";
    // #149 — the dice the page tumbles: a bonus die adds a tens die, not kept.
    const tens = { sides: 10, face: "40" };
    await substrate.emit({
      sceneId: scene,
      actorId: human.actorId,
      prose: `${pending.skill} 42/60 → 成功（假骰${how}）`,
      dice: [
        declared
          ? [tens, { sides: 10, face: "60", dropped: true }, { sides: 10, face: "2" }]
          : [tens, { sides: 10, face: "2" }],
      ],
    });
    pending = undefined;
    await say("（假 DM）你看清了：是一只受惊的野猫。");
  } else if (turn?.kind === "pass") await say("（假 DM）你选择了观望。雾更浓了。");
}
