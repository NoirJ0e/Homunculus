import { describe, expect, test } from "vite-plus/test";
import type { CommandEvent } from "../../src/runtime/commands/command-router.js";
import { actorId, campaignId, type CampaignId } from "../../src/domain/ids.js";
import type { RosterEntry } from "../../src/domain/card-lifecycle.js";
import type { RosterStore } from "../../src/ports/roster-store.js";
import type { CampaignMeta, CampaignMetaStore } from "../../src/ports/campaign-meta-store.js";
import { createSetRosterHandler } from "../../src/runtime/commands/set-roster-handler.js";

/**
 * #33 — the `/set-roster` handler (owner-scoped; the router's permission gate
 * enforces owner). The owner declares the explicit party (@'d players) → the
 * handler writes a roster entry per player (kind "human", approved:false) via
 * the RosterStore, and persists the campaign OWNER (the invoker) so the real
 * `isOwner` authority predicate has a stored owner to check.
 */

class InMemoryRosterStore implements RosterStore {
  readonly rosters = new Map<string, readonly RosterEntry[]>();
  get(c: CampaignId): readonly RosterEntry[] | undefined {
    return this.rosters.get(c);
  }
  set(c: CampaignId, roster: readonly RosterEntry[]): void {
    this.rosters.set(c, roster);
  }
  markApproved(c: CampaignId, actor: ReturnType<typeof actorId>): void {
    const r = this.rosters.get(c);
    if (r === undefined) return;
    this.rosters.set(
      c,
      r.map((e) => (e.actorId === actor ? { ...e, approved: true } : e)),
    );
  }
}

class InMemoryMetaStore implements CampaignMetaStore {
  readonly metas = new Map<string, CampaignMeta>();
  get(c: CampaignId): CampaignMeta | undefined {
    return this.metas.get(c);
  }
  set(c: CampaignId, meta: CampaignMeta): void {
    this.metas.set(c, meta);
  }
}

const event = (over: Partial<CommandEvent> = {}): CommandEvent => ({
  name: "set-roster",
  invokerId: "owner-1",
  channelId: "chan-main",
  options: { player1: "user-alice", player2: "user-bob" },
  ...over,
});

function makeHandler() {
  const roster = new InMemoryRosterStore();
  const meta = new InMemoryMetaStore();
  const replies: string[] = [];
  const handler = createSetRosterHandler({
    rosterStore: roster,
    metaStore: meta,
    resolveCampaign: () => campaignId("mine-01"),
    resolveActor: (playerId) => actorId(`actor-${playerId}`),
    reply: async (text) => {
      replies.push(text);
    },
  });
  return { roster, meta, replies, handler };
}

describe("setRoster handler", () => {
  test("auto-includes the invoker plus one unapproved human entry per @'d player", async () => {
    const h = makeHandler();
    await h.handler(event()); // invoker owner-1, players user-alice + user-bob

    const entries = h.roster.get(campaignId("mine-01"));
    expect(entries).toBeDefined();
    // The invoker (owner) is auto-added first, then the @'d players (deduped).
    expect(entries).toHaveLength(3);
    expect(entries?.map((e) => e.actorId)).toEqual([
      actorId("actor-owner-1"),
      actorId("actor-user-alice"),
      actorId("actor-user-bob"),
    ]);
    expect(entries?.every((e) => e.kind === "human")).toBe(true);
    expect(entries?.every((e) => e.approved === false)).toBe(true);
  });

  test("with no @'d players, the roster is just the invoker (solo owner-as-player)", async () => {
    const h = makeHandler();
    await h.handler(event({ invokerId: "solo", options: {} }));

    const entries = h.roster.get(campaignId("mine-01"));
    expect(entries?.map((e) => e.actorId)).toEqual([actorId("actor-solo")]);
  });

  test("persists the invoking owner so isOwner has a stored owner to check", async () => {
    const h = makeHandler();
    await h.handler(event({ invokerId: "owner-1" }));

    expect(h.meta.get(campaignId("mine-01"))?.ownerId).toBe("owner-1");
  });

  test("bootstrap: first caller of an unclaimed campaign becomes owner", async () => {
    const h = makeHandler();
    await h.handler(event({ invokerId: "first-mover" }));

    expect(h.meta.get(campaignId("mine-01"))?.ownerId).toBe("first-mover");
    // first-mover (auto-included) + user-alice + user-bob
    expect(h.roster.get(campaignId("mine-01"))).toHaveLength(3);
    expect(h.replies[0]).toContain("owner");
  });

  test("once claimed, a non-owner cannot change the roster (denied, unchanged)", async () => {
    const h = makeHandler();
    await h.handler(event({ invokerId: "owner-1", options: { player1: "user-alice" } }));
    const after1 = h.roster.get(campaignId("mine-01"));

    await h.handler(event({ invokerId: "intruder", options: { player1: "user-evil" } }));

    // Owner unchanged; roster unchanged; intruder told off.
    expect(h.meta.get(campaignId("mine-01"))?.ownerId).toBe("owner-1");
    expect(h.roster.get(campaignId("mine-01"))).toEqual(after1);
    expect(h.replies.at(-1)).toContain("owner");
  });

  test("the owner may change the roster again after claiming", async () => {
    const h = makeHandler();
    await h.handler(event({ invokerId: "owner-1", options: { player1: "user-alice" } }));
    await h.handler(
      event({ invokerId: "owner-1", options: { player1: "user-alice", player2: "user-bob" } }),
    );

    // owner-1 (auto-included) + user-alice + user-bob
    expect(h.roster.get(campaignId("mine-01"))).toHaveLength(3);
    expect(h.meta.get(campaignId("mine-01"))?.ownerId).toBe("owner-1");
  });

  test("#67 re-declaring keeps AI seats and a re-listed player's 过审 status", async () => {
    const h = makeHandler();
    const camp = campaignId("mine-01");
    h.roster.set(camp, [
      {
        actorId: actorId("actor-owner-1"),

        kind: "human",
        approved: true,
      },
      { actorId: actorId("ai:战士"), kind: "ai", approved: true },
    ]);
    h.meta.set(camp, { ownerId: "owner-1" });
    await h.handler(event({ options: { player1: "user-alice" } }));
    expect(h.roster.get(camp)).toEqual([
      {
        actorId: actorId("actor-owner-1"),

        kind: "human",
        approved: true,
      },
      {
        actorId: actorId("actor-user-alice"),

        kind: "human",
        approved: false,
      },
      { actorId: actorId("ai:战士"), kind: "ai", approved: true },
    ]);
  });
});

describe("#117 a second player takes their own seat", () => {
  test("anyone may seat themselves; only themselves; the owner's re-listing keeps them", async () => {
    const h = makeHandler();
    await h.handler(event({ options: {} })); // owner-1 opens and claims
    await h.handler(event({ invokerId: "bob", options: {} }));
    expect(h.replies.at(-1)).toContain("你已入座");
    await h.handler(event({ invokerId: "bob", options: {} }));
    expect(h.replies.at(-1)).toContain("已经在名单里");
    await h.handler(event({ invokerId: "eve", options: { player1: "mallory" } }));
    expect(h.replies.at(-1)).toContain("只有本团的 owner 能把别人加进名单");
    // The owner names someone else: bob keeps his seat.
    await h.handler(event({ options: { player1: "carol" } }));
    const ids = h.roster.get(campaignId("mine-01"))!.map((e) => e.actorId);
    expect(ids).toEqual(["actor-owner-1", "actor-carol", "actor-bob"]);
  });
});
