/**
 * sample-player-chargen.ts — a LIVE human-card session (#84) with a scripted
 * player: the real open-card assistant (prompt + tools), the real staged
 * builder, the player's own dice buttons, then the real verifier. Prints the
 * transcript, for reviewing how the assistant behaves.
 *
 *   node --env-file=.env --import vite-plus/register scripts/sample-player-chargen.ts [--vault]
 *
 * --vault: a card made outside any campaign (ADR-0016) — no tone, era asked.
 */
import { actorId, campaignId } from "../src/domain/ids.js";
import type { CampaignBible } from "../src/domain/campaign.js";
import { makeCardCreationAssistant } from "../src/composition/runners.js";
import { Coc7Chargen } from "../src/runtime/coc7-chargen.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
} from "../src/runtime/card-creation-session.js";
import { createChargenDiceHandler } from "../src/runtime/commands/chargen-dice-handler.js";
import { createCardVerifierLlm } from "../src/adapters/agent-sdk/card-llm-seams.js";
import { renderCard } from "../src/adapters/agent-sdk/card-verifier-prompt.js";
import { useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const ROOM = "sample/card-player";
const bible = { system: "coc7", tone: "1920 年代上海租界，克系悬疑" } as CampaignBible;
const inVault = process.argv.includes("--vault");
const table = new CardCreationSessionTable();
let replies = 0;
const log = (who: string, text: string) => console.log(`\n【${who}】${text}`);

const assistant = makeCardCreationAssistant({
  say: (_room, speaker, text) => {
    replies++;
    log(speaker.name, text);
  },
  resolveDraftTarget: (room) => {
    const session = table.get(room);
    return session && { session, system: "coc7" };
  },
  bibleFor: () => (inVault ? undefined : bible),
  onError: (where, e) => console.error(where, e),
});
const deliver = assistant.start(ROOM, inVault ? undefined : campaignId("sample"));
const session = new CardCreationSession({
  threadId: ROOM,
  actorId: actorId("player"),
  ...(!inVault && { campaignId: campaignId("sample") }),
  system: "coc7",
  deliver,
  chargen: new Coc7Chargen(Math.random, "player"),
});
table.bind(session);
const dice = createChargenDiceHandler({
  sessionTable: table,
  post: async (_r, t) => log("骰子", t),
  reply: async (t) => log("系统", t),
});
const button = (name: string, options: Record<string, string> = {}) =>
  dice({ name, options, invokerId: "player", channelId: ROOM });

/** Wait until the assistant has answered and gone quiet. */
async function settle(): Promise<void> {
  const before = replies;
  const t0 = Date.now();
  while (replies === before && Date.now() - t0 < 120_000)
    await new Promise((r) => setTimeout(r, 500));
  let last = replies;
  for (;;) {
    await new Promise((r) => setTimeout(r, 15000));
    if (replies === last) return;
    last = replies;
  }
}
async function say(text: string) {
  log("玩家", text);
  session.deliver(text);
  await settle();
}

await say(
  inVault
    ? "我想要个现代的法医，冷幽默，别的你看着办"
    : "我想玩个记者，有点愤世嫉俗的那种，别的你看着办",
);
await button("chargen-roll");
await button("chargen-roll");
await settle();
const rolls = session.chargen!.snapshot().rolls;
const best = rolls.reduce(
  (b, r, i) => (r.教育 + r.智力 > rolls[b]!.教育 + rolls[b]!.智力 ? i : b),
  0,
);
await button("chargen-choose", { version: String(best + 1) });
await settle();
await say("人设可以，就按你说的写下来吧");
await say("技能你先给我拟个方案");
await say("侦查再高一点，其他可以，就这样定");
await say("确认，存吧");

const snap = session.chargen!.snapshot();
console.log("\n===== 结果 =====\n还差：", snap.missing.join("、") || "无");
const d = session.drafts;
if (d.soul && d.sheet && snap.missing.length === 0) {
  const card = { soul: d.soul, sheet: d.sheet };
  console.log(renderCard(card));
  const v = await createCardVerifierLlm().adjudicate(card, {
    system: "coc7",
    tone: bible.tone,
    bespokeRules: {},
    exceptions: [],
  });
  console.log(`\n审卡：${v.passed ? "✅" : "❌"} ${v.feedback}`);
}
assistant.close(ROOM);
process.exit(0);
