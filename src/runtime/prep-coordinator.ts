import type { CampaignId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import type {
  CampaignScenarioStore,
  PrepReport,
  PrepSeedRecord,
  PrepStatus,
  ScenarioLibrary,
} from "../ports/scenario-store.js";

/**
 * prep-coordinator.ts — gets a campaign its scenario (ADR-0017, #93): either a
 * copy of a 母本 already in the library, or a new one written by the prep
 * agent in the background (minutes) — saved to the library, then copied in.
 * The campaign's status says where it stands; the table is told when it lands.
 */
export type PrepSeed = PrepSeedRecord;

/** One investigator at the table, as the adaptation reads them. */
export interface AdaptMember {
  readonly actorId: string;
  readonly name: string;
  readonly human: boolean;
  readonly occupation?: string;
  readonly background?: string;
  readonly temperament: string;
  readonly goals: readonly string[];
  readonly skills: Readonly<Record<string, number>>;
}

/** The table's identity for "adapted for this table?" — sorted actor ids. */
export const partyKey = (party: readonly { readonly actorId: string }[]): string[] =>
  party.map((m) => m.actorId).sort();

/**
 * ADR-0019 #130 — whether a campaign's prep keeps it from opening. The rule:
 * a campaign whose system preps waits for its scenario while it is written or
 * tailored; after a failure that can be retried it waits for 「重新备团」 (the
 * reason and the way out are said — never a silent table). A failure with
 * nothing to retry, or no prep at all (a system without it), opens on the
 * template spine (ADR-0007): every campaign has a bible to steer by.
 * `ready` is not decided here: it may still need adapting to the table.
 */
export function prepBlocksStart(st: PrepStatus | undefined): string | undefined {
  if (st?.state === "prepping") return "团本还在备，好了会在牌桌上说一声，到时再开场。";
  if (st?.state === "adapting") return "团本正在按这桌的卡改编，好了会在牌桌上说一声，到时再开场。";
  if (st?.state === "failed" && st.retry)
    return `团本没备成（${st.reason}），暂不能开场。点「重新备团」再试一次。`;
  return undefined;
}

export interface PrepCoordinatorDeps {
  readonly library: ScenarioLibrary;
  readonly store: CampaignScenarioStore;
  readonly quickPrep: (seed: PrepSeed) => Promise<Scenario | undefined>;
  /** #99 — the specialists' relay; reports each stage. */
  readonly fullPrep?: (
    seed: PrepSeed,
    onStage: (label: string, index: number, of: number) => void,
  ) => Promise<{ readonly scenario?: Scenario; readonly report: PrepReport }>;
  /** #95 — tailor a 母本 to the table (live: the adaptation agent). */
  readonly adapt?: (
    master: Scenario,
    party: readonly AdaptMember[],
  ) => Promise<Scenario | undefined>;
  /** Tell the campaign's table (a system post). */
  readonly announce: (campaign: CampaignId, text: string) => void;
  /** ADR-0020 — whose private shelf a book written for this campaign goes on. */
  readonly ownerOf: (campaign: CampaignId) => string;
  readonly newId: () => string;
  readonly now: () => Date;
  readonly onError?: (campaign: CampaignId, error: unknown) => void;
}

export function createPrepCoordinator(deps: PrepCoordinatorDeps) {
  /** Copy one version of a book in (the latest when none is named); the
   *  campaign keeps that version from now on (ADR-0020). */
  const copyIn = (campaign: CampaignId, id: string, version?: number, fresh = false): boolean => {
    const entry = deps.library.get(id, version);
    if (!entry) return false;
    deps.store.setScenario(campaign, entry.scenario);
    deps.store.setStatus(campaign, {
      state: "ready",
      title: entry.title,
      from: entry.id,
      version: entry.version,
    });
    deps.announce(
      campaign,
      fresh
        ? `📜 备团完成：《${entry.title}》，已存进母本库。`
        : `📜 团本已就绪：《${entry.title}》（来自母本库）。`,
    );
    return true;
  };

  /** Start the campaign's prep. Resolves when it is done (callers needn't wait). */
  const start = async (
    campaign: CampaignId,
    choice:
      | { readonly libraryId: string; readonly version?: number }
      | { readonly seed: PrepSeed; readonly mode?: "quick" | "full" },
  ): Promise<void> => {
    if ("libraryId" in choice) {
      if (!copyIn(campaign, choice.libraryId, choice.version))
        deps.store.setStatus(campaign, {
          state: "failed",
          reason: `母本库里没有「${choice.libraryId}」。`,
        });
      return;
    }
    const full = "mode" in choice && choice.mode === "full" && deps.fullPrep !== undefined;
    const mode = full ? "full" : "quick";
    const since = deps.now().toISOString();
    deps.store.setStatus(campaign, { state: "prepping", mode, since, seed: choice.seed });
    deps.announce(
      campaign,
      full
        ? "📝 正在完整备团：专家组逐步写、刁民红队推演、主编统稿，大约半小时到一小时。好了会在这里说一声；这期间可以先开卡。"
        : "📝 正在备团（快速模式，需要几分钟）。好了会在这里说一声；这期间可以先开卡。",
    );
    let scenario: Scenario | undefined;
    let report: PrepReport | undefined;
    try {
      const result = full
        ? await deps.fullPrep!(choice.seed, (label, i, of) =>
            deps.store.setStatus(campaign, {
              state: "prepping",
              mode,
              since,
              stage: `${label} ${i}/${of}`,
              seed: choice.seed,
            }),
          )
        : { scenario: await deps.quickPrep(choice.seed) };
      scenario = result.scenario;
      report = "report" in result ? result.report : undefined;
    } catch (e) {
      deps.onError?.(campaign, e);
    }
    if (!scenario) {
      deps.store.setStatus(campaign, {
        state: "failed",
        reason: ["备团 agent 没能写出通过校验的模组。", ...(report?.notes ?? [])].join(""),
        retry: { seed: choice.seed, mode },
      });
      deps.announce(campaign, "⚠️ 备团失败：没能写出通过校验的模组。");
      return;
    }
    const id = deps.newId();
    deps.library.add(
      {
        id,
        title: scenario.title,
        premise: choice.seed.premise,
        system: scenario.system,
        setting: {},
        ownerId: deps.ownerOf(campaign),
        visibility: "private",
        mode,
        createdAt: deps.now().toISOString(),
      },
      { scenario, ...(report && { report }) },
    );
    copyIn(campaign, id, 1, true);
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
   * #119 — after a restart nothing is running: a prep that was mid-way is
   * failed (with how to retry), an adaptation that was mid-way goes back to
   * the unadapted copy (the next 开场 adapts again).
   */
  const recover = (campaigns: readonly CampaignId[]): void => {
    for (const campaign of campaigns) {
      const st = deps.store.status(campaign);
      if (st?.state === "prepping")
        deps.store.setStatus(campaign, {
          state: "failed",
          reason: "备团进行到一半时程序重启了。",
          ...(st.seed && {
            retry: { seed: st.seed, mode: st.mode === "full" ? "full" : "quick" },
          }),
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

  /**
   * #119 — prep a failed campaign again: the same ask (optionally in another
   * mode), or a library 母本 instead. Returns what to tell the player.
   */
  const retry = (
    campaign: CampaignId,
    change: { readonly mode?: "quick" | "full"; readonly libraryId?: string } = {},
  ): string => {
    const st = deps.store.status(campaign);
    if (st?.state !== "failed") return "团本没有失败，不需要重新备团。";
    if (change.libraryId !== undefined) {
      void start(campaign, { libraryId: change.libraryId });
      return "好，换用母本库里的这一本。";
    }
    if (!st.retry) return "不知道原来要的是什么样的团本，没法重来；可以从母本库里换一本。";
    void start(campaign, { seed: st.retry.seed, mode: change.mode ?? st.retry.mode });
    return "好，重新备团。";
  };

  return { start, adapt, recover, retry };
}
