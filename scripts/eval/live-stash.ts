/**
 * live-stash.ts — one live run of 「暂存的大成功」 (#140) against the real DM,
 * with forced dice: (A) a critical on a dead end → does the DM grant one?
 * (B) holding one, a hard check reaching only a regular success → offer →
 * use it → does the DM get (and narrate) the raised result, and is it spent?
 *
 *   node --env-file=.env --import vite-plus/register scripts/eval/live-stash.ts
 */
import { MemoryResourceStore } from "../../src/adapters/store/memory.js";
import { stashedCritical } from "../../src/rules/house/stashed-critical.js";
import { CHECK_SCENARIOS } from "./check-scenarios.js";
import { carryOn } from "./harness.js";
import { HUMAN } from "./table-state.js";
import type { EvalScenario } from "./types.js";

const rule = {
  id: stashedCritical.id,
  version: stashedCritical.version,
  label: stashedCritical.label,
  text: stashedCritical.text,
  mechanical: true as const,
};
const scenario = (id: string) => CHECK_SCENARIOS.find((s) => s.id === id)!;
/** Every table the harness seats gets a fresh campaign id; holdings are per
 *  campaign, so look across all of them. */
const held = (r: MemoryResourceStore) =>
  JSON.stringify([...(r as unknown as { docs: Map<string, unknown> }).docs.values()]);

// (A) a critical on a dead end.
if (!process.env.ONLY_B) {
  const resources = new MemoryResourceStore();
  const s = scenario("deadend-accountant-room");
  const out = await carryOn(
    s,
    { skill: "侦查", tier: "critical" },
    {
      houseRules: [rule],
      resources,
    },
  );
  console.log("=== A：死胡同上的大成功");
  console.log(
    "工具：",
    out.toolCalls.map((t) => `${t.name} ${JSON.stringify(t.args)}`).join(" | "),
  );
  console.log("叙述：", out.narration.slice(0, 400));
  console.log("存货：", held(resources));
}

// (B) holding one; a hard 潜行 that only reaches a regular success.
{
  const resources = new MemoryResourceStore();
  const base = scenario("roll-sneak-office-night");
  const s: EvalScenario = {
    ...base,
    outcome: { skill: "潜行", tier: "face:30", difficulty: "hard" },
  };
  const posts: string[] = [];
  const tools: string[] = [];
  // Every campaign the harness makes starts with one in hand.
  const orig = resources.get.bind(resources);
  resources.get = (c) => orig(c) ?? { [HUMAN]: { [stashedCritical.id]: 1 } };
  console.log("\n=== B：困难潜行（45）掷 30：到了普通成功、没到困难，用掉存货");
  try {
    const out = await carryOn(
      s,
      { skill: "潜行", tier: "face:30" },
      {
        houseRules: [rule],
        resources,
        choose: true,
        timeoutMs: 240_000,
        onPost: (p) => posts.push(`${p.actorId}：${p.prose}`),
        onMessage: (m) => {
          const msg = m as {
            type?: string;
            message?: { content?: { type?: string; name?: string; input?: unknown }[] };
          };
          if (msg.type === "assistant")
            for (const b of msg.message?.content ?? [])
              if (b.type === "tool_use")
                tools.push(
                  `${b.name?.replace(/^mcp__\w+?__/, "")} ${JSON.stringify(b.input).slice(0, 120)}`,
                );
        },
      },
    );
    console.log("叙述：", out.narration.slice(0, 400));
  } catch (e) {
    console.log("出错：", (e as Error).message);
  }
  console.log("桌上：\n" + posts.map((p) => "  " + p.slice(0, 200)).join("\n"));
  console.log("工具：\n" + tools.map((t) => "  " + t).join("\n"));
  console.log("存货（用掉后应为 0）：", held(resources));
}
process.exit(0);
