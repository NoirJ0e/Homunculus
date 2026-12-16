import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postAssistantText, buildCampaignBrief } from "../../src/composition/runners.js";
import { genesisCampaign } from "../../src/genesis/campaign-genesis.js";
import { FileCampaignStore } from "../../src/adapters/store/file-campaign-store.js";
import { campaignId } from "../../src/domain/ids.js";

/**
 * Regression for the live "[ready] 但完全没反应" bug: the conversational concierge /
 * card-creation runners drained their query stream but never posted the model's
 * replies, so they ran invisibly. `postAssistantText` does the posting; pinned
 * headless here (fake stream + recording sink, no SDK).
 */
async function* fakeStream(msgs: readonly unknown[]): AsyncIterable<unknown> {
  for (const m of msgs) yield m;
}

describe("postAssistantText", () => {
  test("posts each assistant text block, in order", async () => {
    const posts: string[] = [];
    await postAssistantText(
      fakeStream([
        { type: "assistant", message: { content: [{ type: "text", text: "想跑什么基调的团？" }] } },
        { type: "assistant", message: { content: [{ type: "text", text: "好的，建团中…" }] } },
      ]),
      (t) => void posts.push(t),
    );
    expect(posts).toEqual(["想跑什么基调的团？", "好的，建团中…"]);
  });

  test("skips non-text blocks, blank text, and non-assistant messages", async () => {
    const posts: string[] = [];
    await postAssistantText(
      fakeStream([
        { type: "system" },
        {
          type: "assistant",
          message: {
            content: [
              { type: "tool_use" },
              { type: "text", text: "   " },
              { type: "text", text: "真正的回复" },
            ],
          },
        },
        { type: "result" },
      ]),
      (t) => void posts.push(t),
    );
    expect(posts).toEqual(["真正的回复"]);
  });
});

describe("buildCampaignBrief", () => {
  test("carries the campaign's secretTruth + opening milestone so the AIDM narrates on-theme", () => {
    const bible = genesisCampaign({
      premise: "沉船湾海底的古老诅咒正在苏醒",
      tone: "克系恐怖",
      desiredClimax: "潜入沉船核心斩断诅咒之源",
      levelBand: [1, 5],
      system: "coc7",
    });

    const brief = buildCampaignBrief(bible);

    // The AIDM-private 底牌 (premise/tone) reaches the brief — no more generic tavern.
    expect(brief).toContain("沉船湾海底的古老诅咒正在苏醒");
    expect(brief).toContain("克系恐怖");
    // And the opening milestone's cue is included to anchor the first scene.
    const opening = bible.milestones[0];
    expect(opening).toBeDefined();
    if (opening) expect(brief).toContain(opening.enterCue);
  });

  describe("restart semantics (persistent CampaignStore)", () => {
    let dataDir: string;

    beforeEach(() => {
      dataDir = mkdtempSync(join(tmpdir(), "homunculus-runners-"));
    });

    afterEach(() => {
      rmSync(dataDir, { recursive: true, force: true });
    });

    test("the AIDM brief is built from the bible read back through a FRESH store (survives restart)", () => {
      const camp = campaignId("camp:sunken");
      const bible = genesisCampaign({
        premise: "沉船湾海底的古老诅咒正在苏醒",
        tone: "克系恐怖",
        desiredClimax: "潜入沉船核心斩断诅咒之源",
        levelBand: [1, 5],
        system: "coc7",
      });

      // A prior process writes the bible to disk…
      new FileCampaignStore(dataDir).set(camp, bible);
      // …and after a restart, a brand-new store reads it back from disk.
      const reloaded = new FileCampaignStore(dataDir).get(camp);
      expect(reloaded).toBeDefined();

      // The AIDM runner builds its brief from exactly that round-tripped bible.
      const brief = buildCampaignBrief(reloaded!);
      expect(brief).toContain("沉船湾海底的古老诅咒正在苏醒");
      expect(brief).toContain("克系恐怖");
      const opening = reloaded!.milestones[0];
      expect(opening).toBeDefined();
      if (opening) expect(brief).toContain(opening.enterCue);
    });
  });
});
