/**
 * sample-chargen.ts — open a few AI teammates with the LIVE staged chargen (#82)
 * and print each card + the path it took + the real verifier's verdict, for
 * iterating on the prompt (src/adapters/agent-sdk/chargen-prompt.ts).
 *
 *   node --env-file=.env --import vite-plus/register scripts/sample-chargen.ts
 */
import { actorId } from "../src/domain/ids.js";
import { createAiChargen } from "../src/adapters/agent-sdk/chargen-agent.js";
import { createCardVerifierLlm } from "../src/adapters/agent-sdk/card-llm-seams.js";
import { renderCard } from "../src/adapters/agent-sdk/card-verifier-prompt.js";
import type { CampaignLegality } from "../src/runtime/card-verifier.js";
import { useAgentModel } from "../src/adapters/agent-sdk/sdk-runner.js";

useAgentModel(process.env.AGENT_MODEL || "claude-sonnet-5-5");

const SAMPLES: { request?: string; era: string; tone: string }[] = [
  { request: "我想要个战士", era: "1920 年代 美国阿卡姆", tone: "克系恐怖" },
  { request: "我想要个多金的侦探", era: "1925 年上海", tone: "黑色悬疑" },
  { request: "来个胆小但博学的图书管理员", era: "1920 年代 美国阿卡姆", tone: "克系恐怖" },
  { era: "北宋汴京", tone: "志怪" },
];

const verifier = createCardVerifierLlm();

async function sample(i: number, s: (typeof SAMPLES)[number]): Promise<string> {
  const calls: string[] = [];
  let revision = "";
  const chargen = createAiChargen({
    onMessage: (m) => {
      const msg = m as {
        type?: string;
        message?: { content?: { type: string; name?: string; input?: unknown }[] };
      };
      if (msg.type !== "assistant") return;
      for (const b of msg.message?.content ?? []) {
        if (b.type !== "tool_use") continue;
        const name = b.name?.replace("mcp__chargen__", "") ?? "";
        calls.push(name === "choose_characteristics" ? `${name}${JSON.stringify(b.input)}` : name);
        if (name === "revise_persona") revision = JSON.stringify(b.input);
      }
    },
  });
  const legality: CampaignLegality = {
    system: "coc7",
    era: s.era,
    tone: s.tone,
    bespokeRules: {},
    exceptions: [],
  };
  const t0 = Date.now();
  const card = await chargen({
    actorId: actorId(`ai-sample-${i}`),
    legality,
    ...(s.request && { request: s.request }),
  });
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if (!card)
    return `## 样例 ${i}（${s.request ?? "无要求"} / ${s.era}）\n❌ 没交卡（${secs}s）\n工具调用：${calls.join(" → ")}`;
  const verdict = await verifier.adjudicate(card, legality);
  return [
    `## 样例 ${i}（${s.request ?? "无要求"} / ${s.era} / ${s.tone}）  ${secs}s`,
    `路径：${calls.join(" → ")}`,
    ...(revision ? [`修人设：${revision}`] : []),
    renderCard(card),
    `审卡：${verdict.passed ? "✅ 通过" : "❌ 不通过"} — ${verdict.feedback}`,
  ].join("\n");
}

const out = await Promise.all(SAMPLES.map((s, i) => sample(i + 1, s)));
console.log(out.join("\n\n"));
