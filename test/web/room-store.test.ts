import { afterEach, expect, test } from "vite-plus/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId } from "../../src/domain/ids.js";
import { SceneHub, roomOf, type Speaker } from "../../src/adapters/web/scene-hub.js";
import { FileRoomStore } from "../../src/adapters/store/file-room-store.js";
import { startWebServer, type RunningServer } from "../../src/adapters/web/server.js";

// A page's history survives a restart: the record is kept per room on disk,
// read back by a new hub, and its ids go on from where they stopped.

const dm: Speaker = { actorId: actorId("aidm"), name: "地下城主", kind: "dm" };
const sys: Speaker = { actorId: actorId("system:系统"), name: "系统", kind: "system" };
const room = roomOf("camp", "main");

let dataDir: string;
let server: RunningServer | undefined;
const fresh = () => {
  dataDir = mkdtempSync(join(tmpdir(), "homunculus-rooms-"));
  return dataDir;
};
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

test("posts and errors survive a new hub over the same dir", () => {
  const before = new SceneHub(new FileRoomStore(fresh()));
  before.publish(room, { kind: "post", speaker: dm, prose: "雾从矿坑口漫出来" });
  before.publish(room, { kind: "error", message: "DM 出错" });

  const after = new SceneHub(new FileRoomStore(dataDir));
  expect(after.since(room, 0)).toEqual([
    { id: 1, event: { kind: "post", speaker: dm, prose: "雾从矿坑口漫出来" } },
    { id: 2, event: { kind: "error", message: "DM 出错" } },
  ]);
  expect(after.rooms()).toEqual([room]);
  expect(readFileSync(join(dataDir, "rooms", "camp", "main.jsonl"), "utf8")).toContain(
    "雾从矿坑口",
  );
});

test("ids go on after a restart — past the live-only and state events too", () => {
  const before = new SceneHub(new FileRoomStore(fresh()));
  before.publish(room, { kind: "post", speaker: dm, prose: "一" });
  before.publish(room, { kind: "waiting", actors: [actorId("u1")] });
  before.publish(room, { kind: "goto", campaign: "camp", scene: "cellar" });

  const after = new SceneHub(new FileRoomStore(dataDir));
  expect(after.publish(room, { kind: "post", speaker: dm, prose: "二" }).id).toBe(4);
  // A page that saw up to 3 before the restart is replayed exactly the gap.
  expect(after.since(room, 3).map((e) => e.id)).toEqual([4]);
});

test("navigation and the live table's state are not kept — only their ids", () => {
  const before = new SceneHub(new FileRoomStore(fresh()));
  before.publish(room, { kind: "goto", campaign: "camp", scene: "cellar" });
  before.publish(room, { kind: "open", path: "/written/s1" });
  before.publish(room, { kind: "waiting", actors: [actorId("u1")] });
  before.publish(room, { kind: "presence", guests: [dm] });
  before.publish(room, { kind: "post", speaker: dm, prose: "留下" });

  const after = new SceneHub(new FileRoomStore(dataDir));
  expect(after.since(room, 0).map((e) => e.event.kind)).toEqual(["post"]);
  const file = readFileSync(join(dataDir, "rooms", "camp", "main.jsonl"), "utf8");
  expect(file).not.toContain("goto");
  expect(file).not.toContain("/written/s1");
  expect(file).not.toContain("waiting");
});

test("a room id never escapes the rooms directory", () => {
  const hub = new SceneHub(new FileRoomStore(fresh()));
  hub.publish(roomOf("..", ".."), { kind: "post", speaker: dm, prose: "x" });
  expect(new SceneHub(new FileRoomStore(dataDir)).rooms()).toEqual(["../.."]);
  expect(readFileSync(join(dataDir, "rooms", "%2E.", "%2E..jsonl"), "utf8")).toContain('"x"');
});

test("#117 a private post replayed after a restart still reaches only its player", async () => {
  const before = new SceneHub(new FileRoomStore(fresh()));
  before.publish(room, { kind: "post", speaker: sys, prose: "给 bob 的", to: "bob" });
  before.publish(room, { kind: "post", speaker: sys, prose: "给大家的" });

  server = await startWebServer({
    hub: new SceneHub(new FileRoomStore(dataDir)),
    humanFor: () => dm,
    onInbound: () => {},
  });
  const read = async (player: string) => {
    const ctrl = new AbortController();
    const res = await fetch(`${server!.url}/api/c/camp/s/main/events`, {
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
