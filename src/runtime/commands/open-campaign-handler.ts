import type { CampaignId } from "../../domain/ids.js";
import { onShelfOf, type LibraryEntry, type ScenarioLibrary } from "../../ports/scenario-store.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";

/**
 * open-campaign-handler.ts — 「用这本开团」(ADR-0020 #136): a campaign starts
 * from a book on the invoker's shelf, at the version they picked (the latest
 * when none). The book decides the rule system; the invoker owns the new
 * campaign and is seated in it; their page goes to it.
 */
export interface OpenCampaignDeps {
  readonly library: ScenarioLibrary;
  /** Make the campaign from this version of the book; returns its id. */
  readonly open: (owner: string, book: LibraryEntry) => CampaignId;
  /** Send the invoker's page to the new campaign. */
  readonly goto: (campaign: CampaignId) => void;
  readonly reply: (text: string) => Promise<void>;
}

export function createOpenCampaignHandler(deps: OpenCampaignDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const id = event.options["book"];
    const raw = event.options["version"];
    const version = raw === undefined || raw === "" ? undefined : Number(raw);
    const book =
      id === undefined || (version !== undefined && !Number.isInteger(version))
        ? undefined
        : deps.library.get(id, version);
    // Someone else's private book is not on this shelf: say only that it isn't there.
    if (!book || !onShelfOf(book, event.invokerId)) {
      await deps.reply("书架上没有这本。");
      return;
    }
    deps.goto(deps.open(event.invokerId, book));
  };
}
