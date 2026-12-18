import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { RuleSystem } from "../../domain/campaign.js";
import { RULE_SYSTEMS, ruleSystem } from "../../rules/index.js";
import type { BookSeed } from "../../ports/writing-job-store.js";
import type { HouseRuleEntry } from "../../ports/house-rule-store.js";
import type { HouseRulePick } from "../../runtime/house-rules.js";

/**
 * writer-mcp.ts — the writing assistant's tools (ADR-0020 #137):
 * `write_book` hands the settled seed to the background writer. Its product
 * is a book on the player's private shelf — never a campaign.
 * ADR-0022 #148 — `list_house_rules` shows it the player's 村规, so the book
 * can recommend the ones their table uses (`write_book`'s `houseRules`).
 */
export const WRITER_TOOLS = ["mcp__writer__write_book", "mcp__writer__list_house_rules"] as const;

/** ADR-0022 #148 — the 村规 of the player the book is written for. */
export interface WriterHouseRules {
  /** The ones they can see: their own and the public ones. */
  list(): readonly HouseRuleEntry[];
  /** Whether a book of `system` may recommend these — each one they can see
   *  and that applies to it — or why not (the check of enabling them, #147). */
  check(system: RuleSystem, ids: readonly string[]): HouseRulePick;
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** A rule's DM text, cut to a line for the list. */
const gist = (dm: string) => {
  const line = dm.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
};

/** Systems the prep agents can write a book for today: those with books (#134). */
export const WRITABLE = RULE_SYSTEMS.filter((r) => r.books !== undefined);

/** Tones to give as examples: 「黑色侦探」, then each writable system's genre. */
export const toneExamples = () =>
  ["黑色侦探", ...WRITABLE.map((r) => r.vocabulary.genre)].map((t) => `「${t}」`).join("");

export function writerTools(
  write: (seed: BookSeed, mode: "quick" | "full") => string,
  rules?: WriterHouseRules,
): SdkMcpToolDefinition<any>[] {
  const system = z.enum(WRITABLE.map((r) => r.id) as [RuleSystem, ...RuleSystem[]]);
  return [
    tool(
      "write_book",
      "把和玩家聊定的本交给后台去写。玩家确认之后调用一次。写好的本会放进玩家自己的书架（私人库），不是直接开团。",
      {
        system,
        premise: z.string().describe("一句话前提：这本讲什么。也是书架上的一句话介绍，不剧透。"),
        tone: z.string().describe(`基调 / 类型（如${toneExamples()}）`),
        desiredClimax: z.string().describe("期望的高潮一拍"),
        era: z
          .string()
          .optional()
          .describe("年代与地点（如「1920 年代波士顿」）；玩家不在意就不填"),
        mode: z
          .enum(["quick", "full"])
          .describe("quick 快速（几分钟）；full 完整（专家组 + 刁民红队，半小时到一小时）"),
        houseRules: z
          .array(z.string())
          .optional()
          .describe(
            "这本推荐的村规 id（只能用 list_house_rules 列出的）；用这本开团时默认勾上。玩家没提就不填",
          ),
      },
      async (args) => {
        const sys = ruleSystem(args.system).id;
        const ids = [...new Set((args.houseRules ?? []).map((s) => s.trim()).filter(Boolean))];
        // #148 — only rules the player can see that apply to the book's system;
        // anything else stops the call with why, so it can be asked again.
        if (ids.length > 0) {
          const picked = rules?.check(sys, ids) ?? {
            ok: false as const,
            reason: "这里记不了推荐的村规。",
          };
          if (!picked.ok)
            return text(
              `没开始写：${picked.reason}只能推荐 list_house_rules 列出的村规；改好 houseRules（或去掉）再调用。`,
            );
        }
        return text(
          write(
            {
              premise: args.premise,
              tone: args.tone,
              desiredClimax: args.desiredClimax,
              system: sys,
              setting: args.era?.trim() ? { era: args.era.trim() } : {},
              ...(ids.length > 0 && { houseRules: ids }),
            },
            args.mode,
          ),
        );
      },
    ),
    tool(
      "list_house_rules",
      "列出玩家能用的村规（自己写的和公共的），只列适用于这个规则系统的。玩家说起「我们桌习惯……」时查一下，有对应的就在 write_book 的 houseRules 里推荐。",
      { system },
      async (args) => {
        const sys = ruleSystem(args.system).id;
        const mine = (rules?.list() ?? []).filter((r) => r.systems.includes(sys));
        return text(
          mine.length === 0
            ? `玩家没有适用于${ruleSystem(sys).shortLabel}的村规。`
            : mine.map((r) => `- ${r.id}「${r.label}」：${gist(r.text.dm)}`).join("\n"),
        );
      },
    ),
  ];
}

export function createWriterMcpServer(
  write: (seed: BookSeed, mode: "quick" | "full") => string,
  rules?: WriterHouseRules,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "writer",
    version: "0.1.0",
    tools: writerTools(write, rules),
  });
}
