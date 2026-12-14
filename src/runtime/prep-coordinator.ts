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

export interface PrepCoordinatorDeps {
  readonly library: ScenarioLibrary;
  readonly store: CampaignScenarioStore;
  readonly quickPrep: (seed: PrepSeed) => Promise<Scenario | undefined>;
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
    choice: { readonly libraryId: string } | { readonly seed: PrepSeed },
  ): Promise<void> => {
    if ("libraryId" in choice) {
      if (!copyIn(campaign, choice.libraryId))
        deps.store.setStatus(campaign, {
          state: "failed",
          reason: `母本库里没有「${choice.libraryId}」。`,
        });
      return;
    }
    deps.store.setStatus(campaign, {
      state: "prepping",
      mode: "quick",
      since: deps.now().toISOString(),
    });
    deps.announce(
      campaign,
      "📝 正在备团（快速模式，需要几分钟）。好了会在这里说一声；这期间可以先开卡。",
    );
    let scenario: Scenario | undefined;
    try {
      scenario = await deps.quickPrep(choice.seed);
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
      mode: "quick",
      premise: choice.seed.premise,
      scenario,
    });
    copyIn(campaign, id, true);
  };

  return { start };
}
