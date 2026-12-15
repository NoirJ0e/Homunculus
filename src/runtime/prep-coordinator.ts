import type { CampaignId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import type { CampaignScenarioStore, ScenarioLibrary } from "../ports/scenario-store.js";

/**
 * prep-coordinator.ts — gets a campaign its scenario (ADR-0017, #93): either a
 * copy of a 母本 already in the library, or a new one written by the prep
 * agent in the background (minutes) — saved to the library, then copied in.
 * The campaign's status says where it stands; the table is told when it lands.
 */
export interface PrepSeed {
  readonly premise: string;
  readonly tone: string;
  readonly desiredClimax: string;
}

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

export interface PrepCoordinatorDeps {
  readonly library: ScenarioLibrary;
  readonly store: CampaignScenarioStore;
  readonly quickPrep: (seed: PrepSeed) => Promise<Scenario | undefined>;
  /** #99 — the specialists' relay; reports each stage. */
  readonly fullPrep?: (
    seed: PrepSeed,
    onStage: (label: string, index: number, of: number) => void,
  ) => Promise<Scenario | undefined>;
  /** #95 — tailor a 母本 to the table (live: the adaptation agent). */
  readonly adapt?: (
    master: Scenario,
    party: readonly AdaptMember[],
  ) => Promise<Scenario | undefined>;
  /** Tell the campaign's table (a system post). */
  readonly announce: (campaign: CampaignId, text: string) => void;
  readonly newId: () => string;
  readonly now: () => Date;
  readonly onError?: (campaign: CampaignId, error: unknown) => void;
}

export function createPrepCoordinator(deps: PrepCoordinatorDeps) {
  const copyIn = (campaign: CampaignId, id: string, fresh = false): boolean => {
    const entry = deps.library.get(id);
    if (!entry) return false;
    deps.store.setScenario(campaign, entry.scenario);
    deps.store.setStatus(campaign, { state: "ready", title: entry.title, from: entry.id });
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
      | { readonly libraryId: string }
      | { readonly seed: PrepSeed; readonly mode?: "quick" | "full" },
  ): Promise<void> => {
    if ("libraryId" in choice) {
      if (!copyIn(campaign, choice.libraryId))
        deps.store.setStatus(campaign, {
          state: "failed",
          reason: `母本库里没有「${choice.libraryId}」。`,
        });
      return;
    }
    const full = "mode" in choice && choice.mode === "full" && deps.fullPrep !== undefined;
    const mode = full ? "full" : "quick";
    const since = deps.now().toISOString();
    deps.store.setStatus(campaign, { state: "prepping", mode, since });
    deps.announce(
      campaign,
      full
        ? "📝 正在完整备团：专家组逐步写、刁民红队推演、主编统稿，大约半小时到一小时。好了会在这里说一声；这期间可以先开卡。"
        : "📝 正在备团（快速模式，需要几分钟）。好了会在这里说一声；这期间可以先开卡。",
    );
    let scenario: Scenario | undefined;
    try {
      scenario = full
        ? await deps.fullPrep!(choice.seed, (label, i, of) =>
            deps.store.setStatus(campaign, {
              state: "prepping",
              mode,
              since,
              stage: `${label} ${i}/${of}`,
            }),
          )
        : await deps.quickPrep(choice.seed);
    } catch (e) {
      deps.onError?.(campaign, e);
    }
    if (!scenario) {
      deps.store.setStatus(campaign, {
        state: "failed",
        reason: "备团 agent 没能写出通过校验的模组。",
      });
      deps.announce(campaign, "⚠️ 备团失败：没能写出通过校验的模组。");
      return;
    }
    const id = deps.newId();
    deps.library.save({
      id,
      title: scenario.title,
      createdAt: deps.now().toISOString(),
      mode,
      premise: choice.seed.premise,
      scenario,
    });
    copyIn(campaign, id, true);
  };

  /**
   * #95 — tailor the campaign's scenario to this table. Always from the
   * library 母本 (a re-adaptation after the table changed starts clean). A
   * failure keeps the 母本, so the table can still play.
   */
  const adapt = async (campaign: CampaignId, party: readonly AdaptMember[]): Promise<void> => {
    const st = deps.store.status(campaign);
    if (st?.state !== "ready" || !deps.adapt) return;
    const master = deps.library.get(st.from)?.scenario ?? deps.store.scenario(campaign);
    if (!master) return;
    const base = { title: st.title, from: st.from };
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

  return { start, adapt };
}
