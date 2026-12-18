/**
 * live-carry.ts — #159 live check: an AI teammate carries one campaign into
 * the next. The DM's lines are scripted; the teammate's turns and dreams are
 * the real model; the write-back and the bringing-back are the production
 * functions (writeBackCampaign; the seed main.ts does).
 *
 *   1. 《雾港账本》: 周慎 is saved by 赵铁, a dockside lie is told, the campaign
 *      ends (救下会计) → the ending dream → written back onto his AI card.
 *   2. 《潮夜奏鸣曲》: he is brought back from the card; 赵铁 asks him about
 *      雾港. What to look for: he remembers the old campaign as his own — the
 *      bond, the ending — without the new campaign's record holding any of it.
 *
 *   node --env-file=.env --import vite-plus/register scripts/live-carry.ts
 */
import { actorId as A, campaignId, sceneId as S } from "../src/domain/ids.js";
import { createSoul } from "../src/domain/soul.js";
import { Referee } from "../src/engine/referee.js";
import { mapRoster } from "../src/engine/roster.js";
import { AgentNpc } from "../src/adapters/agent-sdk/agent-npc.js";
import { agentDreamer } from "../src/adapters/agent-sdk/dream-agent.js";
import { npcGenerate, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";
import type { NpcRequest } from "../src/adapters/agent-sdk/npc-prompt.js";
import { MemoryCardVault, MemoryRecollectionStore } from "../src/adapters/store/memory.js";
import { makeDreams } from "../src/runtime/dreaming.js";
import { buildNpcPersona } from "../src/runtime/aidm-cast.js";
import { writeBackCampaign } from "../src/runtime/ai-cards.js";
import type { Soul } from "../src/domain/soul.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const aidm = A("aidm");
const zhou = A("ai-zhou");
const names: Record<string, string> = { aidm: "地下城主", "ai-zhou": "周慎", "ai-zhao": "赵铁" };
const nameOf = (id: string) => names[id] ?? id;
const vault = new MemoryCardVault();
const recollections = new MemoryRecollectionStore();

let soul: Soul = createSoul(zhou, {
  name: "周慎",
  temperament: "谨慎、话少，不轻信人",
  goals: ["弄清真相"],
  relationships: { 赵铁: "搭档，脾气冲，信不太过" },
  background: "三十出头的外科医生，1920 年代上海。",
});
vault.save({
  id: zhou,
  kind: "ai",
  system: "coc7",
  createdAt: new Date().toISOString(),
  origin: "wugang",
  soul,
  sheet: { system: "coc7", occupation: "医生", skills: { 医学: 70 } },
});

let last: NpcRequest | undefined;
function table(campaign: ReturnType<typeof campaignId>) {
  const npc = {
    takeTurn: (ctx: Parameters<AgentNpc["takeTurn"]>[0]) =>
      new AgentNpc({
        persona: buildNpcPersona(soul),
        system: "coc7",
        nameOf,
        generate: async (req) => {
          last = req;
          return npcGenerate(req);
        },
      }).takeTurn(ctx),
  };
  const referee = new Referee({
    aidmId: aidm,
    substrate: { emit: async (p) => console.log(`  ${nameOf(p.actorId)}：${p.prose}`) },
    roster: mapRoster({ [zhou]: "ai" }),
    presentActors: [zhou],
    npcFor: (a) => (a === zhou ? npc : undefined),
    recollectionOf: (a) => recollections.load(campaign, a),
  });
  const dreams = makeDreams({
    campaign,
    record: referee,
    store: recollections,
    dreamer: agentDreamer({ timeoutMs: 5 * 60_000 }),
    nameOf,
    cast: () => [
      {
        actor: zhou,
        name: "周慎",
        kind: "investigator",
        persona: () => buildNpcPersona(soul),
        core: {
          get: () => soul.personaCore,
          set: (c) => void (soul = { ...soul, personaCore: c }),
        },
      },
    ],
  });
  return { referee, dreams };
}

// ── 第一团 ────────────────────────────────────────────────────────────────
const wugang = campaignId("wugang");
const a = table(wugang);
const pier = S("pier");
console.log("── 《雾港账本》 ──");
await a.referee.narrate(pier, "雾港，码头。你们追查失踪的会计，一路追到废弃的灯塔下。");
await a.referee.narrate(pier, "看守灯塔的老渔夫说：「那会计是自己跳海的，我亲眼看见。」");
await a.referee.nominate(pier, zhou, "周慎，老渔夫说完盯着你。你怎么回应？");
await a.referee.narrate(
  pier,
  "灯塔里冲出一个持刀的邪教徒，刀直奔周慎的胸口——赵铁扑上来挡在他身前，肩膀挨了一刀，反手把人按倒在地。",
);
await a.referee.nominate(pier, zhou, "周慎，赵铁肩上血流不止。你怎么做？");
await a.referee.narrate(
  pier,
  "你们在灯塔顶层找到被绑着的会计，人还活着。灯塔在身后崩塌，雾散了。——结局：救下会计，灯塔崩塌。",
);
console.log("\n── 结团梦 → 写回 ──");
console.log(JSON.stringify(await a.dreams.dreamAll({ ending: true })));
writeBackCampaign({
  vault,
  campaign: wugang,
  title: "雾港账本",
  ending: "救下会计，灯塔崩塌",
  endedAt: new Date().toISOString(),
  roster: [{ actorId: zhou, kind: "ai", approved: true }],
  soulOf: () => soul,
  sheetOf: () => vault.get(zhou)!.sheet,
  recollections,
});
const card = vault.get(zhou)!;
console.log("卡上的 past：", JSON.stringify(card.past, null, 2));
console.log("卡上的关系：", JSON.stringify(card.soul.personaCore.relationships));

// ── 第二团：从卡上带回来 ──────────────────────────────────────────────────
const chaoye = campaignId("chaoye");
soul = card.soul;
recollections.save(chaoye, zhou, { entries: [], cursor: 0, past: card.past! });
const b = table(chaoye);
const club = S("club");
console.log("\n── 《潮夜奏鸣曲》 ──");
await b.referee.narrate(club, "上海，金鹦鹉夜总会。新的委托：一个歌女失踪了。");
await b.referee.narrate(
  club,
  "赵铁靠在吧台边，摸了摸肩上的旧疤：「周慎，还记得雾港那次吗？那回咱们是怎么收场的？这回你觉得我还靠得住吗？」",
);
await b.referee.nominate(club, zhou, "周慎，赵铁在等你回答。");

console.log("\n── 最后一拍的提示词（往团那一节 + 本团原稿）──");
const sys = last?.system ?? "";
console.log(sys.slice(sys.indexOf("## 这是你的角色身份")));
console.log("---");
console.log(last?.prompt);
