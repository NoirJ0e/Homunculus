import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId } from "../../src/domain/ids.js";
import { Coc7Chargen } from "../../src/rules/coc7/chargen.js";
import {
  CardCreationSession,
  CardCreationSessionTable,
} from "../../src/runtime/card-creation-session.js";

/**
 * #34 — the card-creation session table (keyed by threadId) and the per-thread
 * session that holds the card being built (its system's staged builder, #132)
 * and delivers thread text to the open-card assistant. All headless: the
 * assistant `deliver` is a recording stub (real `query()` streaming is the
 * HITL glue).
 */

const PERSONA = {
  name: "Alice",
  background: "图书管理员。",
  temperament: "好奇",
  goals: ["读完禁书"],
  voice: "轻声细语。",
};

function makeSession(): { session: CardCreationSession; delivered: string[]; coc: Coc7Chargen } {
  const delivered: string[] = [];
  const coc = new Coc7Chargen(Math.random, "player");
  const session = new CardCreationSession({
    threadId: "thread-1",
    actorId: actorId("p-alice"),
    campaignId: campaignId("mine-01"),
    system: "coc7",
    deliver: (text) => delivered.push(text),
    chargen: coc,
  });
  return { session, delivered, coc };
}

describe("CardCreationSession — per-thread open-card session", () => {
  test("delivers thread text to the bound assistant", () => {
    const { session, delivered } = makeSession();
    session.deliver("我想玩一个图书管理员");
    session.deliver("她有点神经质");
    expect(delivered).toEqual(["我想玩一个图书管理员", "她有点神经质"]);
  });

  test("its drafts are the builder's snapshot; the finished card is the session actor's", () => {
    const { session, coc } = makeSession();
    expect(session.drafts).toEqual({ chargen: coc.snapshot() });
    expect(session.finish()).toMatchObject({ ok: false });

    coc.draftPersona(PERSONA);
    coc.rollCharacteristics();
    coc.chooseCharacteristics(1);
    coc.allocateSkills({ occupation: "图书管理员", occupationSkills: {}, interestSkills: {} });

    const done = session.finish();
    expect(done.ok && done.card.soul.id).toBe(actorId("p-alice"));
    expect(done.ok && done.card.sheet).toMatchObject({ system: "coc7", occupation: "图书管理员" });
  });

  test("exposes its actor + campaign for the later verify-bind step", () => {
    const { session } = makeSession();
    expect(session.actorId).toBe(actorId("p-alice"));
    expect(session.campaignId).toBe(campaignId("mine-01"));
  });
});

describe("CardCreationSessionTable — keyed by threadId", () => {
  test("bind then get returns the same session for that thread", () => {
    const table = new CardCreationSessionTable();
    const { session } = makeSession();
    table.bind(session);
    expect(table.get("thread-1")).toBe(session);
  });

  test("get on an unbound thread returns undefined", () => {
    const table = new CardCreationSessionTable();
    expect(table.get("never-bound")).toBeUndefined();
  });

  test("delete removes the session (teardown on thread-archive)", () => {
    const table = new CardCreationSessionTable();
    const { session } = makeSession();
    table.bind(session);
    table.delete("thread-1");
    expect(table.get("thread-1")).toBeUndefined();
  });

  test("a bound session reports every draft change by room (the page's live draft panel)", () => {
    const seen: Array<[string, unknown]> = [];
    const table = new CardCreationSessionTable((room, d) => seen.push([room, d]));
    const { session } = makeSession();
    table.bind(session);
    const coc = session.chargen as Coc7Chargen;
    session.changed();
    coc.draftPersona(PERSONA);
    session.changed();
    expect(seen.map(([room]) => room)).toEqual(["thread-1", "thread-1"]);
    expect(seen.map(([, d]) => (d as { chargen: { title: string } }).chargen.title)).toEqual([
      "未命名调查员",
      "Alice",
    ]);
  });
});
