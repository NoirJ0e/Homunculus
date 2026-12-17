import type { ActorId, CampaignId } from "../../domain/ids.js";
import type { RosterEntry } from "../../domain/card-lifecycle.js";
import type { RosterStore } from "../../ports/roster-store.js";
import type { CampaignMetaStore } from "../../ports/campaign-meta-store.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * set-roster-handler.ts — the `/set-roster` handler (ADR-0012; #33), wired into
 * #31's router as the owner-scoped `set-roster` registration. The router's gate
 * already restricts it to the campaign owner; this handler does the declared
 * party write:
 *
 *   1. resolve the campaign the command targets (channel → campaign);
 *   2. write ONE unapproved `human` roster entry per @'d player (RosterStore);
 *   3. persist the invoking OWNER (CampaignMetaStore) so the real `isOwner`
 *      authority predicate has a stored owner to check — owner-capture at
 *      provisioning is the proper home and is a flagged follow-up.
 *
 * Headless: stores + reply + the id resolvers are injected seams.
 */

export interface SetRosterDeps {
  readonly rosterStore: RosterStore;
  readonly metaStore: CampaignMetaStore;
  /** Resolve the campaign the command targets (channel → campaign). */
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  /** Map a player id to the actor id its seat will bind to. */
  readonly resolveActor: (playerId: string) => ActorId;
  /** Reply to the invoker (live: interaction reply; tests: recording stub). */
  readonly reply: (text: string) => Promise<void>;
}

/**
 * Collect player ids from the `player1`..`player5` options, de-duplicated, in
 * order; absent options are skipped. (The single-player page sends none — the
 * invoker seats themself.)
 */
function parsePlayers(options: Record<string, string>): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const raw = options[`player${i}`];
    if (raw === undefined) continue;
    const id = raw.trim();
    if (id.length > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function createSetRosterHandler(deps: SetRosterDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const campaign = deps.resolveCampaign(event);

    // BOOTSTRAP ownership (set-roster is scope "any", see command-set.ts): the
    // first caller of an unclaimed campaign becomes its owner; afterward only
    // that owner may change the roster. This is the entry that breaks the
    // owner-scope deadlock (every other owner command needs a stored owner).
    const meta = deps.metaStore.get(campaign);
    const existing = deps.rosterStore.get(campaign) ?? [];
    if (meta !== undefined && meta.ownerId !== event.invokerId) {
      // #117 — anyone may take a seat at someone else's table (入座), but only
      // their own: naming other players stays the owner's.
      if (parsePlayers(event.options).length > 0) {
        await deps.reply("只有本团的 owner 能把别人加进名单；你可以自己「入座」。");
        return;
      }
      const me = deps.resolveActor(event.invokerId);
      if (existing.some((e) => e.actorId === me)) {
        await deps.reply("你已经在名单里了。");
        return;
      }
      deps.rosterStore.set(campaign, [
        ...existing,
        { actorId: me, kind: "human", approved: false },
      ]);
      await deps.reply("你已入座（待开卡过审）。开卡或带卡入座、过审后，等主人开场。");
      return;
    }

    // The invoker (owner) is a player by default (blindbox, ADR-0007) — auto-add
    // them so they never have to pick themselves in the @-picker (which may not
    // surface self in a fresh server). @'d players are added alongside; deduped.
    const ids = [event.invokerId, ...parsePlayers(event.options)].filter(
      (id, i, all) => all.indexOf(id) === i,
    );
    // Re-declaring the humans keeps what is already settled: a re-listed
    // player's 过审 status, every AI seat (#67 — it used to wipe both), and
    // anyone who took their own seat (#117 — they used to be dropped).
    const named: RosterEntry[] = ids.map((playerId) => {
      const actorId = deps.resolveActor(playerId);
      const prior = existing.find((e) => e.actorId === actorId && e.kind === "human");
      return { actorId, kind: "human", approved: prior?.approved ?? false };
    });
    const seated = existing.filter(
      (e) => e.kind === "human" && !named.some((n) => n.actorId === e.actorId),
    );
    const entries = [...named, ...seated, ...existing.filter((e) => e.kind === "ai")];

    deps.rosterStore.set(campaign, entries);
    const claimed = meta === undefined;
    if (claimed) deps.metaStore.set(campaign, { ownerId: event.invokerId });

    await deps.reply(
      `名单已登记：${ids.length} 名玩家（含你自己，待开卡过审）。` +
        `${claimed ? "你已成为本团 owner。" : ""}` +
        "各自「开卡」过审后，主人点「开场」。",
    );
  };
}
