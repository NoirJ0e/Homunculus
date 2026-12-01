import { afterEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import { SceneHub, WebSubstrate, roomOf, type Speaker } from "../../src/adapters/web/scene-hub.js";
import {
  startWebServer,
  type Inbound,
  type Route,
  type RunningServer,
} from "../../src/adapters/web/server.js";
import { PushInbox } from "../../src/runtime/push-inbox.js";

const camp = campaignId("c1");
const scene = sceneId("main");
const room = roomOf(camp, scene);
const me: Speaker = { actorId: actorId("u1"), name: "玩家", kind: "human" };
const dm: Speaker = { actorId: actorId("aidm"), name: "地下城主", kind: "dm" };

let server: RunningServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function boot(staticDir?: string) {
  const hub = new SceneHub();
  const received: Array<{ route: Route; inbound: Inbound }> = [];
  server = await startWebServer({
    hub,
    humanFor: () => me,
    onInbound: (route, inbound) => received.push({ route, inbound }),
    ...(staticDir !== undefined && { staticDir }),
  });
  return { hub, received, url: server.url };
}

/** Minimal SSE client: collects `{id, data}` frames until `count` arrive. */
async function readEvents(url: string, count: number, lastEventId?: number) {
  const ctrl = new AbortController();
  const res = await fetch(url, {
    signal: ctrl.signal,
    headers: lastEventId !== undefined ? { "last-event-id": String(lastEventId) } : {},
  });
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const reader = res.body!.getReader();
  const out: Array<{ id: number; data: Record<string, unknown> }> = [];
  let buf = "";
  while (out.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) !== -1) {
      const frame = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const id = Number(/^id: (\d+)$/m.exec(frame)![1]);
      out.push({ id, data: JSON.parse(/^data: (.*)$/m.exec(frame)![1]!) });
    }
  }
  ctrl.abort();
  return out;
}

const eventsUrl = (url: string) => `${url}/api/c/c1/s/main/events`;
const post = (url: string, body: unknown) =>
  fetch(`${url}/api/c/c1/s/main/inbound`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("Web substrate — SSE out", () => {
  test("an engine emit reaches a connected SSE client as a post with its speaker", async () => {
    const { hub, url } = await boot();
    const reading = readEvents(eventsUrl(url), 1);
    await new Promise((r) => setTimeout(r, 20)); // let the subscription land
    await new WebSubstrate(hub, camp, [dm]).emit({
      sceneId: scene,
      actorId: dm.actorId,
      prose: "雾从矿坑口漫出来。",
    });
    const [ev] = await reading;
    expect(ev!.data).toEqual({ kind: "post", speaker: dm, prose: "雾从矿坑口漫出来。" });
  });

  test("a fresh connection replays the history; Last-Event-ID replays only what was missed", async () => {
    const { hub, url } = await boot();
    hub.publish(room, { kind: "post", speaker: dm, prose: "一" });
    hub.publish(room, { kind: "post", speaker: dm, prose: "二" });
    hub.publish(room, { kind: "post", speaker: dm, prose: "三" });

    const all = await readEvents(eventsUrl(url), 3);
    expect(all.map((e) => e.data.prose)).toEqual(["一", "二", "三"]);

    const missed = await readEvents(eventsUrl(url), 1, 2);
    expect(missed).toEqual([{ id: 3, data: expect.objectContaining({ prose: "三" }) }]);
  });

  test("a scene's events never leak into another scene's stream", async () => {
    const { hub, url } = await boot();
    hub.publish(roomOf(camp, sceneId("other")), { kind: "post", speaker: dm, prose: "别处" });
    hub.publish(room, { kind: "post", speaker: dm, prose: "此处" });
    const [only] = await readEvents(eventsUrl(url), 1);
    expect(only!.data.prose).toBe("此处");
  });

  test("the inbox's blocking poll surfaces as a waiting event, cleared when answered", async () => {
    const { hub, url } = await boot();
    const inbox = new PushInbox((a) =>
      hub.publish(room, { kind: "waiting", actors: a === undefined ? [] : [a] }),
    );
    const turn = inbox.poll(me.actorId, scene);
    inbox.deliverTurn({ kind: "pass" });
    await turn;
    const evs = await readEvents(eventsUrl(url), 2);
    expect(evs.map((e) => e.data)).toEqual([
      { kind: "waiting", actors: [me.actorId] },
      { kind: "waiting", actors: [] },
    ]);
  });
});

describe("Web substrate — POST in", () => {
  test("a prose turn is echoed as the human's post and handed to the table", async () => {
    const { hub, received, url } = await boot();
    expect((await post(url, { kind: "prose", text: "  我推开门。 " })).status).toBe(204);
    expect(received).toEqual([
      { route: { campaign: camp, scene }, inbound: { kind: "prose", text: "我推开门。" } },
    ]);
    expect(hub.since(room, 0).map((e) => e.event)).toEqual([
      { kind: "post", speaker: me, prose: "我推开门。" },
    ]);
  });

  test("OOC is shown but never reaches the table", async () => {
    const { hub, received, url } = await boot();
    expect((await post(url, { kind: "ooc", text: "先吃个饭" })).status).toBe(204);
    expect(received).toEqual([]);
    expect(hub.since(room, 0)[0]!.event).toMatchObject({ ooc: true, prose: "先吃个饭" });
  });

  test("an explicit pass is a turn of its own (distinct from silence)", async () => {
    const { hub, received, url } = await boot();
    expect((await post(url, { kind: "pass" })).status).toBe(204);
    expect(received.map((r) => r.inbound)).toEqual([{ kind: "pass" }]);
    expect(hub.since(room, 0)[0]!.event).toMatchObject({ pass: true });
  });

  test("malformed bodies are rejected and reach nothing", async () => {
    const { hub, received, url } = await boot();
    for (const body of [
      { kind: "prose", text: "   " },
      { kind: "prose" },
      { kind: "shout", text: "hi" },
      { kind: "prose", text: "x".repeat(4001) },
      "not json",
    ]) {
      const res =
        body === "not json"
          ? await fetch(`${url}/api/c/c1/s/main/inbound`, { method: "POST", body: "{" })
          : await post(url, body);
      expect(res.status).toBe(400);
    }
    expect(received).toEqual([]);
    expect(hub.since(room, 0)).toEqual([]);
  });
});

describe("Web substrate — SPA hosting", () => {
  test("client routes get index.html; files outside the SPA dir are refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "spa-"));
    writeFileSync(join(dir, "index.html"), "<html>spa</html>");
    const { url } = await boot(dir);
    const page = await fetch(`${url}/c/c1/s/main`);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<html>spa</html>");
    expect((await fetch(`${url}/..%2f..%2f..%2fetc%2fhosts.txt`)).status).toBe(403);
    expect((await fetch(`${url}/api/nope`)).status).toBe(404);
  });
});
