import { afterEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId, campaignId, sceneId } from "../../src/domain/ids.js";
import { SceneHub, WebSubstrate, roomOf, type Speaker } from "../../src/adapters/web/scene-hub.js";
import { createIdentity } from "../../src/runtime/identity.js";
import { MemoryPlayerStore } from "../../src/adapters/store/memory.js";
import {
  startWebServer,
  type Command,
  type Inbound,
  type Route,
  type RunningServer,
} from "../../src/adapters/web/server.js";
import { PushInbox } from "../../src/runtime/push-inbox.js";
import { openDb } from "../../src/adapters/store/sqlite/db.js";
import { SqliteCampaignStore } from "../../src/adapters/store/sqlite/campaign-stores.js";
import { LOBBY } from "../../src/adapters/web/protocol.js";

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
  const commands: Array<{ route: Route; command: Command }> = [];
  server = await startWebServer({
    hub,
    humanFor: () => me,
    onInbound: (route, inbound) => received.push({ route, inbound }),
    onCommand: async (route, command) => void commands.push({ route, command }),
    newPlayer: () => "p-test",
    ...(staticDir !== undefined && { staticDir }),
  });
  return { hub, received, commands, url: server.url };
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
      // #149 — the `live` marker (replay done) carries no id: not an event.
      const idOf = /^id: (\d+)$/m.exec(frame);
      if (!idOf) continue;
      out.push({ id: Number(idOf[1]), data: JSON.parse(/^data: (.*)$/m.exec(frame)![1]!) });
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

  test("ADR-0018: a character who joins mid-session speaks under their name; presence reaches the page", async () => {
    const { hub, url } = await boot();
    const reading = readEvents(eventsUrl(url), 2);
    await new Promise((r) => setTimeout(r, 20));
    const substrate = new WebSubstrate(hub, camp, [dm]);
    const butler: Speaker = { actorId: actorId("butler"), name: "沈管家", kind: "ai" };
    substrate.addSpeaker(butler);
    substrate.presence(scene, [butler]);
    await substrate.emit({ sceneId: scene, actorId: butler.actorId, prose: "我在家睡觉。" });
    const [p, post] = await reading;
    expect(p!.data).toEqual({ kind: "presence", guests: [butler] });
    expect(post!.data).toEqual({ kind: "post", speaker: butler, prose: "我在家睡觉。" });
  });

  test("an empty room's stream opens immediately (headers are not held back)", async () => {
    const { url } = await boot();
    const ctrl = new AbortController();
    const res = await fetch(eventsUrl(url), { signal: ctrl.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    ctrl.abort();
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

  test("#149 — the replay ends with a `live` marker, so the page can tell a fresh roll from history", async () => {
    const { hub, url } = await boot();
    hub.publish(room, { kind: "post", speaker: dm, prose: "一" });
    const ctrl = new AbortController();
    const res = await fetch(eventsUrl(url), { signal: ctrl.signal });
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("event: live"))
      text += new TextDecoder().decode((await reader.read()).value);
    hub.publish(room, { kind: "post", speaker: dm, prose: "二" });
    while (!text.includes("二")) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    expect(text.indexOf("一")).toBeLessThan(text.indexOf("event: live"));
    expect(text.indexOf("event: live")).toBeLessThan(text.indexOf("二"));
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
      {
        route: { campaign: camp, scene, player: "p-test" },
        inbound: { kind: "prose", text: "我推开门。" },
      },
    ]);
    expect(hub.since(room, 0).map((e) => e.event)).toEqual([
      { kind: "post", speaker: me, prose: "我推开门。" },
    ]);
  });

  test("the engine's re-emit of a submitted line is absorbed — shown once; other human posts pass", async () => {
    const { hub, url } = await boot();
    await post(url, { kind: "prose", text: "我推开门。" });
    const substrate = new WebSubstrate(hub, camp, [me, dm]);
    await substrate.emit({ sceneId: scene, actorId: me.actorId, prose: "我推开门。" });
    await substrate.emit({ sceneId: scene, actorId: me.actorId, prose: "侦查 45 → 成功" }); // a roll result
    await substrate.emit({ sceneId: scene, actorId: me.actorId, prose: "我推开门。" }); // a genuine repeat
    expect(hub.since(room, 0).map((e) => e.event.kind === "post" && e.event.prose)).toEqual([
      "我推开门。",
      "侦查 45 → 成功",
      "我推开门。",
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

describe("Web substrate — control actions", () => {
  const command = (url: string, body: unknown) =>
    fetch(`${url}/api/c/c1/s/main/command`, { method: "POST", body: JSON.stringify(body) });

  test("a well-formed command reaches the router with its route and options", async () => {
    const { commands, url } = await boot();
    expect((await command(url, { name: "check", options: { modifier: "bonus" } })).status).toBe(
      204,
    );
    expect((await command(url, { name: "start-game" })).status).toBe(204);
    expect(commands).toEqual([
      {
        route: { campaign: camp, scene, player: "p-test" },
        command: { name: "check", options: { modifier: "bonus" } },
      },
      {
        route: { campaign: camp, scene, player: "p-test" },
        command: { name: "start-game", options: {} },
      },
    ]);
  });

  test("malformed commands are rejected and never run", async () => {
    const { commands, url } = await boot();
    for (const body of [
      { name: "Bad Name" },
      { name: "check", options: { n: 3 } },
      { name: "check", options: ["x"] },
      {},
    ]) {
      expect((await command(url, body)).status).toBe(400);
    }
    expect(commands).toEqual([]);
  });

  test("an encoded slash cannot forge a room separator", async () => {
    const { received, url } = await boot();
    const res = await fetch(`${url}/api/c/c1%2Fevil/s/main/inbound`, {
      method: "POST",
      body: JSON.stringify({ kind: "pass" }),
    });
    expect(res.status).toBe(400);
    expect(received).toEqual([]);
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

  test("#79 the web app manifest is served with its media type", async () => {
    const dir = mkdtempSync(join(tmpdir(), "spa-"));
    writeFileSync(join(dir, "manifest.webmanifest"), "{}");
    const { url } = await boot(dir);
    const res = await fetch(`${url}/manifest.webmanifest`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/manifest+json");
  });
});

describe("Web substrate — lobby (#65)", () => {
  test("a campaign opened from the lobby sends the live page there; a reconnect is not sent again", async () => {
    const hub = new SceneHub();
    const store = new SqliteCampaignStore(openDb(":memory:"));
    // #114 — the lobby is per player: its room's scene is who is asking.
    const lobby = roomOf(LOBBY.campaign, "p-test");
    server = await startWebServer({
      hub,
      humanFor: () => me,
      onInbound: () => {},
      newPlayer: () => "p-test",
      listCampaigns: () => store.list().map((id) => ({ id, title: `t-${id}` })),
    });
    const lobbyEvents = `${server.url}/api/c/${LOBBY.campaign}/s/${LOBBY.scene}/events`;

    const reading = readEvents(lobbyEvents, 1);
    await new Promise((r) => setTimeout(r, 50)); // let the SSE subscribe first
    // main's glue on opening a campaign: its setup on record, the page sent there.
    store.set(campaignId("c-new"), { system: "coc7", tone: "黑色侦探" });
    hub.publish(lobby, { kind: "goto", campaign: "c-new", scene: "main" });
    const [goto] = await reading;
    const id = goto!.data["campaign"] as string;
    expect(goto!.data).toEqual({ kind: "goto", campaign: id, scene: "main" });
    expect(store.get(campaignId(id))?.system).toBe("coc7");

    // The lobby list shows it.
    const list = (await (await fetch(`${server.url}/api/campaigns`)).json()) as unknown;
    expect(list).toEqual([{ id, title: `t-${id}` }]);

    // Refreshing the lobby replays its history but never the navigation.
    hub.publish(lobby, { kind: "post", speaker: dm, prose: "团开好了" });
    const replay = await readEvents(lobbyEvents, 1);
    expect(replay.map((e) => e.data["kind"])).toEqual(["post"]);
  });

  test("no campaign list wired → an empty list", async () => {
    const { url } = await boot();
    expect(await (await fetch(`${url}/api/campaigns`)).json()).toEqual([]);
  });

  test("#100 the whole scenario: spoiler owner 200, blindbox 403, none 404", async () => {
    const view = { scenario: { title: "雾港账本" }, ledger: { discovered: [] } } as never;
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      scenarioView: (c) => (c === "open" ? view : c === "blind" ? "blind" : undefined),
    });
    const get = (c: string) => fetch(`${server!.url}/api/campaigns/${c}/scenario`);
    expect((await get("open")).status).toBe(200);
    expect(await (await get("open")).json()).toEqual(view);
    expect((await get("blind")).status).toBe(403);
    expect((await get("nope")).status).toBe(404);
  });

  test("#159 one's own AI teammates for a campaign; no such campaign 404", async () => {
    const list = [{ id: "ai-zhou", name: "周慎", occupation: "医生" }];
    let asked: [string, string] | undefined;
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      aiTeammates: (c, p) => {
        asked = [c, p];
        return c === "mine" ? list : undefined;
      },
    });
    const get = (c: string) => fetch(`${server!.url}/api/campaigns/${c}/ai-teammates`);
    expect(await (await get("mine")).json()).toEqual(list);
    expect(asked?.[0]).toBe("mine");
    expect((await get("nope")).status).toBe(404);
  });

  test("#155 NPC memories: owner 200, anyone else 403, none 404", async () => {
    const view = [{ actorId: "ai-zhou", name: "周慎", entries: [] }] as never;
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      memoriesView: (c) => (c === "mine" ? view : c === "theirs" ? "blind" : undefined),
    });
    const get = (c: string) => fetch(`${server!.url}/api/campaigns/${c}/memories`);
    expect((await get("mine")).status).toBe(200);
    expect(await (await get("mine")).json()).toEqual(view);
    expect((await get("theirs")).status).toBe(403);
    expect((await get("nope")).status).toBe(404);
  });

  test("#86 the card vault is listed; none wired → an empty list", async () => {
    const { url } = await boot();
    expect(await (await fetch(`${url}/api/cards`)).json()).toEqual([]);
    await server?.close();
    const card = {
      id: "c1",
      system: "coc7",
      createdAt: "2026-12-14T12:00:00.000Z",
      persona: { name: "林默", temperament: "沉默", goals: ["活下去"] },
      headline: "记者",
      summary: ["职业：记者", "技能：侦查 60"],
    };
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      listCards: () => [card],
    });
    expect(await (await fetch(`${server.url}/api/cards`)).json()).toEqual([card]);
  });

  test("ADR-0020 #136 — the shelf and 我在跑的团 are the asking player's", async () => {
    const asked: string[] = [];
    const book = {
      id: "s1",
      title: "雾港账本",
      premise: "会计失踪",
      system: "coc7",
      systemLabel: "CoC7",
      version: 2,
      updatedAt: "2026-12-17T00:00:00.000Z",
      visibility: "private" as const,
      mine: true,
      houseRules: [],
    };
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      newPlayer: () => "p-9",
      listShelf: (player) => (asked.push(`shelf:${player}`), [book]),
      listCampaigns: (player) => (asked.push(`campaigns:${player}`), []),
    });
    const headers = { cookie: "hp=p-9" };
    expect(await (await fetch(`${server.url}/api/shelf`, { headers })).json()).toEqual([book]);
    expect(await (await fetch(`${server.url}/api/campaigns`, { headers })).json()).toEqual([]);
    expect(asked).toEqual(["shelf:p-9", "campaigns:p-9"]);
  });
});

describe("Web substrate — the open gate over HTTP (#67)", () => {
  test("start-game is refused with the reason while a seat is unapproved; once all pass, the AIDM starts", async () => {
    const { createCommandRouter } = await import("../../src/runtime/commands/command-router.js");
    const { createCommandSet } = await import("../../src/runtime/commands/command-set.js");
    const { createStartGameHandler } =
      await import("../../src/runtime/commands/start-game-handler.js");
    const { createCampaignAuthority } =
      await import("../../src/runtime/commands/campaign-authority.js");
    type Entry = { actorId: ReturnType<typeof actorId>; kind: "human" | "ai"; approved: boolean };
    let roster: Entry[] = [
      { actorId: actorId("u1"), kind: "human", approved: false },
      { actorId: actorId("ai:战士"), kind: "ai", approved: true },
    ];
    const rosterStore = {
      get: () => roster,
      set: (_c: unknown, r: readonly Entry[]) => void (roster = [...r]),
      markApproved: () => {},
    };
    const metaStore = { get: () => ({ ownerId: "u1" }), set: () => {} };
    const hub = new SceneHub();
    const spawned: string[] = [];
    const noop = async () => {};
    const reply = async (text: string) =>
      void hub.publish(room, { kind: "post", speaker: dm, prose: text });
    const router = createCommandRouter(
      createCommandSet({
        createCharacterCard: noop,
        verifyCard: noop,
        closeCard: noop,
        chargenDice: noop,
        newCard: noop,
        saveCard: noop,
        seatCard: noop,
        approve: noop,
        setRoster: noop,
        addAiSeat: noop,
        check: noop,
        roll: noop,
        pause: noop,
        openCampaign: noop,
        retryWriting: noop,
        setHouseRules: noop,
        startGame: createStartGameHandler({
          rosterStore,
          resolveCampaign: () => camp,
          spawnAidm: (r) => void spawned.push(r),
          reply,
        }),
      }),
      createCampaignAuthority({ metaStore, rosterStore, resolveCampaign: () => camp }),
    );
    server = await startWebServer({
      hub,
      humanFor: () => me,
      onInbound: () => {},
      onCommand: async (route, cmd) => {
        const result = await router.dispatch({
          name: cmd.name,
          invokerId: "u1",
          channelId: roomOf(route.campaign, route.scene),
          options: cmd.options,
        });
        if (result.kind === "denied") await reply(`「${cmd.name}」只有战役主人能用。`);
      },
    });
    const start = () =>
      fetch(`${server!.url}/api/c/c1/s/main/command`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "start-game" }),
      });

    expect((await start()).status).toBe(204);
    expect(spawned).toEqual([]);
    const [refusal] = await readEvents(eventsUrl(server.url), 1);
    expect(refusal!.data["prose"]).toContain("还差这些席位过审");
    expect(refusal!.data["prose"]).toContain("u1");

    roster = roster.map((e) => ({ ...e, approved: true }));
    await start();
    expect(spawned).toEqual([room]);
  });
});

describe("Web substrate — scenes are separate streams (#68, ADR-0005)", () => {
  test("a post in scene A never reaches a subscriber of scene B", async () => {
    const { hub, url } = await boot();
    const substrate = new WebSubstrate(hub, camp, [dm]);
    const inB = readEvents(`${url}/api/c/c1/s/cellar/events`, 1);
    await new Promise((r) => setTimeout(r, 50));
    await substrate.emit({ sceneId: sceneId("main"), actorId: dm.actorId, prose: "主线的话" });
    await substrate.emit({ sceneId: sceneId("cellar"), actorId: dm.actorId, prose: "地窖的话" });
    const [only] = await inB;
    expect(only!.data["prose"]).toBe("地窖的话");
    // And scene A's own history holds only its post.
    const inA = await readEvents(eventsUrl(url), 1);
    expect(inA.map((e) => e.data["prose"])).toEqual(["主线的话"]);
  });
});

describe("Web substrate — reconnect, pause, errors (#69)", () => {
  test("a dropped client reconnecting with Last-Event-ID gets the gap in order, then live events — no duplicates", async () => {
    const { hub, url } = await boot();
    hub.publish(room, { kind: "post", speaker: dm, prose: "一" });
    const [first] = await readEvents(eventsUrl(url), 1); // then the client drops
    hub.publish(room, { kind: "post", speaker: dm, prose: "二" }); // missed
    hub.publish(room, { kind: "post", speaker: dm, prose: "三" }); // missed
    const resumed = readEvents(eventsUrl(url), 3, first!.id);
    await new Promise((r) => setTimeout(r, 50));
    hub.publish(room, { kind: "post", speaker: dm, prose: "四" }); // live after reconnect
    const got = await resumed;
    expect(got.map((e) => e.data["prose"])).toEqual(["二", "三", "四"]);
    expect(got.map((e) => e.id)).toEqual([2, 3, 4]);
  });

  test("pause over HTTP: the AIDM driver's restart gate sees it and winds down", async () => {
    const { createPauseHandler } = await import("../../src/runtime/commands/pause-handler.js");
    const { PauseRegistry } = await import("../../src/runtime/pause-registry.js");
    const { runDmDriver } = await import("../../src/runtime/dm-driver.js");
    const hub = new SceneHub();
    const registry = new PauseRegistry();
    const pause = createPauseHandler({
      pause: (r) => registry.pause(r),
      reply: async (text) => void hub.publish(room, { kind: "post", speaker: dm, prose: text }),
    });
    server = await startWebServer({
      hub,
      humanFor: () => me,
      onInbound: () => {},
      onCommand: async (route) =>
        pause({
          name: "pause",
          invokerId: "u1",
          channelId: roomOf(route.campaign, route.scene),
          options: {},
        }),
    });
    let queries = 0;
    const driver = runDmDriver({
      // eslint-disable-next-line require-yield
      runQuery: async function* () {
        queries++;
        await new Promise((r) => setTimeout(r, 5)); // one DM query ends; the gate decides
      },
      isSessionActive: () => !registry.isHeld(room),
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(queries).toBeGreaterThan(1); // still restarting while unpaused

    await fetch(`${server.url}/api/c/c1/s/main/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "pause" }),
    });
    await driver; // resolves: the driver stopped restarting
    const after = queries;
    await new Promise((r) => setTimeout(r, 30));
    expect(queries).toBe(after);
    const [notice] = await readEvents(eventsUrl(server.url), 1);
    expect(notice!.data["prose"]).toContain("已暂停");
  });

  test("a runner that throws surfaces as an error event to the page, not silence", async () => {
    const { runDmDriver } = await import("../../src/runtime/dm-driver.js");
    const { hub, url } = await boot();
    let calls = 0;
    await runDmDriver({
      // eslint-disable-next-line require-yield
      runQuery: async function* () {
        calls++;
        throw new Error("模型连接断了");
      },
      isSessionActive: () => calls < 1,
      onError: (e) =>
        void hub.publish(room, {
          kind: "error",
          message: `aidm 出错：${e instanceof Error ? e.message : String(e)}`,
        }),
    });
    const [err] = await readEvents(eventsUrl(url), 1);
    expect(err!.data).toEqual({ kind: "error", message: "aidm 出错：模型连接断了" });
  });
});

describe("#114 who is asking — a player id per browser", () => {
  test("without an identity: a first visit gets a player cookie, and keeps it", async () => {
    let n = 0;
    const seen: string[] = [];
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      newPlayer: () => `p-${++n}`,
      listCards: (player) => (seen.push(player), []),
    });
    const first = await fetch(`${server.url}/api/cards`);
    expect(first.headers.get("set-cookie")).toMatch(/^hp=p-1; Path=\/;.*HttpOnly/);
    const again = await fetch(`${server.url}/api/cards`, { headers: { cookie: "hp=p-1" } });
    expect(again.headers.get("set-cookie")).toBeNull();
    // ?player= no longer adopts anyone.
    await fetch(`${server.url}/api/cards?player=player`, { headers: { cookie: "hp=p-1" } });
    expect(seen).toEqual(["p-1", "p-1", "p-1"]);
  });

  test("device pairing: name yourself, unknown devices get 401, a code joins another device", async () => {
    const identity = createIdentity(new MemoryPlayerStore(), { newId: () => "p-ah" });
    const seen: string[] = [];
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: () => me,
      onInbound: () => {},
      identity,
      listCards: (player) => (seen.push(player), []),
    });
    const u = server.url;
    expect(await (await fetch(`${u}/api/me`)).json()).toEqual({ anonymous: true });
    expect((await fetch(`${u}/api/cards`)).status).toBe(401);
    expect((await fetch(`${u}/api/cards`, { headers: { cookie: "hp=forged" } })).status).toBe(401);

    const named = await fetch(`${u}/api/me`, {
      method: "POST",
      body: JSON.stringify({ name: "阿铁" }),
    });
    expect(await named.json()).toEqual({ id: "p-ah", name: "阿铁" });
    const token = /hp=([^;]+)/.exec(named.headers.get("set-cookie")!)![1]!;
    const asA = { cookie: `hp=${token}` };
    expect((await fetch(`${u}/api/cards`, { headers: asA })).status).toBe(200);

    const { code } = (await (
      await fetch(`${u}/api/me/pair`, { method: "POST", headers: asA })
    ).json()) as { code: string };
    expect(
      (await fetch(`${u}/api/me/claim`, { method: "POST", body: '{"code":"000000"}' })).status,
    ).toBe(403);
    const joined = await fetch(`${u}/api/me/claim`, {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    expect(await joined.json()).toEqual({ id: "p-ah", name: "阿铁" });
    const token2 = /hp=([^;]+)/.exec(joined.headers.get("set-cookie")!)![1]!;
    expect(token2).not.toBe(token);
    await fetch(`${u}/api/cards`, { headers: { cookie: `hp=${token2}` } });
    expect(seen).toEqual(["p-ah", "p-ah"]);
  });

  test("two players' turns carry who sent them; each has their own lobby", async () => {
    const got: Route[] = [];
    server = await startWebServer({
      hub: new SceneHub(),
      humanFor: (_c, player) => ({ actorId: actorId(player), name: player, kind: "human" }),
      onInbound: (route) => void got.push(route),
    });
    const say = (player: string, c: string, sc: string) =>
      fetch(`${server!.url}/api/c/${c}/s/${sc}/inbound`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `hp=${player}` },
        body: JSON.stringify({ kind: "prose", text: "你好" }),
      });
    await say("alice", "camp", "main");
    await say("bob", "camp", "main");
    await say("alice", LOBBY.campaign, LOBBY.scene);
    expect(got.map((r) => [r.player, r.campaign, r.scene])).toEqual([
      ["alice", "camp", "main"],
      ["bob", "camp", "main"],
      ["alice", LOBBY.campaign, "alice"],
    ]);
  });
});

test("#116 a room the player may not see is refused before any event", async () => {
  server = await startWebServer({
    hub: new SceneHub(),
    humanFor: () => me,
    onInbound: () => {},
    canSee: (route) => route.scene !== "card-bob" || route.player === "bob",
  });
  const open = (player: string) =>
    fetch(`${server!.url}/api/c/camp/s/card-bob/events`, { headers: { cookie: `hp=${player}` } });
  expect((await open("alice")).status).toBe(403);
  const mine = await open("bob");
  expect(mine.status).toBe(200);
  await mine.body?.cancel();
});

test("#117 a post addressed to one player reaches only them", async () => {
  const hub = new SceneHub();
  server = await startWebServer({ hub, humanFor: () => me, onInbound: () => {} });
  const sys = { actorId: actorId("system:系统"), name: "系统", kind: "system" as const };
  hub.publish(roomOf(camp, scene), { kind: "post", speaker: sys, prose: "给 bob 的", to: "bob" });
  hub.publish(roomOf(camp, scene), { kind: "post", speaker: sys, prose: "给大家的" });
  const read = async (player: string) => {
    const ctrl = new AbortController();
    const res = await fetch(eventsUrl(server!.url), {
      headers: { cookie: `hp=${player}` },
      signal: ctrl.signal,
    });
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("给大家的"))
      text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    return text;
  };
  expect(await read("bob")).toContain("给 bob 的");
  expect(await read("alice")).not.toContain("给 bob 的");
});
