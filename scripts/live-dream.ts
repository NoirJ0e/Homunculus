/**
 * live-dream.ts — #152 live check: a teammate witnesses half a night, dreams
 * it into a recollection (real model), then plays on from the recollection
 * alone (real model). What to look for:
 *
 *   - the recollection is first person, cites posts, and keeps what the
 *     innkeeper said as a BELIEF with its source (it is a lie — the dream
 *     never sees that);
 *   - the next turn's prompt holds the recollection and only the posts
 *     after the dream, and the answer leans on what it remembers;
 *   - #156: being saved by 赵铁 may change how 周慎 stands with him (cited),
 *     and his temperament does not flip on one night.
 *
 *   node --env-file=.env --import vite-plus/register scripts/live-dream.ts
 */
import { actorId as A, campaignId, sceneId as S } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { mapRoster } from "../src/engine/roster.js";
import { AgentNpc } from "../src/adapters/agent-sdk/agent-npc.js";
import { agentDreamer } from "../src/adapters/agent-sdk/dream-agent.js";
import { npcGenerate, useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";
import type { NpcRequest } from "../src/adapters/agent-sdk/npc-prompt.js";
import { MemoryRecollectionStore } from "../src/adapters/store/memory.js";
import { makeDreams } from "../src/runtime/dreaming.js";
import { createSoul, type PersonaCore } from "../src/domain/soul.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const camp = campaignId("live-dream");
const pier = S("pier");
const aidm = A("aidm");
const zhou = A("ai-zhou");
const names: Record<string, string> = { aidm: "地下城主", "ai-zhou": "周慎" };
const nameOf = (id: string) => names[id] ?? id;
let core: PersonaCore = createSoul(zhou, {
  name: "周慎",
  temperament: "谨慎、话少，不轻信人",
  goals: ["查清沈鹤年的下落"],
  relationships: { 赵铁: "搭档，脾气冲，信不太过" },
}).personaCore;
const persona =
  "周慎，三十出头的外科医生，谨慎、话少，不轻信人，但对救过自己的人极讲义气。1920 年代上海，和队友赵铁一起追查轮船行老板沈鹤年失踪的案子。";

let lastRequest: NpcRequest | undefined;
const npc = new AgentNpc({
  persona,
  system: "coc7",
  nameOf,
  generate: async (req) => {
    lastRequest = req;
    return npcGenerate(req);
  },
});
const store = new MemoryRecollectionStore();
const referee = new Referee({
  aidmId: aidm,
  substrate: { emit: async (p) => console.log(`  ${nameOf(p.actorId)}：${p.prose}`) },
  roster: mapRoster({ [zhou]: "ai" }),
  presentActors: [zhou],
  npcFor: () => npc,
  recollectionOf: (a) => store.load(camp, a),
});
const dreams = makeDreams({
  campaign: camp,
  record: referee,
  store,
  dreamer: agentDreamer({ timeoutMs: 5 * 60_000 }),
  nameOf,
  cast: () => [
    {
      actor: zhou,
      name: "周慎",
      kind: "investigator",
      persona: () => persona,
      core: { get: () => core, set: (c) => void (core = c) },
    },
  ],
});

console.log("── 前半夜 ──");
await referee.narrate(pier, "雨夜，十六铺码头边的小酒馆。你们浑身湿透地推门进来。");
await referee.narrate(
  pier,
  "酒馆老板一边擦杯子一边压低声音：「沈老板那晚根本不在船行。我亲眼看见他上了去吴淞的夜船，身边跟着个穿洋装的女人。」",
);
await referee.nominate(pier, zhou, "周慎，老板说完盯着你看。你怎么回应？");
await referee.narrate(
  pier,
  "出门时巷子里扑出一个持刀的混混，刀直奔周慎的后心——赵铁一把将他推开，自己胳膊上挨了一刀。混混翻墙跑了。",
);
await referee.nominate(pier, zhou, "周慎，赵铁捂着流血的胳膊。你怎么做？");

console.log("\n── /pause：做梦 ──");
const outcome = await dreams.dream(zhou);
console.log(JSON.stringify(outcome));
console.log(JSON.stringify(store.load(camp, zhou), null, 2));
console.log("人格核心：", JSON.stringify(core));

console.log("\n── 第二天 ──");
await referee.narrate(pier, "第二天上午，巡捕房。一个年轻巡捕翻开本子。");
await referee.nominate(
  pier,
  zhou,
  "巡捕问周慎：「沈鹤年失踪那晚人在哪儿，你们查到什么没有？还有，昨晚是谁替你挨的那一刀？」",
);

console.log("\n── 最后一拍的提示词 ──");
const sys = lastRequest?.system ?? "";
console.log(sys.slice(sys.indexOf("## 你记得的事")));
console.log("---");
console.log(lastRequest?.prompt);
