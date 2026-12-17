import { describe, expect, test, vi } from "vite-plus/test";
import {
  createCommandSet,
  type CommandSetHandlers,
} from "../../src/runtime/commands/command-set.js";
import {
  createCommandRouter,
  type CommandScope,
} from "../../src/runtime/commands/command-router.js";

function noopHandlers(): CommandSetHandlers {
  return {
    createCharacterCard: vi.fn(async () => {}),
    verifyCard: vi.fn(async () => {}),
    closeCard: vi.fn(async () => {}),
    chargenDice: vi.fn(async () => {}),
    newCard: vi.fn(async () => {}),
    saveCard: vi.fn(async () => {}),
    seatCard: vi.fn(async () => {}),
    startGame: vi.fn(async () => {}),
    approve: vi.fn(async () => {}),
    setRoster: vi.fn(async () => {}),
    addAiSeat: vi.fn(async () => {}),
    check: vi.fn(async () => {}),
    roll: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    rePrep: vi.fn(async () => {}),
    openCampaign: vi.fn(async () => {}),
    retryWriting: vi.fn(async () => {}),
  };
}

describe("#31 createCommandSet — ADR-0012 initial command set + scopes", () => {
  test("defines the expected commands with their scopes", () => {
    const set = createCommandSet(noopHandlers());
    const scopeByName = new Map<string, CommandScope>(set.map((r) => [r.name, r.scope]));

    expect(scopeByName.get("create-character-card")).toBe("player");
    expect(scopeByName.get("verify-card")).toBe("player");
    expect(scopeByName.get("close-card")).toBe("any"); // #66 leaving your card panel
    expect(scopeByName.get("start-game")).toBe("owner");
    expect(scopeByName.get("approve")).toBe("owner");
    expect(scopeByName.get("set-roster")).toBe("any"); // bootstrap: first caller claims owner (handler self-guards)
    expect(scopeByName.get("add-ai-seat")).toBe("owner");
    expect(scopeByName.get("check")).toBe("player"); // #44 roll-trigger
    expect(scopeByName.get("roll")).toBe("player"); // #44 free roll
    expect(scopeByName.get("pause")).toBe("player"); // #55 any seated player may pause
    expect(scopeByName.get("chargen-roll")).toBe("any"); // #84 the card panel's dice (vault rooms too)
    expect(scopeByName.get("chargen-choose")).toBe("any");
    expect(scopeByName.get("new-card")).toBe("any"); // #86 the vault has no roster
    expect(scopeByName.get("save-card")).toBe("any");
    expect(scopeByName.get("seat-card")).toBe("player"); // #88 带卡入座
    expect(scopeByName.get("re-prep")).toBe("owner"); // #119
    expect(scopeByName.get("open-campaign")).toBe("any"); // ADR-0020 #136 a new campaign has no roster yet
    expect(scopeByName.get("retry-writing")).toBe("any"); // #137 the writer checks the job is theirs
    expect(set).toHaveLength(18);
  });

  test("wired through the router, an owner invoking set-roster reaches setRoster", async () => {
    const handlers = noopHandlers();
    const router = createCommandRouter(createCommandSet(handlers), {
      isOwner: () => true,
      inRoster: () => true,
    });

    const result = await router.dispatch({
      name: "set-roster",
      invokerId: "owner-1",
      channelId: "lobby",
      options: { players: "@a @b" },
    });

    expect(result.kind).toBe("dispatched");
    expect(handlers.setRoster).toHaveBeenCalledTimes(1);
  });

  test("a non-owner invoking the owner-only start-game is denied without running the handler", async () => {
    const handlers = noopHandlers();
    const router = createCommandRouter(createCommandSet(handlers), {
      isOwner: () => false,
      inRoster: () => true,
    });

    const result = await router.dispatch({
      name: "start-game",
      invokerId: "player-2",
      channelId: "main",
      options: {},
    });

    expect(result.kind).toBe("denied");
    expect(handlers.startGame).not.toHaveBeenCalled();
  });
});
