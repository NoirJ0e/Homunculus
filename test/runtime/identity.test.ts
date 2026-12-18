import { expect, test } from "vite-plus/test";
import { createIdentity, hashToken } from "../../src/runtime/identity.js";
import { MemoryPlayerStore } from "../../src/adapters/store/memory.js";

// Device pairing: a device is a token; a new device joins by a short code.

test("a first visit registers a name; the token says who it is", () => {
  const store = new MemoryPlayerStore();
  const id = createIdentity(store, { newId: () => "p-1" });
  const { token, player } = id.register("  阿铁 ");
  expect(player).toEqual({ id: "p-1", name: "阿铁" });
  expect(id.whoIs(token)).toEqual(player);
  expect(id.whoIs("guess")).toBeUndefined();
  expect(id.whoIs(undefined)).toBeUndefined();
  expect(store.playerOfDevice(token)).toBeUndefined(); // only the hash is stored
  expect(store.playerOfDevice(hashToken(token))).toBe("p-1");
});

test("a pairing code joins a new device to the same player, once, before it expires", () => {
  let t = 0;
  const store = new MemoryPlayerStore();
  const id = createIdentity(store, { now: () => t, newId: () => "p-1" });
  const first = id.register("阿铁");
  const code = id.pairCode("p-1");
  expect(code).toMatch(/^\d{6}$/);
  const second = id.claim(code)!;
  expect(second.player.id).toBe("p-1");
  expect(second.token).not.toBe(first.token);
  expect(id.claim(code)).toBeUndefined(); // one use
  const late = id.pairCode("p-1");
  t += 5 * 60_000 + 1;
  expect(id.claim(late)).toBeUndefined(); // expired
  expect(store.deviceCount("p-1")).toBe(2);
});

test("an existing player with no device can be claimed by a startup code", () => {
  const store = new MemoryPlayerStore();
  store.savePlayer({ id: "player", name: "玩家" });
  const id = createIdentity(store);
  expect(store.deviceCount("player")).toBe(0);
  const code = id.pairCode("player", 24 * 3600_000);
  expect(id.claim(code)?.player).toEqual({ id: "player", name: "玩家" });
  expect(id.rename("player", "老王")?.name).toBe("老王");
  // #149 — a player's own table settings are kept with them.
  expect(id.setPrefs("player", { autoRoll: true })?.autoRoll).toBe(true);
  expect(id.rename("player", "老李")?.autoRoll).toBe(true);
});
