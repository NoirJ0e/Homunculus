import type { CampaignId } from "../../domain/ids.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * re-prep-handler.ts — 「重新备团」(#119): a failed prep used to leave the
 * campaign unable to ever open. The owner can try again — the same ask, in
 * another mode, or with a library 母本 instead. Not once the table is running.
 */
export interface RePrepDeps {
  readonly resolveCampaign: (event: CommandEvent) => CampaignId;
  readonly isStarted: (event: CommandEvent) => boolean;
  readonly retry: (
    campaign: CampaignId,
    change: { readonly mode?: "quick" | "full"; readonly libraryId?: string },
  ) => string;
  readonly reply: (text: string) => Promise<void>;
}

export function createRePrepHandler(deps: RePrepDeps): CommandHandler {
  return async (event) => {
    if (deps.isStarted(event)) {
      await deps.reply("已经开场了，不能重新备团。");
      return;
    }
    const mode = event.options["mode"];
    const libraryId = event.options["libraryId"];
    await deps.reply(
      deps.retry(deps.resolveCampaign(event), {
        ...((mode === "quick" || mode === "full") && { mode }),
        ...(libraryId !== undefined && libraryId !== "" && { libraryId }),
      }),
    );
  };
}
