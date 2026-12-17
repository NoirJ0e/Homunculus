import type { CampaignId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import type {
  CampaignScenarioStore,
  PrepStatus,
  ScenarioLibrary,
} from "../ports/scenario-store.js";

/**
 * prep-coordinator.ts — gets a campaign its scenario (ADR-0017, ADR-0020): a
 * copy of the version of the book it was opened from, later tailored to the
 * table's cards. A campaign never writes its own book — that is the writing
 * assistant's, for the shelf (book-writer.ts). The campaign's status says
 * where it stands; the table is told when it lands.
 */

/** One investigator at the table, as the adaptation reads them. */
export interface AdaptMember {
  readonly actorId: string;
  readonly name: string;
  readonly human: boolean;
  readonly background?: string;
  readonly temperament: string;
  readonly goals: readonly string[];
  /** What they are strong at, as their system says (CoC: occupation and skills
   *  of 50+) — what this table can do, without the noise of base values. */
  readonly sheet: readonly string[];
}

/** The table's identity for "adapted for this table?" — sorted actor ids. */
export const partyKey = (party: readonly { readonly actorId: string }[]): string[] =>
  party.map((m) => m.actorId).sort();

/**
 * Whether a campaign's scenario keeps it from opening. The DM runs only a
 * scenario (ADR-0020), so a campaign without one can't open: its book
 * couldn't be copied in, or it is from before ADR-0020 and never got one.
 * There is nothing to retry — the way out is a new campaign from the shelf.
 * `ready` is not decided here: it may still need adapting to the table.
 */
export function prepBlocksStart(st: PrepStatus | undefined): string | undefined {
  if (st?.state === "adapting") return "团本正在按这桌的卡改编，好了会在牌桌上说一声，到时再开场。";
  if (st?.state === "ready") return undefined;
  const why = st?.state === "failed" ? `团本没备成（${st.reason}）` : "这一团没有团本";
  return `${why}，开不了场。回首页从书架选一本，开一场新团。`;
}

export interface PrepCoordinatorDeps {
  readonly library: ScenarioLibrary;
  readonly store: CampaignScenarioStore;
  /** #95 — tailor a 母本 to the table (live: the adaptation agent). */
  readonly adapt?: (
    master: Scenario,
    party: readonly AdaptMember[],
  ) => Promise<Scenario | undefined>;
  /** Tell the campaign's table (a system post). */
  readonly announce: (campaign: CampaignId, text: string) => void;
  readonly onError?: (campaign: CampaignId, error: unknown) => void;
}

export function createPrepCoordinator(deps: PrepCoordinatorDeps) {
  /** Copy one version of a book in (the latest when none is named); the
   *  campaign keeps that version from now on (ADR-0020). */
  const start = (
    campaign: CampaignId,
    choice: { readonly libraryId: string; readonly version?: number },
  ): void => {
    const entry = deps.library.get(choice.libraryId, choice.version);
    if (!entry) {
      deps.store.setStatus(campaign, {
        state: "failed",
        reason: `母本库里没有「${choice.libraryId}」。`,
      });
      return;
    }
    deps.store.setScenario(campaign, entry.scenario);
    deps.store.setStatus(campaign, {
      state: "ready",
      title: entry.title,
      from: entry.id,
      version: entry.version,
    });
    deps.announce(campaign, `📜 团本已就绪：《${entry.title}》（来自母本库）。`);
  };

  /**
   * #95 — tailor the campaign's scenario to this table. Always from the
   * library 母本 (a re-adaptation after the table changed starts clean). A
   * failure keeps the 母本, so the table can still play.
   */
  const adapt = async (campaign: CampaignId, party: readonly AdaptMember[]): Promise<void> => {
    const st = deps.store.status(campaign);
    if (st?.state !== "ready" || !deps.adapt) return;
    // The version this campaign was opened with, not the book's latest.
    const master = deps.library.get(st.from, st.version)?.scenario ?? deps.store.scenario(campaign);
    if (!master) return;
    const base = { title: st.title, from: st.from, version: st.version };
    deps.store.setStatus(campaign, { state: "adapting", ...base });
    deps.announce(
      campaign,
      `🪡 正在根据这桌的卡改编《${st.title}》（几分钟）。好了会在这里说一声，再开场。`,
    );
    let adapted: Scenario | undefined;
    try {
      adapted = await deps.adapt(master, party);
    } catch (e) {
      deps.onError?.(campaign, e);
    }
    const key = partyKey(party);
    if (!adapted) {
      deps.store.setScenario(campaign, master);
      deps.store.setStatus(campaign, { state: "ready", ...base, adaptedFor: key, unadapted: true });
      deps.announce(campaign, "⚠️ 改编没成，这一团按母本原样跑。可以开场了。");
      return;
    }
    deps.store.setScenario(campaign, adapted);
    deps.store.setStatus(campaign, { state: "ready", ...base, adaptedFor: key });
    const names = (adapted.hooks ?? []).map((h) => h.name);
    deps.announce(
      campaign,
      `🪡 改编完成：${[...new Set(names)].join("、")} 都和这个故事有了牵连。可以开场了。`,
    );
  };

  /**
   * #119 — after a restart nothing is running: an adaptation that was
   * mid-way goes back to the unadapted copy (the next 开场 adapts again). A
   * campaign from before ADR-0020 that was writing its own book is settled
   * as failed — nothing writes it any more.
   */
  const recover = (campaigns: readonly CampaignId[]): void => {
    for (const campaign of campaigns) {
      const st = deps.store.status(campaign);
      if ((st?.state as string | undefined) === "prepping")
        deps.store.setStatus(campaign, {
          state: "failed",
          reason: "备团进行到一半时程序重启了。",
        });
      if (st?.state === "adapting")
        deps.store.setStatus(campaign, {
          state: "ready",
          title: st.title,
          from: st.from,
          version: st.version,
        });
    }
  };

  return { start, adapt, recover };
}
