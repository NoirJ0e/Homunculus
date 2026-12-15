/**
 * watch.ts — live scripts' table substrate: the real Web substrate + server, so
 * a diagnostic run is watchable in the browser while it plays (ADR-0014; the
 * Discord-era scripts provisioned a throwaway channel instead).
 */
import { fileURLToPath } from "node:url";
import { actorId, campaignId } from "../src/domain/ids.js";
import type { Speaker } from "../src/domain/post.js";
import { SceneHub, WebSubstrate, roomOf } from "../src/adapters/web/scene-hub.js";
import { startWebServer } from "../src/adapters/web/server.js";

export async function startWatch(campaign: string, scene: string) {
  const hub = new SceneHub();
  const watcher: Speaker = { actorId: actorId("watcher"), name: "旁观", kind: "human" };
  const server = await startWebServer(
    {
      hub,
      humanFor: () => watcher,
      onInbound: () => {}, // all-AI table: the watcher only watches
      staticDir: fileURLToPath(new URL("../web/dist", import.meta.url)),
    },
    Number(process.env.WEB_PORT ?? 8787),
    process.env.HOST?.trim() || "127.0.0.1", // #73: watch from a phone over Tailscale
  );
  const room = roomOf(campaign, scene);
  return {
    url: `${server.url}/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`,
    makeSubstrate: (speakers: readonly Speaker[]) =>
      new WebSubstrate(hub, campaignId(campaign), speakers),
    /** Posts that reached the room (the old "频道实际消息条数"). */
    postCount: () => hub.since(room, 0).filter((e) => e.event.kind === "post").length,
    /** Every post so far as "speaker：prose" lines (for after-run review). */
    transcript: () =>
      hub
        .since(room, 0)
        .flatMap((e) =>
          e.event.kind === "post" ? [`${e.event.speaker.name}：${e.event.prose}`] : [],
        ),
    close: () => server.close(),
  };
}
