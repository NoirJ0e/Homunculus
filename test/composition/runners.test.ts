import { describe, expect, test } from "vite-plus/test";
import { postAssistantText } from "../../src/composition/runners.js";

/**
 * Regression for the live "[ready] 但完全没反应" bug: the conversational writing-assistant /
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
        { type: "assistant", message: { content: [{ type: "text", text: "想写什么基调的本？" }] } },
        { type: "assistant", message: { content: [{ type: "text", text: "好的，开始写…" }] } },
      ]),
      (t) => void posts.push(t),
    );
    expect(posts).toEqual(["想写什么基调的本？", "好的，开始写…"]);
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
