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

/**
 * writer-mcp.ts — the writing assistant's one tool (ADR-0020 #137):
 * `write_book` hands the settled seed to the background writer. Its product
 * is a book on the player's private shelf — never a campaign.
 */
export const WRITER_TOOLS = ["mcp__writer__write_book"] as const;

/** Systems the prep agents can write a book for today: those with books (#134). */
export const WRITABLE = RULE_SYSTEMS.filter((r) => r.books !== undefined);

/** Tones to give as examples: 「黑色侦探」, then each writable system's genre. */
export const toneExamples = () =>
  ["黑色侦探", ...WRITABLE.map((r) => r.vocabulary.genre)].map((t) => `「${t}」`).join("");

export function writerTools(
  write: (seed: BookSeed, mode: "quick" | "full") => string,
): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      "write_book",
      "把和玩家聊定的本交给后台去写。玩家确认之后调用一次。写好的本会放进玩家自己的书架（私人库），不是直接开团。",
      {
        system: z.enum(WRITABLE.map((r) => r.id) as [RuleSystem, ...RuleSystem[]]),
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
      },
      async (args) => {
        const text = write(
          {
            premise: args.premise,
            tone: args.tone,
            desiredClimax: args.desiredClimax,
            system: ruleSystem(args.system).id,
            setting: args.era?.trim() ? { era: args.era.trim() } : {},
          },
          args.mode,
        );
        return { content: [{ type: "text" as const, text }] };
      },
    ),
  ];
}

export function createWriterMcpServer(
  write: (seed: BookSeed, mode: "quick" | "full") => string,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: "writer", version: "0.1.0", tools: writerTools(write) });
}
