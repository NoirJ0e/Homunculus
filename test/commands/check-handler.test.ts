import { describe, expect, test } from "vite-plus/test";
import type { CommandEvent } from "../../src/runtime/commands/command-router.js";
import { actorId } from "../../src/domain/ids.js";
import type { HumanTurn } from "../../src/ports/human-inbox.js";
import type { CheckSessionHandle } from "../../src/runtime/check-session.js";
import { createCheckHandler } from "../../src/runtime/commands/check-handler.js";
import { ruleSystem } from "../../src/rules/index.js";

/**
 * #44 — the `/check` handler. The human pulls the trigger on their OWN pending
 * check (ADR-0013): with a live session that has a pending check for the invoker,
 * it injects a `{kind:"roll", modifier?}` turn into the session inbox (the engine
 * then resolves it via BCDice). No live session / no pending → an ephemeral
 * "nothing to roll" reply, and NO turn injected.
 */

const event = (over: Partial<CommandEvent> = {}): CommandEvent => ({
  name: "check",
  invokerId: "player-1",
  channelId: "chan-main",
  options: {},
  ...over,
});

function makeSession(
  pendingActors: readonly string[],
  turns: HumanTurn[],
  intents: { actor: string; skill: string }[] = [],
): CheckSessionHandle {
  return {
    hasPending: (actor) => pendingActors.includes(actor),
    deliverTurn: (turn) => turns.push(turn),
    requestCheck: (actor, skill) => intents.push({ actor, skill }),
  };
}

describe("/check handler", () => {
  test("with a pending check, injects a straight roll turn (no modifier option)", async () => {
    const turns: HumanTurn[] = [];
    const session = makeSession(["player-1"], turns);
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => session,
      resolveActor: (invokerId) => actorId(invokerId),
      reply: async (text) => {
        replies.push(text);
      },
    });

    await handler(event());

    expect(turns).toEqual([{ kind: "roll" }]);
    expect(replies).toEqual([]);
  });

  // #133 — the extra dice are the campaign's system's: named by id or label.
  const withModifiers = (system: "coc7" | "dnd5e") => {
    const turns: HumanTurn[] = [];
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => makeSession(["player-1"], turns),
      resolveActor: (id) => actorId(id),
      reply: async (t) => void replies.push(t),
      modifiers: () => ruleSystem(system).checks.modifiers,
    });
    return { turns, replies, handler };
  };

  test("a D&D table: 优势 / disadvantage name the system's modifiers", async () => {
    const { turns, handler } = withModifiers("dnd5e");
    await handler(event({ options: { modifier: "优势" } }));
    await handler(event({ options: { modifier: "disadvantage" } }));
    expect(turns).toEqual([
      { kind: "roll", modifier: "advantage" },
      { kind: "roll", modifier: "disadvantage" },
    ]);
  });

  test("a CoC table: 奖励骰 rolls a bonus die; 优势 is not CoC's and nothing is rolled", async () => {
    const { turns, replies, handler } = withModifiers("coc7");
    await handler(event({ options: { modifier: "奖励骰" } }));
    expect(turns).toEqual([{ kind: "roll", modifier: "bonus" }]);

    await handler(event({ options: { modifier: "优势" } }));
    expect(turns).toHaveLength(1);
    expect(replies).toEqual(["「优势」不是本团的加骰方式，可选：奖励骰、惩罚骰。"]);
  });

  test("no live session → ephemeral 'nothing to roll', no injection", async () => {
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => undefined,
      resolveActor: (id) => actorId(id),
      reply: async (t) => {
        replies.push(t);
      },
    });
    await handler(event());
    expect(replies).toEqual(["你当前没有待掷的检定。"]);
  });

  test("live session but no pending check for the invoker → 'nothing to roll', no injection", async () => {
    const turns: HumanTurn[] = [];
    const session = makeSession(["someone-else"], turns);
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => session,
      resolveActor: (id) => actorId(id),
      reply: async (t) => {
        replies.push(t);
      },
    });
    await handler(event());
    expect(turns).toEqual([]);
    expect(replies).toEqual(["你当前没有待掷的检定。"]);
  });

  test("#54 no pending but a skill given → registers a hard-request intent, no roll injected", async () => {
    const turns: HumanTurn[] = [];
    const intents: { actor: string; skill: string }[] = [];
    const session = makeSession([], turns, intents);
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => session,
      resolveActor: (id) => actorId(id),
      reply: async (t) => {
        replies.push(t);
      },
    });

    await handler(event({ options: { skill: "侦查" } }));

    // The request is registered (顶给 DM) — NOT silently dropped — and nothing rolled yet.
    expect(intents).toEqual([{ actor: "player-1", skill: "侦查" }]);
    expect(turns).toEqual([]);
    expect(replies[0]).toContain("侦查");
  });

  test("#54 a pending check takes precedence over the skill option (DM already called it)", async () => {
    const turns: HumanTurn[] = [];
    const intents: { actor: string; skill: string }[] = [];
    const session = makeSession(["player-1"], turns, intents);
    const handler = createCheckHandler({
      sessionFor: () => session,
      resolveActor: (id) => actorId(id),
      reply: async () => {},
    });

    await handler(event({ options: { skill: "侦查" } }));

    expect(turns).toEqual([{ kind: "roll" }]); // rolls the pending, not a new intent
    expect(intents).toEqual([]);
  });
});

describe("/check <skill> request — placed on the standard vocabulary (#81)", () => {
  test("a placeable request is registered under its standard name", async () => {
    const intents: { actor: string; skill: string }[] = [];
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => makeSession([], [], intents),
      resolveActor: (id) => actorId(id),
      reply: async (t) => void replies.push(t),
      resolveSkill: async () => ({ skill: "侦查" }),
    });
    await handler(event({ options: { skill: "目击" } }));
    expect(intents).toEqual([{ actor: "player-1", skill: "侦查" }]);
    expect(replies[0]).toContain("侦查");
  });

  test("an unplaceable request is answered with the refusal, not queued", async () => {
    const intents: { actor: string; skill: string }[] = [];
    const replies: string[] = [];
    const handler = createCheckHandler({
      sessionFor: () => makeSession([], [], intents),
      resolveActor: (id) => actorId(id),
      reply: async (t) => void replies.push(t),
      resolveSkill: async () => ({ refusal: "「乱写」不是本系统的标准检定项" }),
    });
    await handler(event({ options: { skill: "乱写" } }));
    expect(intents).toEqual([]);
    expect(replies).toEqual(["「乱写」不是本系统的标准检定项"]);
  });
});
