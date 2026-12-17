import { describe, expect, test } from "vite-plus/test";
import { actorId, campaignId } from "../../src/domain/ids.js";
import { CardCreationSession } from "../../src/runtime/card-creation-session.js";
import { holdInitialDrafts } from "../../src/runtime/card-creation.js";
import { ruleSystem } from "../../src/rules/index.js";

/**
 * #34 — the open-card assistant seams, headless. The live `query()`/LLM is HITL;
 * here we pin that the session holds a PENDING soul + sheet draft so #35's
 * verify-bind has something to promote.
 */

function makeSession(): CardCreationSession {
  return new CardCreationSession({
    threadId: "thread-1",
    actorId: actorId("p-alice"),
    campaignId: campaignId("mine-01"),
    deliver: () => {},
  });
}

describe("holdInitialDrafts", () => {
  test("holds a PENDING soul + the structured sheet for the campaign's system", () => {
    const session = makeSession();
    expect(session.drafts).toEqual({ status: "pending" });

    holdInitialDrafts(session, { name: "Alice", temperament: "好奇而审慎" }, "coc7");

    const drafts = session.drafts;
    expect(drafts.status).toBe("pending");
    expect(drafts.soul?.id).toBe(actorId("p-alice"));
    expect(drafts.soul?.personaCore.name).toBe("Alice");
    expect(drafts.soul?.personaCore.temperament).toBe("好奇而审慎");
    // Structured baseline matching the campaign system (#43).
    expect(drafts.sheet).toEqual(ruleSystem("coc7").sheet.defaultSheet());
  });

  test("a dnd5e campaign holds the structured D&D5e sheet, not a CoC7 one", () => {
    const session = makeSession();
    holdInitialDrafts(session, { name: "Borr", temperament: "鲁莽" }, "dnd5e");
    expect(session.drafts.sheet).toEqual(ruleSystem("dnd5e").sheet.defaultSheet());
  });

  test("#66 the chatted archetype + race shape the sheet (a 半精灵游侠 is not drafted as 人类战士)", () => {
    const session = makeSession();
    holdInitialDrafts(session, { name: "艾琳", temperament: "沉默" }, "dnd5e", {
      archetype: "游侠",
      race: "半精灵",
    });
    expect(session.drafts.sheet).toMatchObject({ characterClass: "游侠", race: "半精灵" });
    expect(session.drafts.sheet).toMatchObject({ proficiencies: expect.arrayContaining(["求生"]) });
  });

  test("CoC7 takes the occupation's build and never a race", () => {
    const session = makeSession();
    holdInitialDrafts(session, { name: "林默", temperament: "落魄" }, "coc7", {
      archetype: "记者",
      race: "精灵",
    });
    expect(session.drafts.sheet).toMatchObject({ system: "coc7", occupation: "记者" });
    expect(session.drafts.sheet).not.toHaveProperty("race");
  });

  test("chosen D&D5e proficiencies join the class build's; CoC7 skill values override", () => {
    const dnd = makeSession();
    holdInitialDrafts(dnd, { name: "艾琳", temperament: "沉默" }, "dnd5e", {
      archetype: "游侠",
      proficiencies: ["潜行", "察觉", "洞察"],
    });
    const sheet = dnd.drafts.sheet;
    const profs = (sheet?.system === "dnd5e" && sheet.proficiencies) || [];
    expect(profs).toEqual(expect.arrayContaining(["求生", "察觉", "潜行", "洞察"]));
    expect(profs.filter((p) => p === "察觉")).toHaveLength(1);

    const coc = makeSession();
    holdInitialDrafts(coc, { name: "林默", temperament: "落魄" }, "coc7", {
      archetype: "记者",
      skills: { 侦查: 75 },
    });
    expect(coc.drafts.sheet).toMatchObject({ skills: { 侦查: 75 } });
  });
});
