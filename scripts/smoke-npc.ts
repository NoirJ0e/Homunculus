/**
 * smoke-npc.ts — one live turn through the real actor prompts: an
 * investigator and a scenario character, so the format can be eyeballed.
 *
 *   node --env-file=.env --import vite-plus/register scripts/smoke-npc.ts
 */
import { npcGenerate } from "../src/adapters/agent-sdk/sdk-runner.js";
import { useAgentModel } from "../src/adapters/agent-sdk/run-query.js";
import { buildNpcSystemPrompt, buildNpcTurnPrompt } from "../src/adapters/agent-sdk/npc-prompt.js";
import { actorId, sceneId } from "../src/domain/ids.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");
const scene = sceneId("main");
const said = (who: string, prose: string) => ({ sceneId: scene, actorId: actorId(who), prose });
const names: Record<string, string> = { aidm: "地下城主", "ai-1": "铁拳·冈", kim: "金" };
const prompt = buildNpcTurnPrompt({
  transcript: [
    said("aidm", "法院档案室，霉味很重。文员金从柜台后抬起头。"),
    said("ai-1", "（把一张五美元钞票压在柜台上）1912 年礼拜堂那桩案子的卷宗，劳驾。"),
  ],
  nameOf: (id) => names[id] ?? id,
});
for (const [kind, identity] of [
  ["investigator", "你是 铁拳·冈。\n性格：粗豪、没耐心，讲义气。\n说话方式：嗓门大，爱拍桌子。"],
  [
    "character",
    "你是「金」。\n你是这样的人：高级法院的档案文员，四十来岁，圆滑，说话爱压低嗓门，口头禅是「这可不合规矩啊……」。\n你想要的：捞一笔，又不想担风险。\n你藏着的事：1912 年那份卷宗是封存的，私下给人看要掉饭碗。",
  ],
] as const) {
  const t0 = Date.now();
  const out = await npcGenerate({ system: buildNpcSystemPrompt("coc7", kind, identity), prompt });
  console.log(`[${kind} ${Date.now() - t0}ms]:`, out);
}
process.exit(0);
