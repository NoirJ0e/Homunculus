/**
 * web-fake.ts — the Web substrate driven by a scripted echo DM (no LLM).
 *
 * The e2e smoke's backend, and a zero-credential way to click around the page:
 *
 *   vp build && node --import vite-plus/register scripts/web-fake.ts
 *   open http://127.0.0.1:8787/c/demo/s/main
 *
 * Real wiring (PushInbox → waiting events, WebSubstrate → SSE, server → inbox);
 * only the DM is fake: it opens, then answers each turn.
 */
import { fileURLToPath } from "node:url";
import { actorId, campaignId, sceneId } from "../src/domain/ids.js";
import { SceneHub, WebSubstrate, roomOf, type Speaker } from "../src/adapters/web/scene-hub.js";
import { startWebServer } from "../src/adapters/web/server.js";
import { PushInbox } from "../src/runtime/push-inbox.js";

const camp = campaignId("demo");
const scene = sceneId("main");
const human: Speaker = { actorId: actorId("player"), name: "玩家", kind: "human" };
const dm: Speaker = { actorId: actorId("aidm"), name: "地下城主", kind: "dm" };

const hub = new SceneHub();
const substrate = new WebSubstrate(hub, camp, [dm, human]);
const inbox = new PushInbox((a) =>
  hub.publish(roomOf(camp, scene), { kind: "waiting", actors: a === undefined ? [] : [a] }),
);

const server = await startWebServer(
  {
    hub,
    humanFor: () => human,
    onInbound: (_route, turn) =>
      inbox.deliverTurn(turn.kind === "pass" ? turn : { kind: "prose", prose: turn.text }),
    staticDir: fileURLToPath(new URL("../web/dist", import.meta.url)),
  },
  Number(process.env.WEB_PORT ?? 8787),
);
console.log(`[web-fake] ${server.url}/c/demo/s/main`);

const say = (prose: string) => substrate.emit({ sceneId: scene, actorId: dm.actorId, prose });

await say("（假 DM）雾从矿坑口漫出来，你们的火把只照得见三步远。你打算怎么做？");
for (;;) {
  const turn = await inbox.poll(human.actorId, scene);
  if (turn?.kind === "prose") await say(`（假 DM）你说「${turn.prose}」。黑暗里有什么动了一下。`);
  else if (turn?.kind === "pass") await say("（假 DM）你选择了观望。雾更浓了。");
}
