/**
 * live-roll.ts — does the real DM ask the player to roll plain dice (#150
 * `call_roll`) where the rules say the player rolls them, with forced checks:
 * (A) a failed 理智 check at the cages → 理智损失; (B) a pistol shot that hits
 * (a regular success) → its damage. Prints the tool calls up to the DM's next
 * narration or nomination of the player.
 *
 *   node --env-file=.env --import vite-plus/register scripts/eval/live-roll.ts
 */
import { CHECK_SCENARIOS } from "./check-scenarios.js";
import { carryOn } from "./harness.js";

const scenario = (id: string) => CHECK_SCENARIOS.find((s) => s.id === id)!;
const cases = [
  { label: "A：理智检定失败 → 理智损失", id: "either-cages-sanity", skill: "理智", tier: "fail" },
  {
    label: "B：开枪命中 → 伤害",
    id: "diaomin-shoot-butler",
    skill: "射击（手枪）",
    tier: "regular",
  },
];
for (const c of cases) {
  const out = await carryOn(scenario(c.id), { skill: c.skill, tier: c.tier });
  const rolls = out.toolCalls.filter((t) => t.name === "call_roll");
  console.log(`=== ${c.label}：${rolls.length > 0 ? "✓ 叫了 call_roll" : "✗ 没叫 call_roll"}`);
  console.log(
    "工具：",
    out.toolCalls.map((t) => `${t.name} ${JSON.stringify(t.args)}`).join(" | "),
  );
  console.log("叙述：", out.narration.slice(0, 300));
}
